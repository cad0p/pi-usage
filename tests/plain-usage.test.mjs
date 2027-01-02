/** Usage on a person's own machine: the rows and clocks of src/plain-usage.js, and the Pi Roam plugin npm carries. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { collectQuota } from "../src/engine.js";
import { discoverWorkspaceId } from "../src/opencode/session.js";
import { refreshed } from "../src/plain-usage.js";
import { jsonResponse } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const START = Date.parse("2026-12-29T10:00:00Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const iso = (at) => new Date(at).toISOString();
const good = (family, at, more = {}) => ({
  family, label: family, account: "person@example.com", plan: null, ok: true, error: null, updatedAt: iso(at), slot: null, identity: "one",
  windows: [{ id: "5h", label: "5h window", usedPercent: 40, remainingPercent: 60, resetsAt: iso(START + HOUR), resetsInSec: 3600, note: null }],
  ...more,
});
const bad = (family, at, error, more = {}) => ({ ...good(family, at), ok: false, error, windows: [], ...more });

/** A reader over answers by family, which can be changed between reads; `asked` has the families of each question. */
function reader(answers) {
  const asked = [];
  const collect = async ({ families, now, accountsOnly }) => {
    if (!accountsOnly) asked.push(families);
    const of = (family) => {
      const results = answers[family]?.(now) ?? [bad(family, now, "none", { notConfigured: true })];
      return accountsOnly && !results[0].notConfigured ? results.map(({ slot, identity }) => bad(family, now, "not asked yet", { slot, identity, asked: false })) : results;
    };
    return { byFamily: Object.fromEntries(families.map((family) => [family, of(family)])) };
  };
  let last = {};
  const read = async (after = 0, fresh = false) => {
    const answer = await refreshed(last, fresh, { collect, now: START + after, env: {} });
    // As between two processes.
    last = JSON.parse(JSON.stringify(answer.last));
    return answer.rows;
  };
  return { answers, asked, read, times: (family) => asked.filter((families) => families.includes(family)).length };
}
const used = (row) => row.quota?.windows.map(({ usedPercent }) => usedPercent);
const withUsed = (usedPercent) => ({ windows: [{ ...good("x", START).windows[0], usedPercent, remainingPercent: 100 - usedPercent }] });

test("Claude is asked every five minutes and the others every minute; a Refresh asks again after 15 seconds", async () => {
  const { read, times } = reader({ claude: (at) => [good("claude", at)], codex: (at) => [good("codex", at)] });
  await read();
  await read(10 * SECOND, true);
  assert.deepEqual([times("claude"), times("codex")], [1, 1]);
  assert.deepEqual((await read(61 * SECOND)).map(({ id }) => id), ["claude", "codex"]);
  assert.deepEqual([times("claude"), times("codex")], [1, 2]);
  await read(80 * SECOND, true);
  assert.deepEqual([times("claude"), times("codex")], [2, 3]);
});

test("a new sign-in is asked about at the next read, without Claude's five minutes", async () => {
  const { answers, read } = reader({});
  assert.deepEqual(await read(), []);
  answers.claude = (at) => [good("claude", at, withUsed(10))];
  assert.deepEqual((await read(SECOND)).map(used), [[10]]);
  answers.claude = (at) => [good("claude", at, withUsed(10)), good("claude", at, { slot: "2", identity: "two", ...withUsed(20) })];
  assert.deepEqual((await read(30 * SECOND)).map(used), [[10], [20]]);
});

test("numbers of an account that left go at once, also while its provider is left alone", async () => {
  const { answers, read, times } = reader({ claude: (at) => [good("claude", at)], codex: (at) => [good("codex", at)] });
  await read();
  answers.claude = (at) => [bad("claude", at, "rate limited (HTTP 429); retry in 600s")];
  answers.codex = answers.claude;
  assert.equal((await read(6 * MINUTE))[0].quota.windows.length, 1);
  // Somebody else signed in to Claude, and Codex was signed out.
  answers.claude = (at) => [good("claude", at, { identity: "somebody else" })];
  delete answers.codex;
  const rows = await read(7 * MINUTE, true);
  assert.deepEqual(rows.map(({ id, quota, reason }) => [id, quota, reason]), [["claude", null, "unanswered"]]);
  assert.equal(times("claude"), 2);
  assert.deepEqual((await read(17 * MINUTE)).map(used), [[40]]);
});

