import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homeLine, NO_MODEL_HINT, NO_MODEL_LINE, NOTHING_LINE } from "../bb/home-line.js";

// The live bodies, verbatim, read same-origin in the shared browser on :9333
// (2026-12-20) from GET /api/v1/plugins/pi-usage/http/usage — the one endpoint
// the home card reads.
//
// tutto (no model key): 200, and the card drew its heading and NOTHING under it
const tutto = {
  usage: { provider: "", label: "", kind: "", account: "", reason: "none", fetchedAt: "", calls: 0, callsBy: {}, lastStatus: 0, quota: null },
  reasonText: "No model is chosen yet.",
};
// test (a Mistral key): 200, and the card drew one line
const keyedAt = Date.now() + 11 * 86400e3 + 4 * 3600e3;
const keyed = {
  usage: { provider: "mistral", label: "Mistral", kind: "key", account: "", reason: "", fetchedAt: "2026-12-20T19:06:28Z", calls: 0, callsBy: {}, lastStatus: 0,
    quota: { family: "mistral", label: "Mistral", account: "#1", source: "pc-model-relay", sourceKind: "pi", expiresInMin: null, plan: "EDU", ok: true, error: null,
      windows: [
        { id: "vibe", label: "Vibe monthly", usedPercent: 0, remainingPercent: 100, resetsAt: new Date(keyedAt).toISOString(), resetsInSec: 968011, windowSeconds: 2592000, note: "of 127.50 EUR" },
        { id: "api", label: "API monthly", usedPercent: 27.6373472981988, remainingPercent: 72.3626527018012, resetsAt: new Date(keyedAt).toISOString(), resetsInSec: 968011, windowSeconds: 2592000, note: "of 12.74 EUR" },
      ] } },
  reasonText: "",
};

test("tutto's live body: no model key is a sentence that also says where to set one", () => {
  // The whole bug: provider "" made homeLine answer null, and UsageHome drew
  // null, so a card with a heading had nothing under it.
  assert.equal(homeLine(tutto.usage, tutto.reasonText), NO_MODEL_LINE);
  assert.equal(NO_MODEL_LINE, "No model is chosen yet. " + NO_MODEL_HINT);
  // First-hand from the page the hint names: bb's Pi (durable) plugin settings
  // renders the headings "Pi (durable)", "Configuration", "Model".
  assert.match(NO_MODEL_HINT, /^Set one under Pi \(durable\), Configuration, Model\.$/);
});

test("test's live body: a keyed slice still draws the tightest window and its reset", () => {
  const line = homeLine(keyed.usage, keyed.reasonText);
  assert.match(line, /^Mistral: API monthly 28% used, resets in 11d 4h$/, line);
});

test("every state answers a sentence: silence is the one answer the card may not give", () => {
  const cases = [
    ["no answer at all", null, ""],
    ["a body with no usage", undefined, ""],
    ["no key, no reason text", { provider: "", reason: "none" }, ""],
    ["no provider and no reason", { provider: "" }, ""],
    ["an expired sign-in", { provider: "", reason: "expired" }, "The sign-in expired; sign in again."],
    ["an unreachable relay", { provider: "", reason: "unreachable" }, "The model relay is not answering."],
    ["a provider that reports no usage", { provider: "", reason: "unsupported" }, "This provider reports no usage."],
    ["a reason we do not know", { provider: "", reason: "rebind" }, "The provider's address changed; enter the key or sign in again."],
    ["a key with no quota windows", { provider: "anthropic", label: "Anthropic", kind: "key", calls: 7 }, ""],
    ["a key with one model call", { provider: "anthropic", label: "Anthropic", kind: "key", calls: 1 }, ""],
  ];
  for (const [what, usage, reasonText] of cases) {
    const line = homeLine(usage, reasonText);
    assert.equal(typeof line, "string", what + " drew " + line);
    assert.ok(line.trim().length > 0, what + " drew nothing");
  }
  assert.equal(homeLine({ provider: "", reason: "none" }, ""), NO_MODEL_LINE);
  assert.equal(homeLine(null, ""), NO_MODEL_LINE);
  assert.equal(homeLine({ provider: "", reason: "unsupported" }, ""), NOTHING_LINE);
  assert.equal(homeLine({ provider: "anthropic", label: "Anthropic", calls: 7 }, ""), "Anthropic: 7 model calls through your relay");
  assert.equal(homeLine({ provider: "anthropic", label: "Anthropic", calls: 1 }, ""), "Anthropic: 1 model call through your relay");
});

test("the card module never renders nothing: UsageHome's line starts at a sentence and every path sets one", () => {
  // bb/app.js needs bb's plugin runtime (react, @get-bb/plugin-sdk/app), so the
  // component itself cannot be imported here; these are the two lines that made
  // tutto's card a heading with nothing under it, and they are gone.
  const module = readFileSync(new URL("../bb/app.js", import.meta.url), "utf8");
  const start = module.indexOf("function UsageHome(");
  const card = module.slice(start, module.indexOf("export default", start));
  assert.ok(start > 0 && card.length > 0, "UsageHome is not where this guard reads it");
  assert.doesNotMatch(card, /useState\(null\)/, "the line starts null, which renders nothing before the first answer");
  assert.doesNotMatch(card, /if \(line === null\) return null/, "the card still answers silence");
  assert.match(card, /useState\(WAITING_LINE\)/);
  assert.match(card, /setLine\(UNREADABLE_LINE\)/);
  assert.match(module, /import \{[^}]*homeLine[^}]*\} from "\.\/home-line\.js"/);
});

test("the reason the server gave is the sentence, never dropped for a generic one", () => {
  // pi-usage's own REASON_TEXT already says what happened; a card that
  // replaces it with a generic line loses the cause the person needs.
  assert.equal(homeLine({ provider: "", reason: "expired" }, "The sign-in expired; sign in again."), "The sign-in expired; sign in again.");
  assert.equal(homeLine({ provider: "", reason: "expired" }, "  The sign-in expired; sign in again.  "), "The sign-in expired; sign in again.");
});
