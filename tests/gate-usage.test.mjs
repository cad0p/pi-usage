import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import piUsage from "../durable/index.js";
import { gateUsage } from "../src/pc/gate-usage.js";
import { accountsFromRelay, rowsFromRelay, withShared } from "../src/pc/relay-usage.js";

const START = Date.parse("2026-12-24T23:00:00Z");
const mistral = { id: "mistral-2-work", slot: "mistral", number: 2, nickname: "work", label: "Mistral", kind: "key", standIn: "stand-in-m" };
const claude = { id: "anthropic", slot: "anthropic", number: 1, nickname: "", label: "Anthropic", kind: "subscription", standIn: "sk-ant-oat01-stand-in" };
const relayed = (id, slot, more = {}) => ({ provider: id, slot, number: 1, nickname: "", label: slot, kind: "key", reason: "", fetched_at: "", reads: {}, ...more });

/** Providers that answer from `bodies` by path, and every request they got. */
function site(bodies) {
  const asked = [];
  const fetchFn = async (url, init) => {
    const { pathname, hostname } = new URL(url);
    asked.push({ hostname, pathname, as: init.headers.Authorization, redirect: init.redirect });
    const body = bodies[pathname];
    if (body === "silent") return await new Promise((_, no) => init.signal.addEventListener("abort", () => no(new Error("aborted"))));
    if (typeof body === "number") return new Response("{}", { status: body });
    return Response.json(body);
  };
  return { asked, fetchFn };
}

const budget = (used) => ({ "/v1/billing/subscription": { plan_name: "EDU" }, "/v1/billing/budget": { vibe_budget: { usage_percentage: used } } });
const drawn = async (answer, now = START) => (await accountsFromRelay(answer, { now })).map((u) => [u.id, u.reason, u.quota?.windows.map((w) => w.usedPercent) ?? null]);

test("an account of the gate is asked at its provider with its stand-in; the others stay the relay's", async () => {
  const { asked, fetchFn } = site({ ...budget(41), "/api/oauth/usage": { five_hour: { utilization: 23 } } });
  const answer = await gateUsage({ fetchFn, now: () => START })(
    { version: 1, provider: "mistral", accounts: [
      relayed("deepseek", "deepseek", { reason: "unsupported" }),
      relayed("mistral", "mistral", { reads: { budget: { status: 200, body: { vibe_budget: { usage_percentage: 9 } } } } }),
      relayed("mistral-2-work", "mistral", { number: 2, nickname: "work", reason: "none" }),
    ] },
    [mistral, claude],
  );
  assert.deepEqual(await drawn(answer), [["anthropic", "", [23]], ["deepseek", "unsupported", null], ["mistral", "", [9]], ["mistral-2-work", "", [41]]]);
  assert.deepEqual(new Set(asked.map((r) => `${r.hostname}${r.pathname} ${r.as} ${r.redirect}`)), new Set([
    "api.mistral.ai/v1/billing/subscription Bearer stand-in-m error",
    "api.mistral.ai/v1/billing/budget Bearer stand-in-m error",
    "api.anthropic.com/api/oauth/usage Bearer sk-ant-oat01-stand-in error",
  ]));
});

test("a provider is asked once a minute, at most every 15 s by hand, and at once for another stand-in", async () => {
  let now = START;
  const { asked, fetchFn } = site(budget(41));
  const read = gateUsage({ fetchFn, now: () => now });
  const times = async (fresh, account = mistral) => {
    const before = asked.length;
    await Promise.all([read(undefined, [account], fresh), read(undefined, [account], fresh)]);
    return (asked.length - before) / 2;
  };
  assert.equal(await times(false), 1);
  now += 14_000;
  assert.equal(await times(true), 0);
  now += 2_000;
  assert.equal(await times(false), 0);
  assert.equal(await times(true), 1);
  now += 61_000;
  assert.equal(await times(false), 1);
  assert.equal(await times(false, { ...mistral, standIn: "another" }), 1);
  assert.equal(await times(false, { ...mistral, standIn: "another", version: "2" }), 1);
  assert.equal(await times(false, { ...mistral, standIn: "another", version: "2" }), 0);
});

