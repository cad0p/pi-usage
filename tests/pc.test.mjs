import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { quotaFromRelay, usageText, replayFetch, readNameOf } from "../src/pc/relay-usage.js";
import { parseCopilotUser } from "../src/providers/copilot.js";
import { usageV1 } from "../bb/server.js";

const now = Date.parse("2026-12-14T23:00:00Z");
const relay = { requests: { "pc-agentd": 42 }, last_upstream_status: 200 };
const at = (ms) => new Date(now + ms).toISOString();

test("a Claude sign-in's windows come through pi-usage's own parser", async () => {
  const usage = await quotaFromRelay({ version: 1, provider: "anthropic", label: "Anthropic", kind: "subscription", account: "p@x.it", reason: "",
    fetched_at: at(0), relay, reads: { usage: { status: 200, body: { five_hour: { utilization: 23, resets_at: at(7200e3) }, seven_day: { utilization: 61, resets_at: at(3 * 86400e3) } } } } }, { now });
  assert.equal(usage.calls, 42);
  assert.equal(usage.quota.ok, true);
  assert.deepEqual(usage.quota.windows.map((w) => [w.id, w.usedPercent]), [["5h", 23], ["weekly", 61]]);
  assert.match(usageText(usage), /Weekly window: 61% used/);
  const v1 = usageV1(usage);
  assert.equal(v1.status, "ok");
  assert.deepEqual(v1.windows.map((w) => w.kind), ["five-hour", "weekly"]);
});

test("ChatGPT, Copilot and Mistral parse; a refused sign-in says where to sign in again", async () => {
  const codex = await quotaFromRelay({ version: 1, provider: "openai-codex", kind: "subscription", reason: "", relay,
    reads: { usage: { status: 200, body: { plan_type: "plus", rate_limit: { primary_window: { used_percent: 12, limit_window_seconds: 18000, reset_after_seconds: 60 } } } } } }, { now });
  assert.equal(codex.quota.plan, "plus");
  const copilot = await quotaFromRelay({ version: 1, provider: "github-copilot", kind: "subscription", reason: "", relay,
    reads: { usage: { status: 200, body: { copilot_plan: "individual", quota_reset_date: "2027-01-01", quota_snapshots: { chat: { unlimited: true }, premium_interactions: { entitlement: 300, remaining: 255, percent_remaining: 85 } } } } } }, { now });
  assert.equal(copilot.quota.windows[0].usedPercent, 15);
  assert.match(copilot.quota.note, /Chat unlimited/);
  const mistral = await quotaFromRelay({ version: 1, provider: "mistral", kind: "key", reason: "", relay,
    reads: { subscription: { status: 200, body: { plan_name: "EDU" } }, budget: { status: 200, body: { vibe_budget: { usage_percentage: 81 } } } } }, { now });
  assert.equal(mistral.quota.windows[0].usedPercent, 81);
  const refused = await quotaFromRelay({ version: 1, provider: "anthropic", kind: "subscription", reason: "", relay, reads: { usage: { status: 401 } } }, { now });
  assert.match(refused.quota.error, /Settings, Model/);
  assert.equal(usageV1(refused).status, "expired");
});

test("no record, an unknown version and an unknown row never invent a window", async () => {
  const none = await quotaFromRelay({ version: 1, provider: "", reason: "none", relay, reads: {} });
  assert.equal(none.quota, null);
  assert.equal(usageV1(none).status, "unauthenticated");
  const future = await quotaFromRelay({ version: 2, provider: "anthropic", reason: "", relay, reads: {} });
  assert.equal(future.reason, "unreadable");
  const other = await quotaFromRelay({ version: 1, provider: "deepseek", kind: "key", reason: "unsupported", relay, reads: {} });
  assert.equal(other.quota, null);
  assert.deepEqual(usageV1(other).windows, []);
});

test("a key with no plan window labels the pane and the sidebar with the card's own sentence, not a call count", async () => {
  // pier, 2026-12-23T1541Z: an Anthropic API key, windows [], and bb's pane and
  // sidebar drew "Claude · API key · 7 model calls through your relay".
  const key = await quotaFromRelay({ version: 1, provider: "anthropic", label: "Anthropic", kind: "key", account: "p@x.it", reason: "", fetched_at: at(0), relay, reads: {} }, { now });
  const v1 = usageV1(key);
  assert.equal(v1.status, "ok");
  assert.deepEqual(v1.windows, []);
  assert.equal(v1.planLabel, "Claude: paid per use with your API key.");
  assert.doesNotMatch(v1.planLabel, /model call/);
  // A plan that does report windows keeps its name and adds no count either.
  const signedIn = await quotaFromRelay({ version: 1, provider: "anthropic", label: "Anthropic", kind: "subscription", reason: "", relay,
    reads: { usage: { status: 200, body: { seven_day: { utilization: 61, resets_at: at(3 * 86400e3) } } } } }, { now });
  assert.equal(usageV1(signedIn).planLabel, "Claude");
  assert.doesNotMatch(usageV1(signedIn).planLabel, /model call/);
});

test("the replayed fetch answers only the relay's reads", async () => {
  assert.equal(readNameOf("https://api.mistral.ai/v1/billing/budget"), "budget");
  const f = replayFetch({ usage: { status: 200, body: { a: 1 } } });
  assert.equal((await f("https://api.anthropic.com/api/oauth/usage")).status, 200);
  assert.equal((await f("https://api.mistral.ai/v1/billing/subscription")).status, 404);
  assert.equal(parseCopilotUser({ quota_snapshots: { chat: { unlimited: true } } }).windows.length, 0);
});

test("bb/lib is a byte copy of src", () => {
  execFileSync(process.execPath, [new URL("../scripts/vendor-pc.mjs", import.meta.url).pathname, "--check"], { stdio: "pipe" });
});
