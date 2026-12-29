// pi-usage, the home card's one line, and every state it can answer with.
//
// NW51-4, measured 2026-12-20 through the shared browser on :9333: on tutto (a
// piercloud with no model key) the home page's Usage card drew its heading and
// NOTHING under it, while test (a Mistral key) drew its line. The answer was
// correct and valid in both cases — GET /api/v1/plugins/pi-usage/http/usage,
// 200, on tutto:
//   {"usage":{"provider":"","label":"","kind":"","account":"","reason":"none",
//             "fetchedAt":"","calls":0,"callsBy":{},"lastStatus":0,"quota":null},
//    "reasonText":"No model is chosen yet."}
// and homeLine() turned it into null because provider was "", so UsageHome drew
// null. A card that answers silence for "there is nothing to show" is a card a
// person reads as broken, so every state here is a sentence and the empty one
// names the row that fixes it. The wording is the page's own, read first-hand:
// bb's Pi (durable) plugin settings renders the headings "Pi (durable)",
// "Configuration", "Model".
//
// And measured again 2026-12-23 on pier, the same card read "Claude: 20 model
// calls through your relay" to a person asking "what's this??". That count is
// the relay's own, since it started, and it is not a plan: pier's Claude row is
// an API key, which reports no windows at all. So the last sentence here is now
// noPlanLine: one plain sentence for a provider with no percentage to show,
// shared verbatim with bb's pane and sidebar, and never a call count.
//
// Kept out of bb/app.js because that module needs bb's plugin runtime (react and
// @get-bb/plugin-sdk/app) and cannot be imported by a test; this one is plain
// and tests/home-line.test.mjs runs the live bodies through it. bb/home-line.js
// and the Pi Roam page (roam/) read these same sentences.
import { humanReset, windowRank } from "../model.js";

/** Drawn before the first answer: the card is never blank, not even at first paint. */
export const WAITING_LINE = "Reading your model usage…";

/** Drawn when the route did not answer, or answered something that is not a usage body. */
export const UNREADABLE_LINE = "Usage could not be read just now; reload this page to try again.";

/** Drawn for an empty answer whose cause is not a missing model. */
export const NOTHING_LINE = "No provider reports usage limits on this machine yet.";

/** Where a model key is set, in the words of the page that sets it. */
export const NO_MODEL_HINT = "Set one under Pi (durable), Configuration, Model.";

/** The whole "no model chosen" sentence, so the card and its test cannot drift. */
export const NO_MODEL_LINE = "No model is chosen yet. " + NO_MODEL_HINT;

/**
 * What a key is, in plain words, when its provider reports no plan to measure
 * (measured 2026-12-23 on pier: an Anthropic API key; Anthropic reports plan
 * usage only to a subscription sign-in, so windows is always empty).
 */
export const PAID_PER_USE = "paid per use with your API key";

/**
 * Drawn when a provider answered and reported nothing this page can measure:
 * no window with a percentage, and no note saying why. It is a sentence and not
 * a silence, and never a count of model calls, which is not a plan.
 */
export const NO_LIMITS = "no usage limits were reported";

/**
 * The reset column of a window, as a sentence.
 *
 * @param {{ resetsAt?: string | null }} w
 * @returns {string}
 */
export function resetText(w) {
  if (!w.resetsAt) return "";
  const left = Math.max(0, Math.round((Date.parse(w.resetsAt) - Date.now()) / 1000));
  // "resets in 3h" reads after the comma; "resetting now" (a window at or
  // past its reset, model.js humanReset) and "reset unknown" already read as
  // they are and must not be re-prefixed into "resetsting now".
  return humanReset(left).replace(/^reset in /, "resets in ");
}

/**
 * The window closest to its limit: the one a person needs to see without
 * opening anything.
 *
 * @param {{ windows?: Array<{ usedPercent?: number | null }> } | null | undefined} quota
 * @returns {Record<string, any> | null}
 */
export function tightest(quota) {
  const windows = (quota?.windows || []).filter((w) => typeof w.usedPercent === "number");
  if (windows.length === 0) return null;
  return windows.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
}

/** How long a window of each rank (model.js, windowRank) lasts when its provider doesn't say: 5 hours, day, week, month. */
const RANK_SECONDS = [18_000, 86_400, 604_800, 2_592_000];

/** What a window is called, by its length; "" for one whose provider gives it a name of its own. */
const RANK_NAMES = { "5h window": "5h", "Daily window": "day", "Weekly window": "week", "Monthly window": "month" };

/**
 * @param {{ label: string }} w
 * @returns {"" | "5h" | "day" | "week" | "month"}
 */
export function windowName(w) {
  return RANK_NAMES[w.label] ?? "";
}

