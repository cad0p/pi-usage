import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homeLine, lostSoon, noPlanLine, NO_LIMITS, NO_MODEL_HINT, NO_MODEL_LINE, NOTHING_LINE, PAID_PER_USE, windowLength } from "../bb/home-line.js";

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

// pier (an Anthropic API key, 2026-12-23T1541Z): 200, windows empty, plan null,
// and the card drew "Claude: 20 model calls through your relay" — a counter the
// relay starts over at every restart, drawn as if it measured the plan.
const pierApiKey = {
  usage: { provider: "anthropic", label: "Anthropic", kind: "key", account: "", reason: "", fetchedAt: "", calls: 7, callsBy: { "pc-roam": 7 }, lastStatus: 200,
    quota: { family: "claude", label: "Claude", account: "", source: "pc-model-relay", sourceKind: "pi", expiresInMin: null, plan: null, windows: [], ok: true, error: null,
      note: "API key · pay-as-you-go, no plan windows (Anthropic shows API keys no balance)", updatedAt: "2026-12-23T15:41:50.261Z" } },
  reasonText: "",
};

test("pier's live body: a Claude API key says what it is, never how many calls the relay served", () => {
  assert.equal(homeLine(pierApiKey.usage, pierApiKey.reasonText), "Claude: paid per use with your API key.");
  assert.equal(homeLine({ provider: "anthropic", label: "Anthropic", kind: "key", calls: 20 }, ""), "Anthropic: no usage limits were reported.");
  // The same string every other surface draws (bb/server.js puts it in the
  // shared resource's planLabel, and bb's pane prints that label).
  assert.equal(noPlanLine(pierApiKey.usage, pierApiKey.usage.quota), "Claude: paid per use with your API key.");
  assert.equal(noPlanLine(keyed.usage, keyed.usage.quota), "", "a keyed slice with windows still draws its window, not a sentence");
  // No state on any surface may carry the sentence this replaced: it is not a
  // plan, it is not measurable by the person reading it, and it is wrong on a
  // key (windows are empty by design) and on a restarted relay (the count is 0).
  // Comments may name the sentence they replaced (that is the record); code may
  // not draw it.
  for (const source of ["../bb/home-line.js", "../bb/server.js", "../bb/app.js"]) {
    const drawn = readFileSync(new URL(source, import.meta.url), "utf8")
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .join("\n");
    assert.doesNotMatch(drawn, /through your relay|model calls?"/, source + " still draws a model-call count");
  }
});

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
    ["a key whose provider sent a note", pierApiKey.usage, ""],
    ["a provider with an empty windows list and no note", { provider: "mistral", label: "Mistral", kind: "key", quota: { ok: true, windows: [] } }, ""],
    ["a provider whose windows carry no percentage", { provider: "github-copilot", label: "GitHub Copilot", quota: { ok: true, windows: [{ id: "chat", label: "Chat", usedPercent: null }] } }, ""],
  ];
  for (const [what, usage, reasonText] of cases) {
    const line = homeLine(usage, reasonText);
    assert.equal(typeof line, "string", what + " drew " + line);
    assert.ok(line.trim().length > 0, what + " drew nothing");
  }
  assert.equal(homeLine({ provider: "", reason: "none" }, ""), NO_MODEL_LINE);
  assert.equal(homeLine(null, ""), NO_MODEL_LINE);
  assert.equal(homeLine({ provider: "", reason: "unsupported" }, ""), NOTHING_LINE);
  assert.equal(homeLine({ provider: "anthropic", label: "Anthropic", calls: 7 }, ""), "Anthropic: no usage limits were reported.");
  assert.equal(PAID_PER_USE, "paid per use with your API key");
  assert.equal(NO_LIMITS, "no usage limits were reported");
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

const NOW = Date.parse("2026-12-29T12:00:00Z");
const HOUR = 3600;
const planWindow = (id, seconds, remainingPercent, hoursLeft, more = {}) => ({
  id, windowSeconds: seconds, remainingPercent, resetsAt: new Date(NOW + hoursLeft * HOUR * 1000).toISOString(), ...more,
});
const week = (left, hours, more) => planWindow("weekly", 168 * HOUR, left, hours, more);
const fiveHours = (left, hours) => planWindow("5h", 5 * HOUR, left, hours);
const lost = (windows, usage = { kind: "plan" }) => lostSoon(usage, { windows }, NOW)?.id;

test("lostSoon: a week in its last quarter with a quarter or more left", () => {
  assert.equal(lost([week(25, 42)]), "weekly");
  assert.equal(lost([week(24, 42)]), undefined, "too little left");
  assert.equal(lost([week(90, 43)]), undefined, "too early");
  assert.equal(lost([week(90, -1)]), undefined, "already over");
  assert.equal(lost([week(90, 10, { resetsAt: null })]), undefined, "no end given");
});

test("lostSoon: never 5 hours, money or an API key", () => {
  assert.equal(lost([fiveHours(100, 1)]), undefined);
  assert.equal(lost([planWindow("api", 720 * HOUR, 90, 10, { money: true })]), undefined);
  assert.equal(lost([week(90, 10)], { kind: "key" }), undefined);
  assert.equal(lostSoon({ kind: "plan" }, null, NOW), null);
});

test("lostSoon: not while another empty window lasts as long, but after one that ends sooner", () => {
  assert.equal(lost([week(90, 10), planWindow("monthly", 720 * HOUR, 0, 100)]), undefined);
  assert.equal(lost([fiveHours(0, 2), week(90, 10)]), "weekly");
});

test("lostSoon: of two, the one that ends first; a window without a length goes by its name", () => {
  assert.equal(lost([planWindow("monthly", 720 * HOUR, 80, 100), week(80, 20)]), "weekly");
  assert.equal(lost([week(80, 20, { windowSeconds: null })]), "weekly");
});

test("windowLength: as the provider says, else by a name that settles it, and a month's name doesn't", () => {
  assert.equal(windowLength({ label: "Weekly window", windowSeconds: 600_000 }), 600_000);
  assert.equal(windowLength({ label: "5h window", windowSeconds: null }), 18_000);
  assert.equal(windowLength({ label: "Weekly window", windowSeconds: 0 }), 604_800);
  assert.equal(windowLength({ label: "Monthly window", windowSeconds: null }), null);
  assert.equal(windowLength({ label: "Fable" }), null);
});