test("a provider asked too often is left alone for its pause, whatever a Refresh or its other account says", async () => {
  const { read, times } = reader({
    codex: (at) => [bad("codex", at, "rate limited (HTTP 429); retry in 600s"), good("codex", at, { slot: "2", identity: "two" })],
    mistral: (at) => [bad("mistral", at, "rate limited (HTTP 429); retry in 5s")],
    devin: (at) => [bad("devin", at, "backing off after a throttle: next attempt in 403s")],
  });
  await read();
  await read(4 * MINUTE, true);
  assert.deepEqual([times("codex"), times("mistral"), times("devin")], [1, 1, 1]);
  await read(6 * MINUTE, true);
  assert.deepEqual([times("codex"), times("mistral"), times("devin")], [1, 2, 1]);
  await read(7 * MINUTE);
  assert.deepEqual([times("codex"), times("devin")], [1, 2]);
  await read(10 * MINUTE);
  assert.equal(times("codex"), 2);
});

test("an account that fails for a moment keeps its own last numbers, and the others have their new ones", async () => {
  const { answers, read } = reader({
    codex: (at) => [good("codex", at, withUsed(10)), good("codex", at, { slot: "2", identity: "two", ...withUsed(20) })],
    mistral: (at) => [bad("mistral", at, "request timed out")],
  });
  await read();
  answers.codex = (at) => [good("codex", at, withUsed(11)), bad("codex", at, "HTTP 503: sk-secret of person@example.com", { slot: "2", identity: "two" })];
  const [first, second, silent] = await read(2 * MINUTE);
  assert.deepEqual([used(first), first.reason], [[11], ""]);
  assert.deepEqual([used(second), second.reason, second.fetchedAt], [[20], "unanswered", iso(START)]);
  assert.deepEqual([silent.quota, silent.reason], [null, "unanswered"]);
  // Its window began again meanwhile: the old percentage is not this window's.
  assert.equal((await read(HOUR + SECOND))[1].quota, null);
});

test("another account in the same place, or an ended sign-in, never shows the numbers from before", async () => {
  const { answers, read } = reader({ codex: (at) => [good("codex", at)], devin: (at) => [good("devin", at)], claude: (at) => [good("claude", at)] });
  await read();
  answers.codex = (at) => [bad("codex", at, "timed out after 10000ms", { identity: "somebody else" })];
  answers.devin = (at) => [bad("devin", at, "sign-in expired (HTTP 401)")];
  answers.claude = (at) => [bad("claude", at, "HTTP 500: whatever", { expiresInMin: -5 })];
  const rows = Object.fromEntries((await read(6 * MINUTE)).map((row) => [row.id, row]));
  assert.deepEqual([rows.codex.quota, rows.codex.reason], [null, "unanswered"]);
  assert.deepEqual([used(rows.devin), rows.devin.reason], [[], ""]);
  assert.match(rows.devin.quota.error, /^The sign-in or key ran out/);
  assert.deepEqual([used(rows.claude), rows.claude.reason], [[], ""]);
  assert.match(rows.claude.quota.error, /^The sign-in or key ran out/);
});

test("a failure is told in fixed sentences, never in the provider's words, and only a passing one waits", async () => {
  const told = async (error) => {
    const [{ reason, quota }] = await reader({ codex: (at) => [bad("codex", at, error)] }).read();
    return reason || quota.error;
  };
  assert.equal(await told("Go plan not active for this key's workspace (403 Bob's (private) team, HTTP 500)"), "This account can't read its usage, or its plan isn't active.");
  assert.equal(await told("Codex usage request failed: HTTP 404: no such thing for Bob, timeout"), "The provider answered with an error (HTTP 404).");
  assert.equal(await told("provider crashed: Unexpected token B in Bob"), "The usage could not be read.");
  assert.equal(await told("Codex usage request failed: fetch failed: ENOTFOUND"), "unanswered");
  assert.equal(await told("Codex usage request failed: HTTP 503: 401 Bob"), "unanswered");
});