/** The lengths a name alone settles. A month's doesn't: it is 28 to 31 days. */
const NAMED_SECONDS = { "5h": 18_000, day: 86_400, week: 604_800 };

/**
 * How long a window lasts, in seconds: as its provider says, else by its name; null when neither tells.
 *
 * @param {{ label: string, windowSeconds?: number | null }} w
 * @returns {number | null}
 */
export function windowLength(w) {
  return w.windowSeconds && w.windowSeconds > 0 ? w.windowSeconds : (NAMED_SECONDS[windowName(w)] ?? null);
}

/**
 * The window of which much will be LOST if nobody uses it: a week or a month in its last quarter with a quarter or more
 * left. A shorter one comes back all day long, so nothing is lost there. Neither is money: a key pays for what it uses,
 * and an unspent budget stays with its owner (`money`, providers/mistral.js). Nor what can't be used in time, because
 * another window of the account is empty until later.
 *
 * @param {{ kind?: string }} usage
 * @param {{ windows?: Array<Record<string, any>> } | null | undefined} quota
 * @param {number} [now]
 * @returns {Record<string, any> | null}
 */
export function lostSoon(usage, quota, now = Date.now()) {
  if (usage?.kind === "key") return null;
  const windows = quota?.windows ?? [];
  const endOf = (w) => Date.parse(w.resetsAt ?? "");
  const found = windows.filter((w) => {
    const rank = windowRank(/** @type {any} */ (w));
    const left = (endOf(w) - now) / 1000;
    if (w.money || (rank !== 2 && rank !== 3) || typeof w.remainingPercent !== "number" || !(left > 0)) return false;
    if (w.remainingPercent < 25 || left > (w.windowSeconds ?? RANK_SECONDS[rank]) / 4) return false;
    return !windows.some((other) => other !== w && other.remainingPercent === 0 && !(endOf(other) < endOf(w)));
  });
  return found.sort((a, b) => endOf(a) - endOf(b))[0] ?? null;
}

/**
 * The home page's one line.
 *
 * Never null: an empty answer is a state with a sentence, because a card that
 * draws nothing is indistinguishable from a card that failed. When the server
 * gave a reason ("No model is chosen yet.", "The sign-in expired; sign in
 * again.") that sentence is the line; the missing-model case is the one that
 * also needs to say where the model is set.
 *
 * @param {Record<string, any> | null | undefined} usage the body's `usage`
 * @param {string} [reasonText] the server's own sentence for `usage.reason`
 * @param {string} [stale] the server's words beside earlier numbers of a provider that gives no new ones just now
 * @returns {string}
 */
export function homeLine(usage, reasonText, stale = "") {
  const reason = typeof usage?.reason === "string" ? usage.reason : "";
  const says = typeof reasonText === "string" ? reasonText.trim() : "";
  if (!usage || usage.provider === "") {
    if (reason === "" || reason === "none") {
      return says ? says + " " + NO_MODEL_HINT : NO_MODEL_LINE;
    }
    return says || NOTHING_LINE;
  }
  const who = (usage.quota && usage.quota.label) || usage.label || usage.provider;
  if (says) return who + ": " + says;
  if (usage.quota && !usage.quota.ok && usage.quota.error) return who + ": " + usage.quota.error;
  const w = tightest(usage.quota);
  if (w) {
    const reset = resetText(w);
    return who + ": " + w.label + " " + Math.round(w.usedPercent) + "% used" + (reset ? ", " + reset : "") + (stale ? ". " + stale : "");
  }
  return noPlanLine(usage, usage.quota);
}

/**
 * The one sentence for "this provider has no percentage to show", shared
 * verbatim by the card, bb's pane and its sidebar (bb/server.js puts this same
 * string in the shared resource's planLabel), so one state is never described
 * two ways.
 *
 * It replaced "N model calls through your relay" (pier, 2026-12-23T1539Z,
 * asked "what's this??"): a call counter the relay starts over at every restart
 * is not a plan, and it drew on a Claude API key — whose windows are empty by
 * design, because Anthropic reports plan usage only to a subscription sign-in.
 *
 * Answers "" when there is a window to show, so a caller can ask "is there a
 * sentence?" without repeating the window logic.
 *
 * @param {Record<string, any> | null | undefined} usage the body's `usage`
 * @param {Record<string, any> | null | undefined} quota usage.quota
 * @returns {string}
 */
export function noPlanLine(usage, quota) {
  if (tightest(quota)) return "";
  const who = (quota && quota.label) || usage?.label || usage?.provider || "";
  const sentence = usage?.kind === "key" && quota && quota.note ? PAID_PER_USE : NO_LIMITS;
  return who === "" ? "" : who + ": " + sentence + ".";
}
