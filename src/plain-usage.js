// Usage for an app that runs beside the pi CLI on a person's own machine (Pi Roam from npm): the engine's own report, on
// the credentials the CLI already has, as the rows src/pc/relay-usage.js makes of a relay's answer, so the page draws
// both with the same code. A row carries the account's e-mail address: roam/answer.ts leaves it out of what it sends.
import { collectQuota, enabledFamilies } from "./engine.js";
import { nameOf, passes as passingStatus, withShared } from "./pc/relay-usage.js";
import { isAuthFailure, isThrottled, retryAfterFromError } from "./providers/backoff.js";
import { resolveFamilyTtls } from "./refresh.js";
import { DEFAULT_MAX_STICKY_AGE_MS, isTransientError } from "./sticky.js";

/** A person's Refresh asks again after this long, as in pc/gate-usage.js. */
const FORCED_MS = 15_000;
const CALL_MS = 10_000;
const MIN_PAUSE_MS = 5 * 60_000;
const MAX_PAUSE_MS = 30 * 60_000;

/** @typedef {import("./model.js").QuotaResult & { identity?: string, asked?: boolean }} Result */
/**
 * What one read leaves for the next, by family: when it was asked, until when it isn't asked again, and each account's
 * answer with the last good one. Plain JSON.
 * @typedef {Record<string, { at: number, until: number, accounts: { result: Result, good: Result | null }[] }>} Last
 */

/**
 * Reads the accounts signed in on this machine: one row each, in the CLI's order. Who is signed in is looked up every
 * time, so numbers of an account that left never stay. Each provider is asked on the CLI's own clock (Claude every five
 * minutes, the others every minute), or sooner for an account that is new. One that was asked too often gets a pause that
 * neither a Refresh nor its other accounts end. An account that fails for a moment keeps its last numbers, its own only.
 * The browser's cookies and history are never read, and Claude Code's files are only read.
 *
 * @param {Last} last  What the read before answered; {} at first.
 * @param {boolean} fresh  A person pressed Refresh.
 * @param {{ collect?: typeof collectQuota, now?: number, env?: Record<string, string | undefined> }} [options]
 */
export async function refreshed(last, fresh, { collect = collectQuota, now = Date.now(), env = process.env } = {}) {
  const ttls = resolveFamilyTtls();
  const families = enabledFamilies({ env });
  const ask = async (options) =>
    (await collect({ env, now, timeoutMs: CALL_MS, allowBrowser: false, recoverStaleLock: false, perAccount: true, ...options })).byFamily;
  const here = await ask({ families, accountsOnly: true });
  /** @type {Last} */
  const next = {};
  const due = [];
  for (const family of families) {
    const { at, until, accounts } = last[family] ?? { at: 0, until: 0, accounts: [] };
    const present = (here[family] ?? [])
      .filter(({ notConfigured }) => !notConfigured)
      .map((result) => accounts.find((one) => sameAccount(one.result, result)) ?? { result, good: null });
    next[family] = { at, until, accounts: present };
    const soon = fresh || present.some(({ result }) => result.asked === false);
    if (present.length > 0 && now >= Math.max(at + (soon ? FORCED_MS : ttls[family] * 1000), until)) due.push(family);
  }
  if (due.length > 0) {
    const answered = await ask({ families: due });
    for (const family of due) next[family] = entryOf(answered[family] ?? [], next[family].accounts, now);
  }
  return { last: next, rows: families.flatMap((family) => rowsOf(next[family].accounts, now)) };
}

/** The slot alone doesn't say whose numbers they were: another account may have signed in there since. */
const sameAccount = (one, other) => one.slot === other.slot && one.identity === other.identity;

const PAUSED = /^backing off\b.*next attempt in (\d+)s/;

/** How long a provider that answered this is left alone: 0, five minutes to thirty, or the pause the CLI is already in. */
function pauseMs(error) {
  const paused = PAUSED.exec(error ?? "");
  if (paused) return Math.min(Number(paused[1]) * 1000, MAX_PAUSE_MS);
  if (!isThrottled(error)) return 0;
  return Math.min(Math.max((retryAfterFromError(error) ?? 0) * 1000, MIN_PAUSE_MS), MAX_PAUSE_MS);
}

/** The engine's own words, without what the provider wrote after its status: that text can say anything. */
const ownWords = (error) => (error ?? "").replace(/\(403\b.*$/s, "(403)").replace(/(HTTP \d{3}):.*$/s, "$1");
const statusOf = (said) => Number(/HTTP (\d{3})/.exec(said)?.[1] ?? 0);

/** An access token that ran out, and wasn't renewed for this read. */
const ended = ({ expiresInMin, tokenRenewedInMemory }) => typeof expiresInMin === "number" && expiresInMin <= 0 && tokenRenewedInMemory !== true;

/** Whether a later read gets past this failure. An ended sign-in doesn't, whatever the provider said about it. */
function passes(result) {
  if (result.ok) return false;
  if (result.asked === false) return true;
  if (ended(result)) return false;
  const said = ownWords(result.error);
  const status = statusOf(said);
  // "request failed" opens every failure of some providers, and reads as a passing one.
  return pauseMs(said) > 0 || (status > 0 ? passingStatus(status) : isTransientError(said.replace(/request failed/gi, "")));
}

/** Why an account has no numbers, in fixed sentences: some of the engine's own carry the provider's text. */
function failureText(result) {
  const said = ownWords(result.error);
  if (/\(403\b/.test(said)) return "This account can't read its usage, or its plan isn't active.";
  if (ended(result) || isAuthFailure(said)) {
    return result.sourceKind === "claude-code"
      ? "The sign-in ran out or was refused. Run claude once to renew it."
      : "The sign-in or key ran out or was refused. Use it once in the pi CLI, or sign in there again.";
  }
  const status = statusOf(said);
  return status > 0 ? `The provider answered with an error (HTTP ${status}).` : "The usage could not be read.";
}

/** @returns {Last[string]} */
function entryOf(results, before, now) {
  const accounts = results
    .filter(({ notConfigured }) => !notConfigured)
    .map((result) => {
      if (result.ok) return { result, good: result };
      const good = before.find((one) => sameAccount(one.result, result))?.good ?? null;
      const recent = good !== null && now - Date.parse(good.updatedAt) <= DEFAULT_MAX_STICKY_AGE_MS;
      return { result, good: recent && passes(result) ? good : null };
    });
  return { at: now, until: now + Math.max(0, ...results.map(({ error }) => pauseMs(error))), accounts };
}

/** Which account a slot is: none is the first, "2" the second, "2-work" the second with a name, "1-api" the first's API key. */
function parseSlot(slot) {
  const [, number, name = ""] = /^(\d+)(?:-(.+))?$/.exec(slot || "1") ?? [null, "1", slot];
  // Some people name an account by its e-mail address, which stays off the page.
  return { number: Number(number), nickname: name.replace(/@.*$/s, "") };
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
      quota: silent ? null : { ...from, windows, error: from.ok ? null : failureText(from) },
    };
  });
  return withShared(read, nameOf).map((row) => {
    const which = read.length > 1 ? row.shares.map(nameOf) : [row.nickname].filter((name) => name !== "");
    return { ...row, title: [row.label, ...which].join(" · ") };
  });
}