test("a silent provider keeps its last numbers, with their time", async () => {
  let now = START;
  const bodies = budget(41);
  const read = gateUsage({ fetchFn: site(bodies).fetchFn, now: () => now, timeoutMs: 20 });
  await read(undefined, [mistral]);
  bodies["/v1/billing/budget"] = "silent";
  for (const wait of [61_000, 31_000]) {
    now += wait;
    const [usage] = await accountsFromRelay(await read(undefined, [mistral]), { now });
    assert.equal(usage.reason, "unanswered");
    assert.equal(usage.fetchedAt, new Date(START).toISOString());
    assert.equal(usage.quota.windows[0].usedPercent, 41);
  }
});

test("a provider that refuses is left alone, keeps its numbers with their age, and comes back by itself", async () => {
  let now = START;
  let asked = 0;
  let answer = () => Response.json({ seven_day: { utilization: 22, resets_at: new Date(START + 86_400_000).toISOString() } });
  const read = gateUsage({ fetchFn: async () => (asked++, answer()), now: () => now });
  const row = async (fresh) => (await rowsFromRelay(await read(undefined, [claude], fresh), { now }))[0];
  await row();
  now += 299_000;
  assert.equal((await row()).reason, "");
  assert.equal(asked, 1);
  answer = () => new Response("", { status: 429, headers: { "retry-after": "900" } });
  now += 2_000;
  const refused = await row();
  assert.deepEqual([refused.reason, refused.fetchedAt, refused.quota.windows[0].usedPercent], ["unanswered", new Date(START).toISOString(), 22]);
  now += 600_000;
  await row(true);
  assert.equal(asked, 2);
  answer = () => Response.json({ seven_day: { utilization: 25 } });
  now += 301_000;
  assert.equal((await row()).quota.windows[0].usedPercent, 25);
});

test("a refused key says so, an API key of Anthropic's and Copilot are never asked", async () => {
  const { asked, fetchFn } = site({ "/v1/billing/subscription": 401, "/v1/billing/budget": 401 });
  const read = gateUsage({ fetchFn, now: () => START });
  const [refused] = await accountsFromRelay(await read(undefined, [mistral]));
  assert.match(refused.quota.error, /refused the key/);
  const before = asked.length;
  const key = { ...claude, kind: "key", standIn: "stand-in-a" };
  const copilot = { ...claude, id: "github-copilot", slot: "github-copilot", label: "GitHub Copilot" };
  const [anthropic, github] = await accountsFromRelay(await read(undefined, [key, copilot]));
  assert.equal(asked.length, before);
  assert.match(anthropic.quota.note, /API key/);
  assert.equal(github.reason, "unsupported");
});

test("an odd or endless answer costs its own row: the others stay, and only the names the page reads are kept", async () => {
  const site2 = (answer) => async (url) => (new URL(url).hostname === "api.anthropic.com" ? answer() : Response.json(budget(41)[new URL(url).pathname]));
  const one = async (answer) => await gateUsage({ fetchFn: site2(answer), now: () => START })(undefined, [claude, mistral]);
  const odd = await one(() => Response.json({ five_hour: { utilization: 23, resets_at: 1e20 } }));
  assert.deepEqual((await drawn(odd)).at(-1), ["mistral-2-work", "", [41]]);
  let sent = 0;
  const endless = await one(() => new Response(new ReadableStream({ pull: (to) => { sent += 1 << 16; to.enqueue(new Uint8Array(1 << 16).fill(91)); } })));
  assert.equal(endless.accounts[0].reads.usage.status, 502);
  assert.ok(sent < 2 << 20, String(sent));
  const wide = await one(() => Response.json({ email: "a@b.c", five_hour: { utilization: 23, severity: "x".repeat(65) }, limits: Array(40).fill({ percent: 1 }) }));
  assert.deepEqual(wide.accounts[0].reads.usage.body, { five_hour: { utilization: 23 }, limits: Array(32).fill({ percent: 1 }) });
});

test("the relay's old numbers never stand in for the gate's", async () => {
  const old = relayed("mistral-2-work", "mistral", { number: 2, nickname: "work", reason: "unanswered", last_reads: { budget: { status: 200, body: { vibe_budget: { usage_percentage: 9 } } } }, last_fetched_at: new Date(START).toISOString() });
  const { fetchFn } = site({ "/v1/billing/subscription": "silent", "/v1/billing/budget": "silent" });
  const [entry] = (await gateUsage({ fetchFn, now: () => START, timeoutMs: 20 })({ version: 1, accounts: [old] }, [mistral])).accounts;
  assert.equal(entry.reads.budget.status, 504);
  assert.equal(entry.last_reads, undefined);
});

