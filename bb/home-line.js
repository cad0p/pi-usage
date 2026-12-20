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
// Kept out of bb/app.js because that module needs bb's plugin runtime (react and
// @get-bb/plugin-sdk/app) and cannot be imported by a test; this one is plain
// and tests/home-line.test.mjs runs the live bodies through it. It lives in bb/
// (not bb/lib), which scripts/vendor-pc.mjs owns byte-for-byte from src/.
import { humanReset } from "./lib/src/model.js";

/** Drawn before the relay has answered: the card is never blank, not even at first paint. */
export const WAITING_LINE = "Reading your model relay…";

/** Drawn when the route did not answer, or answered something that is not a usage body. */
export const UNREADABLE_LINE = "Usage could not be read just now; reload this page to try again.";

/** Drawn for an empty answer whose cause is not a missing model. */
export const NOTHING_LINE = "No provider reports usage limits on this machine yet.";

/** Where a model key is set, in the words of the page that sets it. */
export const NO_MODEL_HINT = "Set one under Pi (durable), Configuration, Model.";

/** The whole "no model chosen" sentence, so the card and its test cannot drift. */
export const NO_MODEL_LINE = "No model is chosen yet. " + NO_MODEL_HINT;

/**
 * The reset column of a window, as a sentence.
 *
 * @param {{ resetsAt?: string | null }} w
 * @returns {string}
 */
export function resetText(w) {
  if (!w.resetsAt) return "";
  const left = Math.max(0, Math.round((Date.parse(w.resetsAt) - Date.now()) / 1000));
  return humanReset(left).replace(/^reset/, "resets");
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
 * @returns {string}
 */
export function homeLine(usage, reasonText) {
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
    return who + ": " + w.label + " " + Math.round(w.usedPercent) + "% used" + (reset ? ", " + reset : "");
  }
  return who + ": " + usage.calls + (usage.calls === 1 ? " model call" : " model calls") + " through your relay";
}
