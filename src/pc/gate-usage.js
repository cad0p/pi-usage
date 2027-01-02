/**
 * Plan usage asked at the provider itself, for the accounts that left the model relay. The slice's secret gate swaps the
 * account's stand-in for the key on the way out, so nothing here ever holds one. Pi Roam asks with the stand-in itself;
 * in pc-agentd the host puts it in (`host.gate`), and this holds a placeholder.
 *
 * It answers in the relay's own shape (relay-usage.js), with the relay's rules for how often a provider is asked, so
 * the page reads both the same way. When the relay goes, only its half of the merge goes.
 */
import { retryAfterSec } from "../http.js";
import { EXTRA_READ, numbersOf, passes, readNameOf, RELAY_USAGE_VERSION, replayFetch, ROWS } from "./relay-usage.js";

const KEPT_MS = 60_000;
/** The pi CLI's own times (refresh.js, backoff.js): Claude refuses a caller that asks every minute, and a provider that
 * refused is left alone for at least five minutes, or as long as it says, up to half an hour. */
const KEPT_CLAUDE_MS = 5 * 60_000;
const REFUSED_MS = 5 * 60_000;
const REFUSED_MAX_MS = 30 * 60_000;
const KEPT_FAILED_MS = 30_000;
const FORCED_MS = 15_000;
/** Below the 20 s a page waits: a provider that hangs costs its own row. */
const CALL_MS = 10_000;
const MAX_ANSWER = 1 << 20;

/** The only names kept of a provider's answer: the relay's own list (pc-tenant modelrelay/usage.go, usageFields). */
const KEPT_NAMES = new Set(
  `five_hour seven_day seven_day_opus seven_day_sonnet utilization resets_at extra_usage is_enabled used_credits monthly_limit
  decimal_places currency limits kind group percent is_active severity
  plan_type rate_limit primary_window secondary_window used_percent limit_window_seconds reset_after_seconds reset_at credits
  has_credits unlimited balance
  rate_limit_reset_credits available_count reset_type status expires_at
  cedar_ember eligible ineligible_reason grants resets_left ends_at paused usable_now
  copilot_plan access_type_sku quota_reset_date quota_reset_date_utc quota_snapshots premium_interactions chat completions
  entitlement remaining quota_remaining percent_remaining overage_count
  plan_name payg_enabled vibe_payg_enabled vibe_budget api_budget usage_percentage initial_budget`.split(/\s+/),
);

/**
 * Those names, and of the values numbers, booleans, null and short strings on one line. Undefined when nothing is left.
 *
 * @param {unknown} value
 * @returns {unknown}
 */
function filtered(value, depth = 0) {
  if (depth > 6) return undefined;
  if (typeof value === "string") return value.length > 64 || /[\r\n\t\0]/.test(value) ? undefined : value;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.slice(0, 32).map((item) => filtered(item, depth + 1)).filter((one) => one !== undefined);
  const names = Object.keys(value).filter((name) => KEPT_NAMES.has(name));
  return Object.fromEntries(names.map((name) => [name, filtered(value[name], depth + 1)]).filter(([, one]) => one !== undefined));
}

