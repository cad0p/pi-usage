// Usage for an app that runs beside the pi CLI on a person's own machine (Pi Roam from npm): the engine's own report, on
// the credentials the CLI already has, as the rows src/pc/relay-usage.js makes of a relay's answer, so the page draws
// both with the same code. A row carries the account's e-mail address: roam/answer.ts leaves it out of what it sends.
import { collectQuota, enabledFamilies } from "./engine.js";
import { nameOf, withShared } from "./pc/relay-usage.js";
import { isThrottled, retryAfterFromError } from "./providers/backoff.js";
import { resolveFamilyTtls } from "./refresh.js";
import { DEFAULT_MAX_STICKY_AGE_MS, isTransientError } from "./sticky.js";

/** A person's Refresh asks again after this long, as in pc/gate-usage.js. */
const FORCED_MS = 15_000;
const CALL_MS = 10_000;
const MIN_PAUSE_MS = 5 * 60_000;
const MAX_PAUSE_MS = 30 * 60_000;

/** @typedef {import("./model.js").QuotaResult & { identity?: string }} Result */
/**
 * What one read leaves for the next, by family: when it was asked, until when it isn't asked again, and each account's
 * answer with the last good one. Plain JSON.
 * @typedef {Record<string, { at: number, until: number, accounts: { result: Result, good: Result | null }[] }>} Last
 */

/**
 * Reads the accounts signed in on this machine: one row each, in the CLI's order. Each provider is asked on the CLI's
 * own clock (Claude every five minutes, the others every minute). One that was asked too often gets a pause that neither
 * a Refresh nor its other accounts end. An account that fails for a moment keeps its last numbers, its own only. The
 * browser's cookies and history are never read, and Claude Code's files are only read.
 *
 * @param {Last} last  What the read before answered; {} at first.
 * @param {boolean} fresh  A person pressed Refresh.
 * @param {{ collect?: typeof collectQuota, now?: number, env?: Record<string, string | undefined> }} [options]
 */
export async function refreshed(last, fresh, { collect = collectQuota, now = Date.now(), env = process.env } = {}) {
  const ttls = resolveFamilyTtls();
  const families = enabledFamilies({ env });
  const due = families.filter((family) => {
    const { at, until } = last[family] ?? { at: 0, until: 0 };
    return now >= Math.max(at + (fresh ? FORCED_MS : ttls[family] * 1000), until);
  });
  /** @type {Last} */
  const next = { ...last };
  if (due.length > 0) {
    const { byFamily } = await collect({ families: due, env, now, timeoutMs: CALL_MS, allowBrowser: false, recoverStaleLock: false, perAccount: true });
    for (const family of due) next[family] = entryOf(byFamily[family] ?? [], last[family]?.accounts ?? [], now);
  }
  return { last: next, rows: families.flatMap((family) => rowsOf(next[family]?.accounts ?? [], now)) };
}

const PAUSED = /^backing off\b.*next attempt in (\d+)s/;

/** How long a provider that answered this is left alone: 0, five minutes to thirty, or the pause the CLI is already in. */
function pauseMs(error) {
  const paused = PAUSED.exec(error ?? "");
  if (paused) return Math.min(Number(paused[1]) * 1000, MAX_PAUSE_MS);
  if (!isThrottled(error)) return 0;
  return Math.min(Math.max((retryAfterFromError(error) ?? 0) * 1000, MIN_PAUSE_MS), MAX_PAUSE_MS);
}

/** Whether a later read gets past this failure. An ended sign-in doesn't, whatever the provider said about it. */
function passes({ ok, error, expiresInMin, tokenRenewedInMemory }) {
  const ended = typeof expiresInMin === "number" && expiresInMin <= 0 && tokenRenewedInMemory !== true;
  return !ok && !ended && (pauseMs(error) > 0 || isTransientError(error));
}

/** @returns {Last[string]} */
function entryOf(results, before, now) {
  const accounts = results
    .filter(({ notConfigured }) => !notConfigured)
    .map((result) => {
      if (result.ok) return { result, good: result };
      // The slot alone doesn't say whose numbers they were: another account may have signed in there since.
      const good = before.find((one) => one.result.slot === result.slot && one.result.identity === result.identity)?.good ?? null;
      const recent = good !== null && now - Date.parse(good.updatedAt) <= DEFAULT_MAX_STICKY_AGE_MS;
      return { result, good: recent && passes(result) ? good : null };
    });
  // Nobody was asked for a provider without an account, so a new sign-in shows at the next read.
  return { at: accounts.length > 0 ? now : 0, until: now + Math.max(0, ...results.map(({ error }) => pauseMs(error))), accounts };
}

/** Which account a slot is: none is the first, "2" the second, "2-work" the second with a name, "1-api" the first's API key. */
function parseSlot(slot) {
  const [, number, name = ""] = /^(\d+)(?:-(.+))?$/.exec(slot || "1") ?? [null, "1", slot];
  // Some people name an account by its e-mail address, which stays off the page.
  return { number: Number(number), nickname: name.replace(/@.*$/s, "") };
}

/** A failure in the engine's words, without what the provider wrote after its status: that text can hold anything. */
function shortError(error) {
  if (!error) return error;
  return error.startsWith("provider crashed") ? "Usage could not be read." : error.replace(/(HTTP \d{3}):.*$/s, "$1");
}

/** The rows of one provider. */
function rowsOf(accounts, now) {
  const taken = new Set();
  const read = accounts.map(({ result, good }, index) => {
    const { family, label, slot } = result;
    let { number, nickname } = parseSlot(slot);
    while (taken.has(number)) number++;
    taken.add(number);
    const waiting = passes(result);
    const from = waiting ? good : result;
    // A window that began again since these numbers has other ones now.
    const windows = (from?.windows ?? []).filter(({ resetsAt }) => !(Date.parse(resetsAt ?? "") <= now));
    const silent = from === null || (windows.length === 0 && (waiting || from.windows.length > 0));
    // The ending says which budget the account spends (budgetOf in providers/mistral.js).
    const api = /(^|-)api$/.test(slot ?? "") ? "-api" : "";
    return {
      id: index === 0 && api === "" ? family : `${family}-${index + 1}${api}`,
      provider: family,
      label,
      number,
      nickname,
      kind: result.sourceKind === "claude-code" || windows.length > 0 ? "subscription" : "key",
      account: result.account,
      reason: waiting || silent ? "unanswered" : "",
      fetchedAt: (from ?? result).updatedAt,
      quota: silent ? null : { ...from, windows, error: shortError(from.error) },
    };
  });
  return withShared(read, nameOf).map((row) => {
    const which = read.length > 1 ? row.shares.map(nameOf) : [row.nickname].filter((name) => name !== "");
    return { ...row, title: [row.label, ...which].join(" · ") };
  });
}
