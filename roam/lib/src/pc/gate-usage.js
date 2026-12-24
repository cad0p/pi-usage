/**
 * Plan usage asked at the provider itself, for the accounts that left the model relay. The slice's secret gate swaps the
 * account's stand-in for the key on the way out, so nothing here ever holds one.
 *
 * It answers in the relay's own shape (relay-usage.js), with the relay's rules for how often a provider is asked, so
 * the page reads both the same way. When the relay goes, only its half of the merge goes.
 */
import { readNameOf, RELAY_USAGE_VERSION, replayFetch, ROWS } from "./relay-usage.js";

const KEPT_MS = 60_000;
const KEPT_FAILED_MS = 30_000;
const FORCED_MS = 15_000;
/** Below the 20 s a page waits: a provider that hangs costs its own row. */
const CALL_MS = 10_000;

/**
 * @typedef {Object} GateAccount
 * @property {string} id        The account, "mistral-2-work".
 * @property {string} slot      Its provider, "mistral".
 * @property {number} number
 * @property {string} nickname
 * @property {string} label     What the model list calls the provider.
 * @property {"key" | "subscription"} kind
 * @property {string} standIn
 */

/**
 * GitHub gives Copilot's quota only to the long-lived GitHub token, which the gate lets out for nothing but the trade
 * for a short one.
 *
 * @param {GateAccount} account
 */
const asks = ({ slot }) => slot !== "github-copilot" && Object.hasOwn(ROWS, slot);

/**
 * What the provider's own reader (src/providers/) asks, kept as the relay keeps it: a status, and the body of a good one.
 *
 * @param {GateAccount} account
 * @param {typeof fetch} fetchFn
 * @param {number} timeoutMs
 */
async function readsOf({ slot, kind, standIn }, fetchFn, timeoutMs) {
  /** @type {Record<string, { status: number, body?: unknown }>} */
  const reads = {};
  let silent = false;
  const keeping = async (url, init) => {
    const name = readNameOf(url);
    try {
      const response = await fetchFn(url, { ...init, redirect: "error" });
      reads[name] = { status: response.status, ...(response.ok ? { body: await response.json() } : {}) };
    } catch {
      const late = init.signal.aborted;
      silent ||= late;
      reads[name] = { status: late ? 504 : 502 };
    }
    return replayFetch(reads)(url);
  };
  const credential = { access: standIn, key: standIn, kind: kind === "key" ? "api_key" : "oauth", source: "gate" };
  await ROWS[slot].fetchQuota(/** @type {any} */ (credential), { fetchFn: /** @type {any} */ (keeping), timeoutMs });
  return { reads, silent };
}

/**
 * One reader for as long as the process runs: it remembers each account's last answer.
 *
 * @param {{ fetchFn?: typeof fetch, now?: () => number, timeoutMs?: number }} [options]
 */
export function gateUsage({ fetchFn = fetch, now = Date.now, timeoutMs = CALL_MS } = {}) {
  /** @type {Map<string, { standIn: string, at: number, keep: number, last?: { reads: object, at: number }, answer: Promise<object> }>} */
  const kept = new Map();

  /** @param {GateAccount} account */
  async function ask(account, entry) {
    const { reads, silent } = await readsOf(account, fetchFn, timeoutMs);
    if (Object.values(reads).some(({ status }) => status < 200 || status > 299)) entry.keep = KEPT_FAILED_MS;
    const fetched_at = new Date(entry.at).toISOString();
    if (!silent) {
      if (Object.values(reads).some(({ body }) => body !== undefined)) entry.last = { reads, at: entry.at };
      return { reason: "", fetched_at, reads };
    }
    const { last } = entry;
    return {
      reason: "unanswered",
      fetched_at,
      reads,
      ...(last === undefined ? {} : { last_reads: last.reads, last_fetched_at: new Date(last.at).toISOString() }),
    };
  }

  /** @param {GateAccount} account */
  function answerOf(account, fresh) {
    const before = kept.get(account.id);
    const same = before?.standIn === account.standIn ? before : undefined;
    const age = same === undefined ? Infinity : now() - same.at;
    if (same !== undefined && age < (fresh ? Math.min(FORCED_MS, same.keep) : same.keep)) return same.answer;
    const entry = { standIn: account.standIn, at: now(), keep: KEPT_MS, last: same?.last, answer: /** @type {any} */ (undefined) };
    entry.answer = ask(account, entry);
    kept.set(account.id, entry);
    return entry.answer;
  }

  /**
   * The relay's answer with the gate's accounts in it: asked here in place of the relay's entry, or added.
   *
   * @param {unknown} relayed  The relay's answer, or undefined for a slice without one.
   * @param {GateAccount[]} accounts
   * @param {boolean} [fresh]  Ask again unless the last answer is only seconds old.
   */
  return async function withGate(relayed, accounts, fresh = false) {
    const root = /** @type {any} */ (relayed);
    const theirs = Array.isArray(root?.accounts) ? root.accounts : [];
    const held = new Map(theirs.map((entry) => [entry?.provider, entry]));
    const ours = await Promise.all(
      accounts.map(async (account) => {
        const { id, slot, number, nickname, label, kind } = account;
        const relays = held.get(id);
        if (!asks(account)) return relays ?? { provider: id, slot, number, nickname, label, kind, reason: "unsupported", reads: {} };
        return { provider: id, slot, number, nickname, label, ...relays, kind, ...(await answerOf(account, fresh)) };
      }),
    );
    const on = new Set(accounts.map(({ id }) => id));
    const all = [...theirs.filter((entry) => !on.has(entry?.provider)), ...ours];
    // The relay's order, and the pi CLI's: by provider, then by number.
    const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    all.sort((a, b) => order(a.slot, b.slot) || a.number - b.number || order(a.provider, b.provider));
    return { ...root, version: RELAY_USAGE_VERSION, accounts: all };
  };
}