/** @param {Response} response */
async function bodyOf(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of /** @type {any} */ (response.body ?? [])) {
    size += chunk.length;
    if (size > MAX_ANSWER) throw new Error("the provider's answer is over 1 MiB");
    chunks.push(chunk);
  }
  return filtered(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

/**
 * @typedef {Object} GateAccount
 * @property {string} id        The account, "mistral-2-work".
 * @property {string} slot      Its provider, "mistral".
 * @property {number} number
 * @property {string} nickname
 * @property {string} label     What the model list calls the provider.
 * @property {"key" | "subscription"} kind
 * @property {string} standIn
 * @property {string} [version]  Another one once the account has another stand-in, where `standIn` is a placeholder.
 * @property {string} [address]  The person's address at the provider, when this account is a sign-in whose keeper told
 *   the page whose it is: the gate's own sign-in door, which the kernel opens to Pi Roam's user and bb's alone
 *   (plugin gate.ts). Absent wherever nobody may be told: the agents' user is refused at that socket, so an agent
 *   carrying out a guest's message in a shared chat holds no address at all.
 */

/**
 * The number and nickname in an account's id, and its label when the model list calls it `shown`: "Mistral (work)",
 * "Mistral 2", or "Mistral" alone.
 *
 * @param {string} id
 * @param {string} slot
 * @param {string} [shown]
 */
export function wordsOf(id, slot, shown = "") {
  const [, number, own = ""] = /^-([0-9]+)(?:-(.+))?$/.exec(id.slice(slot.length)) ?? [];
  if (number === undefined) return { number: 1, nickname: "", label: shown || slot };
  const [, label = shown || slot, nickname = own] = /^(.+?)(?: \(([^()]+)\)| [0-9]+)$/.exec(shown) ?? [];
  return { number: Number(number), nickname, label };
}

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
 * @param {(url: string, init: RequestInit, account: GateAccount) => Promise<Response>} fetchFn
 * @param {number} timeoutMs
 */
async function readsOf(account, fetchFn, timeoutMs) {
  const { slot, kind, standIn } = account;
  /** @type {Record<string, { status: number, body?: unknown }>} */
  const reads = {};
  let refused = 0;
  const keeping = async (url, init) => {
    const name = readNameOf(url);
    try {
      const response = await fetchFn(url, { ...init, redirect: "error" }, account);
      if (!response.ok) response.body?.cancel().catch(() => {});
      if (response.status === 429 && name !== EXTRA_READ) {
        const wait = (retryAfterSec(response.headers) ?? 0) * 1000;
        refused = Math.max(refused, REFUSED_MS, Math.min(wait, REFUSED_MAX_MS));
      }
      reads[name] = { status: response.status, ...(response.ok ? { body: await bodyOf(response) } : {}) };
    } catch {
      reads[name] = { status: init.signal.aborted ? 504 : 502 };
    }
    return replayFetch(reads)(url);
  };
  const credential = { access: standIn, key: standIn, kind: kind === "key" ? "api_key" : "oauth", source: "gate" };
  // A value the reader can't take is said when the reads are parsed again, on this account's row alone.
  await ROWS[slot].fetchQuota(/** @type {any} */ (credential), { fetchFn: /** @type {any} */ (keeping), timeoutMs }).catch(() => {});
  return { reads, refused };
}

/**
 * The relay's answer with the gate's accounts in it: in place of the relay's entry, or added.
 *
 * @param {any} root  The relay's answer; undefined for a slice without one.
 * @param {any[]} entries  The gate's accounts, answered.
 */
export function joined(root, entries) {
  const theirs = Array.isArray(root?.accounts) ? root.accounts : [];
  const held = new Map(theirs.map((entry) => [entry?.provider, entry]));
  const ours = entries.map((entry) => {
    const relays = held.get(entry.provider);
    if (relays !== undefined && entry.reason === "unsupported") return relays;
    const { number, nickname, label } = relays ?? entry;
    return { ...entry, number, nickname, label };
  });
  const on = new Set(entries.map(({ provider }) => provider));
  const all = [...theirs.filter((entry) => !on.has(entry?.provider)), ...ours];
  // The relay's order, and the pi CLI's: by provider, then by number.
  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  all.sort((a, b) => order(a.slot, b.slot) || a.number - b.number || order(a.provider, b.provider));
  return { ...root, version: RELAY_USAGE_VERSION, accounts: all };
}

/**
 * One reader for as long as the process runs: it remembers each account's last answer.
 *
 * @param {{ fetchFn?: Parameters<typeof readsOf>[1], now?: () => number, timeoutMs?: number }} [options]
 */
export function gateUsage({ fetchFn = fetch, now = Date.now, timeoutMs = CALL_MS } = {}) {
  /** @type {Map<string, { key: string, at: number, keep: number, refused: boolean, last?: { reads: object, at: number }, answer: Promise<object> }>} */
  const kept = new Map();

  /** @param {GateAccount} account */
  async function ask(account, entry) {
    const { reads, refused } = await readsOf(account, fetchFn, timeoutMs);
    const statuses = numbersOf(reads).map(({ status }) => status);
    if (statuses.some((status) => status < 200 || status > 299)) entry.keep = refused ? now() - entry.at + refused : KEPT_FAILED_MS;
    entry.refused = refused > 0;
    const answer = { reason: "", fetched_at: new Date(entry.at).toISOString(), reads };
    if (!statuses.some(passes)) {
      if (Object.values(reads).some(({ body }) => body !== undefined)) entry.last = { reads, at: entry.at };
      return answer;
    }
    const { last } = entry;
    return last === undefined ? answer : { ...answer, last_reads: last.reads, last_fetched_at: new Date(last.at).toISOString() };
  }

  /** @param {GateAccount} account */
  function answerOf(account, fresh) {
    const before = kept.get(account.id);
    const key = account.version ?? account.standIn;
    const same = before?.key === key ? before : undefined;
    const age = same === undefined ? Infinity : now() - same.at;
    // A person's Refresh doesn't end the pause of a provider that refused.
    if (same !== undefined && age < (fresh && !same.refused ? Math.min(FORCED_MS, same.keep) : same.keep)) return same.answer;
    const keep = account.slot === "anthropic" ? KEPT_CLAUDE_MS : KEPT_MS;
    const entry = { key, at: now(), keep, refused: false, last: same?.last, answer: /** @type {any} */ (undefined) };
    entry.answer = ask(account, entry);
    kept.set(account.id, entry);
    return entry.answer;
  }

  /**
   * The relay's answer with the gate's accounts asked here.
   *
   * @param {unknown} relayed  The relay's answer, or a promise of it; undefined for a slice without one.
   * @param {GateAccount[]} accounts
   * @param {boolean} [fresh]  Ask again unless the last answer is only seconds old.
   */
  return async function withGate(relayed, accounts, fresh = false) {
    const entries = accounts.map(async (account) => {
      const { id, slot, number, nickname, label, kind, address } = account;
      const answer = asks(account) ? await answerOf(account, fresh) : { reason: "unsupported", reads: {} };
      // `account` is the relay's own name for "whose sign-in this is" (relay-usage.js reads it into the credential), so
      // the address travels the same road the relay's admin-socket answer does, and the owner-only rule there applies.
      const whose = address === undefined || address === "" ? {} : { account: address };
      return { provider: id, slot, number, nickname, label, kind, ...whose, ...answer };
    });
    return joined(await relayed, await Promise.all(entries));
  };
}
