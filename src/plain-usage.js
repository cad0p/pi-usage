// The local half for a plain Pi Roam or bb (nothing of piercloud around it): turns pi-usage's own
// quota report (the CLI's collectQuota, src/engine.js) into the same rows the relay answers with,
// so the page, the side panel and bb draw both from the same code. No provider is asked here: the
// engine does that, with the credentials the CLI already owns, read-only.

/** The account words in a slot: null is account 1; "2" is 2; "2-work" is 2 named work. */
export function parseSlot(slot) {
  if (typeof slot !== "string" || slot === "") return { number: 1, nickname: "" };
  const match = /^(\d+)(?:-(.+))?$/.exec(slot);
  if (match === null) return { number: 1, nickname: slot };
  return { number: Number(match[1]), nickname: match[2] ?? "" };
}

const idOf = (family, slot) => (slot === null || slot === undefined || slot === "" ? family : family + "-" + slot);

/**
 * One relay-shaped usage row for one QuotaResult, with the shared-budget shares the engine merged.
 *
 * @param {Record<string, any>} quota
 * @param {number} several how many accounts the family has in this report
 */
function rowOf(quota, several) {
  const { number, nickname } = parseSlot(quota.slot);
  const id = idOf(quota.family, quota.slot);
  const row = {
    id,
    provider: quota.family,
    slot: quota.family,
    number,
    nickname,
    label: quota.label || quota.family,
    kind: quota.windows?.length ? "subscription" : quota.sourceKind === "claude-code" ? "subscription" : "key",
    account: typeof quota.account === "string" ? quota.account : "",
    reason: "",
    fetchedAt: quota.updatedAt ?? null,
    calls: 0,
    callsBy: {},
    lastStatus: 0,
    quota,
    shares: [],
  };
  const slots = Array.isArray(quota.sharedSlots) && quota.sharedSlots.length > 1 ? quota.sharedSlots : [quota.slot ?? null];
  row.shares = slots.map((slot) => {
    const words = parseSlot(slot);
    return { id: idOf(quota.family, slot), provider: quota.family, number: words.number, nickname: words.nickname, label: row.label };
  });
  const names = several ? row.shares.map((one) => one.nickname || String(one.number)) : [nickname].filter((one) => one !== "");
  row.title = [row.label, ...names].join(" · ");
  return row;
}

/**
 * The rows a plain Pi Roam or bb draws from the engine's report: connected accounts only, family order.
 *
 * @param {{ providers?: Array<Record<string, any>> } | null | undefined} report
 */
export function plainRows(report) {
  const results = (report?.providers ?? []).filter((quota) => quota && quota.notConfigured !== true);
  const counts = new Map();
  for (const quota of results) {
    const accounts = Array.isArray(quota.sharedSlots) && quota.sharedSlots.length > 1 ? quota.sharedSlots.length : 1;
    counts.set(quota.family, (counts.get(quota.family) ?? 0) + accounts);
  }
  return results.map((quota) => rowOf(quota, (counts.get(quota.family) ?? 0) > 1));
}

/** The sentence a plain Pi Roam shows over an empty list. */
export const PLAIN_NO_ACCOUNT = "No account is connected yet. Sign in with Pi, or with Claude Code, and it shows here.";
