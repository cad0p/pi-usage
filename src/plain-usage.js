// Usage for an app that runs beside the pi CLI on a person's own machine (Pi Roam from npm): the engine's own report, on
// the credentials the CLI already has, as the rows src/pc/relay-usage.js makes of a relay's answer, so the page draws
// both with the same code. A row carries the account's e-mail address: roam/answer.ts leaves it out of what it sends.
import { collectQuota, enabledFamilies, FAMILIES } from "./engine.js";
import { DEFAULT_FAMILY_TTL_SEC, resolveFamilyTtls } from "./refresh.js";
import { isTransientError, mergeSticky } from "./sticky.js";

/** A person's Refresh asks again after this long, as in pc/gate-usage.js. */
const FORCED_MS = 15_000;
const CALL_MS = 10_000;

/**
 * Reads the accounts signed in on this machine: one row each, in the CLI's order. Each provider is asked on the CLI's
 * own clock (Claude every five minutes, the others every minute), and one that fails for a moment keeps its last numbers.
 * A Refresh doesn't end the pause of a provider that was asked too often (the engine's backoff, which the CLI shares),
 * and the browser's cookies are never read.
 *
 * @param {{ collect?: typeof collectQuota, now?: () => number, env?: Record<string, string | undefined> }} [options]
 */
export function localUsage({ collect = collectQuota, now = Date.now, env = process.env } = {}) {
  const ttls = resolveFamilyTtls();
  /** @type {Map<string, { at: number, results: import("./model.js").QuotaResult[], kept: boolean }>} */
  const last = new Map();
  /** @type {Promise<void> | undefined} */
  let running;

  /** @param {boolean} fresh */
  async function refresh(fresh) {
    const at = now();
    const due = enabledFamilies({ env }).filter((family) => {
      const ttl = (ttls[family] ?? DEFAULT_FAMILY_TTL_SEC) * 1000;
      return at - (last.get(family)?.at ?? -Infinity) >= (fresh ? FORCED_MS : ttl);
    });
    if (due.length === 0) return;
    const next = await collect({ families: due, env, now: at, timeoutMs: CALL_MS, allowBrowser: false });
    const previous = { byFamily: Object.fromEntries([...last].map(([family, { results }]) => [family, results])) };
    const { report, reused } = mergeSticky(/** @type {any} */ (previous), next, { now: at });
    for (const family of due) last.set(family, { at, results: report.byFamily[family] ?? [], kept: reused.includes(family) });
  }

  return async function read(fresh = false) {
    // One read at a time: whoever asks meanwhile gets the same numbers.
    running ??= refresh(fresh).finally(() => {
      running = undefined;
    });
    await running;
    return FAMILIES.flatMap((family) => {
      const { results = [], kept = false } = last.get(family) ?? {};
      return rowsOf(results, kept, now());
    });
  };
}

/** Which account a slot is: none is the first, "2" the second, "2-work" the second with a name, "work" a name alone. */
function parseSlot(slot) {
  const match = /^(\d+)(?:-(.+))?$/.exec(slot || "1");
  return match === null ? { number: 1, nickname: slot } : { number: Number(match[1]), nickname: match[2] ?? "" };
}

const idOf = (family, slot) => (slot ? `${family}-${slot}` : family);
const slotsOf = ({ slot, sharedSlots }) => (sharedSlots?.length > 1 ? sharedSlots : [slot ?? null]);

/** The rows of one provider; `kept` when these are its last numbers, not new ones. */
function rowsOf(results, kept, now) {
  const accounts = results.filter(({ notConfigured }) => !notConfigured);
  const several = accounts.flatMap(slotsOf).length > 1;
  return accounts.map((quota) => {
    const { family, label } = quota;
    const shares = slotsOf(quota).map((slot) => ({ id: idOf(family, slot), provider: family, label, ...parseSlot(slot) }));
    const names = shares.map(({ number, nickname }) => nickname || (several ? String(number) : "")).filter((name) => name !== "");
    // A window that began again since the last numbers has other ones now.
    const windows = kept ? quota.windows.filter(({ resetsAt }) => !(Date.parse(resetsAt ?? "") <= now)) : quota.windows;
    const silent = kept ? windows.length === 0 : isTransientError(quota.error);
    return {
      id: idOf(family, quota.slot),
      provider: family,
      label,
      ...parseSlot(quota.slot),
      title: [label, ...names].join(" · "),
      kind: quota.sourceKind === "claude-code" || windows.length > 0 ? "subscription" : "key",
      account: quota.account,
      reason: kept || silent ? "unanswered" : "",
      fetchedAt: quota.updatedAt,
      quota: silent ? null : { ...quota, windows },
      shares,
    };
  });
}