test("two keys of one organisation are one account, as in the pi CLI; other providers' equal numbers are not", async () => {
  const { fetchFn } = site({ ...budget(41.27), "/api/oauth/usage": { five_hour: { utilization: 23.5 } } });
  const accounts = [mistral, { ...mistral, id: "mistral-3-api", number: 3, nickname: "", standIn: "stand-in-3" }, claude, { ...claude, id: "anthropic-2", number: 2 }];
  const read = await accountsFromRelay(await gateUsage({ fetchFn, now: () => START })(undefined, accounts), { now: START });
  const rows = withShared(read, (one) => one.nickname || String(one.number));
  assert.deepEqual(rows.map((row) => row.shares.map(({ id }) => id)), [["anthropic"], ["anthropic-2"], ["mistral-2-work", "mistral-3-api"]]);
  assert.match(rows[2].quota.note, /work and 3 share one organisation budget/);
  assert.equal(read.at(-1).quota.note?.includes("share") ?? false, false);
});

test("Pi Roam's half finds the accounts with a stand-in, under the model list's names", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-usage-gate-"));
  mkdirSync(join(dir, "stand-ins"));
  const ids = ["mistral", "mistral-2-work", "mistral-3", "deepseek"];
  writeFileSync(join(dir, "accounts.json"), JSON.stringify({ rows: { mistral: { accounts: ids.slice(0, 3).map((id) => ({ id })) }, deepseek: { accounts: [{ id: "deepseek" }] }, anthropic: { accounts: [{ id: "anthropic" }] } } }));
  writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: {
    mistral: { name: "Mistral", apiKey: "!cat x" }, "mistral-2-work": { name: "Mistral (2-work)", apiKey: "!cat x" }, "mistral-3": { name: "Mistral 3", apiKey: "!cat x" },
    anthropic: { apiKey: "!cat x" }, deepseek: { name: "DeepSeek", apiKey: "!printenv X" } } }));
  // deepseek: a stand-in nobody uses, because the account's calls go to the relay.
  for (const id of ids) writeFileSync(join(dir, "stand-ins", id), `stand-in-${id}\n`);
  writeFileSync(join(dir, "stand-ins", "anthropic"), "sk-ant-oat01-x");
  process.env.PC_USAGE_PI_DIR = dir;
  const { gateAccounts } = await import("../roam/gate.ts");
  const { accounts, relayed } = await gateAccounts();
  assert.equal(relayed, true);
  assert.deepEqual(accounts.map((a) => [a.id, a.number, a.nickname, a.label, a.kind, a.standIn]), [
    ["mistral", 1, "", "Mistral", "key", "stand-in-mistral"],
    ["mistral-2-work", 2, "2-work", "Mistral", "key", "stand-in-mistral-2-work"],
    ["mistral-3", 3, "", "Mistral", "key", "stand-in-mistral-3"],
    ["anthropic", 1, "", "anthropic", "subscription", "sk-ant-oat01-x"],
  ]);
});

test("in pc-agentd the host does the reads, and bb's answer has every account of the gate", async () => {
  const { asked, fetchFn } = site(budget(41));
  let answer;
  piUsage({
    log: () => {},
    gate: {
      accounts: () => [
        { id: "mistral-2-work", provider: "mistral", kind: "key", placeholder: "held" },
        { id: "deepseek", provider: "deepseek", kind: "key", placeholder: "held" },
      ],
      read: (account, url, init) => (assert.equal(account, "mistral-2-work"), fetchFn(url, init)),
    },
    serveUsage: (serve) => (answer = serve),
  });
  const { accounts } = await answer(false);
  assert.deepEqual(accounts.map((a) => [a.provider, a.number, a.nickname, a.label, a.reason]), [["deepseek", 1, "", "deepseek", "unsupported"], ["mistral-2-work", 2, "work", "Mistral", ""]]);
  assert.deepEqual(new Set(asked.map(({ as }) => as)), new Set(["Bearer held"]));
});