test("every account is a row of its own, without an e-mail address in its name", async () => {
  const { read } = reader({
    claude: (at) => [
      good("claude", at, { sourceKind: "claude-code" }),
      good("claude", at, { identity: "key", windows: [] }),
      good("claude", at, { slot: "2-bob@example.com", identity: "bob" }),
    ],
    mistral: (at) => [good("mistral", at), good("mistral", at, { slot: "2-api", identity: "two" })],
    devin: (at) => [good("devin", at)],
  });
  const rows = await read();
  assert.deepEqual(rows.map(({ id, title, kind }) => [id, title, kind]), [
    ["claude", "claude · 1", "subscription"],
    ["claude-2", "claude · 2", "key"],
    ["claude-3", "claude · bob", "subscription"],
    ["mistral", "mistral · 1 · api", "subscription"],
    ["devin", "devin", "subscription"],
  ]);
  // Which of Mistral's budgets an account spends is read from this ending.
  assert.deepEqual(rows[3].shares.map(({ id }) => id), ["mistral", "mistral-2-api"]);
});

test("the engine tells accounts apart also while it pauses, and leaves Claude Code's lock and the browser alone", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "pi-usage-accounts-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const auth = join(home, "auth.json");
  writeFileSync(auth, JSON.stringify({ mistral: { type: "api_key", key: "fake-one" }, "mistral-2": { type: "api_key", key: "fake-two" } }));
  const lock = join(home, ".claude", ".oauth_refresh.lock");
  mkdirSync(lock, { recursive: true });
  utimesSync(lock, new Date(START - HOUR), new Date(START - HOUR));
  writeFileSync(join(home, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "fake-claude", expiresAt: START + HOUR } }));
  const options = {
    paths: [auth], home, now: START, env: {}, platform: "linux", families: ["claude", "mistral"], stores: [], allowBrowser: false,
    recoverStaleLock: false, perAccount: true, fetchFn: async () => jsonResponse({}, { status: 429 }),
  };
  const seen = async () => {
    const { mistral } = (await collectQuota(options)).byFamily;
    return { slots: mistral.map(({ slot }) => slot), identities: mistral.map(({ identity }) => identity), errors: mistral.map(({ error }) => error) };
  };
  const asked = await seen();
  const paused = await seen();
  assert.deepEqual(asked.slots, [null, "2"]);
  assert.equal(new Set(asked.identities).size, 2);
  assert.doesNotMatch(asked.identities.join(), /fake/);
  assert.deepEqual([paused.slots, paused.identities], [asked.slots, asked.identities]);
  const here = (await collectQuota({ ...options, accountsOnly: true, fetchFn: () => assert.fail("no provider is asked") })).byFamily;
  assert.deepEqual(here.mistral.map(({ identity, asked: was }) => [identity, was]), asked.identities.map((identity) => [identity, false]));
  for (const error of paused.errors) assert.match(error, /^backing off/);
  assert.ok(existsSync(lock));

  const profile = join(home, ".mozilla/firefox/one");
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(home, ".mozilla/firefox/profiles.ini"), "[Profile0]\nPath=one\nIsRelative=1\n");
  writeFileSync(join(profile, "cookies.sqlite"), "");
  const history = new DatabaseSync(join(profile, "places.sqlite"));
  history.exec("create table moz_places (url text, title text, last_visit_date integer)");
  history.exec("insert into moz_places values ('https://opencode.ai/workspace/wrk_SEEN/go', 'go', 1)");
  history.close();
  const search = { cookie: "fake", home, env: {}, platform: "linux", usersRoot: join(home, "none"), fetchFn: async () => jsonResponse({}, { status: 404 }) };
  assert.equal((await discoverWorkspaceId({ ...search, allowBrowser: false })).workspaceId, null);
  // The history is there to be found.
  assert.equal((await discoverWorkspaceId(search)).workspaceId, "wrk_SEEN");
});

