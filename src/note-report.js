/** The used-up files (pc/used-up.js) as the pi CLI and piquota write it: from the engine's results, by family and slot. */

import { FAMILY_BY_PROVIDER } from "./auth/pi-auth.js";
import { resolveAgentDir } from "./local/history.js";
import { noteUsedUp } from "./pc/used-up.js";

/**
 * The auth.json names a result stands for: `anthropic`, `mistral-2-work`; every one of a shared budget.
 *
 * @param {import("./model.js").QuotaResult} result
 * @returns {string[]}
 */
export function accountIdsOf(result) {
  const base = Object.keys(FAMILY_BY_PROVIDER).find((provider) => FAMILY_BY_PROVIDER[provider] === result.family);
  // Claude Code's own sign-in is in no auth.json: no chat of pi runs on it.
  if (base === undefined || result.sourceKind === "claude-code") return [];
  return (result.sharedSlots ?? [result.slot]).map((slot) => (slot ? `${base}-${slot}` : base));
}

/**
 * @param {import("./model.js").QuotaResult[]} results Just read, not a cached or kept one.
 * @param {{ env?: Record<string, string | undefined>, home?: string, now?: number }} [options]
 */
export function noteReport(results, options = {}) {
  noteUsedUp(resolveAgentDir(options), results.flatMap((quota) => accountIdsOf(quota).map((id) => ({ id, quota }))), options.now);
}