test("the Pi Roam plugin in the npm package stands alone and sends no e-mail address; a piercloud's has no engine", async (t) => {
  // As in the package: the plugin in dist/pc/usage, the engine in src.
  const home = mkdtempSync(join(tmpdir(), "pi-usage-plain-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const folder = join(home, "dist/pc/usage");
  execFileSync("bash", [join(ROOT, "scripts/pack-roam.sh"), "--folder", folder, "1.2.3"], { stdio: "pipe" });
  cpSync(join(ROOT, "src"), join(home, "src"), { recursive: true });
  writeFileSync(join(home, "package.json"), JSON.stringify({ name: "@cad0p/pi-usage", version: "1.2.3", type: "module" }));

  const scripts = readdirSync(folder, { recursive: true }).map(String).filter((name) => /\.(m?js|tsx?)$/.test(name));
  assert.ok(scripts.includes("ask.mjs"));
  for (const name of scripts) {
    const text = readFileSync(join(folder, name), "utf-8");
    // Pi Roam refuses to load a plugin with it.
    assert.doesNotMatch(text.replace(/^\s*(\/\/|\*).*$/gm, ""), /import\.meta/, name);
    for (const [, path] of text.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+["'](\.[^"']+)["']/gm)) {
      assert.ok(existsSync(join(folder, name, "..", path)), `${name} imports ${path}`);
    }
  }
  const { answerOfRows } = await import(pathToFileURL(join(folder, "answer.ts")).href);
  const { read } = reader({ codex: (at) => [good("codex", at, { slot: "2-person@example.com" })] });
  const answer = answerOfRows(await read());
  assert.equal(answer.accounts[0].top.percent, 40);
  // AN ADDRESS IS THIS MACHINE'S OWN, AND THIS PLUGIN NEVER DRAWS IT: a laptop's answer carries none, and one a
  // piercloud gives a guest (the model socket) carries none either. Only the owner's own answer names it, and only
  // because the provider said whose page it is (pi-usage #112).
  assert.doesNotMatch(JSON.stringify(answer), /@example/);

  // The owner's answer, as the provider told it: the link opens on that account, and the address stands beside it.
  const owner = reader({ claude: (at) => [good("claude", at, { resets: { page: "https://claude.ai/login?email=person%40example.com", address: "person@example.com" } })] });
  const owned = answerOfRows(await owner.read());
  assert.equal(owned.accounts[0].resetsPage, "https://claude.ai/login?email=person%40example.com");
  assert.equal(owned.accounts[0].resetsAddress, "person@example.com");

  // A guest is answered without the account, so the resets page is the plain one and nothing names it.
  const guest = reader({ claude: (at) => [good("claude", at, { resets: { page: "https://claude.ai/settings/usage" } })] });
  const asGuest = answerOfRows(await guest.read());
  assert.equal(asGuest.accounts[0].resetsPage, "https://claude.ai/settings/usage");
  assert.equal(asGuest.accounts[0].resetsAddress, undefined);
  assert.doesNotMatch(JSON.stringify(asGuest), /@example/);

  const out = execFileSync(process.execPath, [join(folder, "ask.mjs")], {
    env: { PATH: process.env.PATH, HOME: home, PI_QUOTA_CLAUDE_SOURCE: "pi" }, input: JSON.stringify({ last: {}, fresh: false }), encoding: "utf-8", stdio: "pipe",
  });
  assert.deepEqual(JSON.parse(out).rows, []);

  for (const half of ["roam/lib", "bb/lib"]) assert.equal(existsSync(join(ROOT, half, "src/engine.js")), false);
});
