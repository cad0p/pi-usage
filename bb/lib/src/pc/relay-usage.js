/**
 * pi-usage inside a piercloud slice: quota from pc-model-relay's usage read.
 *
 * For an account on the model relay, only pc-model-relay reads the credential:
 * the API key or the subscription sign-in (Claude, ChatGPT, GitHub Copilot)
 * lives in the slice's OpenBao. So the relay makes the provider's usage request
 * itself (an account on the secret gate is asked by gate-usage.js, which answers
 * in the same shape), with a code-constant URL per row, and
 * answers a filtered copy of the provider's JSON: numbers, booleans and short
 * strings under names that are not credential-shaped. This module turns that
 * answer into pi-usage's own QuotaResult by running the SAME provider parsers
 * the laptop uses (src/providers/*.js) over a fetch that replays the relay's
 * reads, so the slice and the laptop can never parse a provider differently.
 *
 * The relay's answer (pc-tenant agent/internal/modelrelay/usage.go, version 1):
 *   {
 *     version: 1,
 *     provider: "anthropic", label: "Anthropic", kind: "subscription" | "key" | "",
 *     account: "a@b.c"            // admin socket only; "" on the model socket
 *     reason: "" | "none" | "not_offered" | "rebind" | "expired" | "unsupported" | "unanswered"
 *             | "store",   // the relay could not READ its store: not "none", and not this page's news
 *     fetched_at: RFC 3339,
 *     reads: { usage | subscription | budget: { status: 200, body: {...} } },
 *     last_reads: { ... },        // when these reads failed: the numbers that last landed
 *     last_fetched_at: RFC 3339,  // when those numbers were read (their age)
 *     relay: { requests: { "pc-agentd": 12 }, last_upstream_status: 200 }
 *   }
 *
 * This file is copied verbatim into bb/lib and durable/lib by
 * scripts/vendor-pc.mjs, so both halves of the slice extension run it.
 */

import { fetchQuota as claudeQuota } from "../providers/claude.js";
import { fetchQuota as codexQuota } from "../providers/codex.js";
import { fetchQuota as copilotQuota } from "../providers/copilot.js";
import { fetchQuota as mistralQuota, mergeSharedBudgets } from "../providers/mistral.js";
import { humanReset } from "../model.js";
import { resetsText } from "../resets.js";

/** The relay answer version this module reads. */
export const RELAY_USAGE_VERSION = 1;

/**
 * Relay row id -> the pi-usage provider that parses it. A row not named here
 * has no usage read: the panel shows the relay's own figures for it.
 */
export const ROWS = {
  anthropic: { label: "Claude", fetchQuota: claudeQuota },
  "openai-codex": { label: "ChatGPT", fetchQuota: codexQuota },
  "github-copilot": { label: "GitHub Copilot", fetchQuota: copilotQuota },
  mistral: { label: "Mistral", fetchQuota: mistralQuota },
};

/**
 * @param {unknown} value
 * @returns {Record<string, any> | null}
 */
function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? /** @type {Record<string, any>} */ (value) : null;
}

/** When the account's usage resets expire: a read whose failure says nothing about the account or its numbers. */
export const EXTRA_READ = "resets";

/**
 * The reads an account's numbers come from.
 *
 * @param {Record<string, any>} reads
 * @returns {any[]}
 */
export const numbersOf = (reads) => Object.entries(reads).filter(([name]) => name !== EXTRA_READ).map(([, read]) => read);

/**
 * Which of the relay's reads a provider URL asks for.
 *
 * @param {string} url
 * @returns {string}
 */
export function readNameOf(url) {
  if (/\/billing\/subscription(?:$|\?)/.test(url)) return "subscription";
  if (/\/billing\/budget(?:$|\?)/.test(url)) return "budget";
  if (/\/rate-limit-reset-credits(?:$|\?)/.test(url)) return EXTRA_READ;
  return "usage";
}

/**
 * A fetch that answers each provider request from the relay's reads. A read
 * the relay did not make is a 404, which every parser already reports.
 *
 * @param {Record<string, any>} reads
 * @returns {typeof fetch}
 */
export function replayFetch(reads) {
  return /** @type {typeof fetch} */ (
    async (input) => {
      const url = typeof input === "string" ? input : String(/** @type {any} */ (input)?.url ?? input);
      const read = record(reads?.[readNameOf(url)]);
      if (!read) return new Response("", { status: 404 });
      const raw = Number(read.status);
      const status = Number.isInteger(raw) && raw >= 200 && raw <= 599 ? raw : 502;
      const body = status >= 200 && status < 300 ? JSON.stringify(read.body ?? null) : "";
      return new Response(status === 204 ? null : body, { status, headers: { "content-type": "application/json" } });
    }
  );
}

/**
 * @typedef {Object} RelayUsage
 * @property {string} provider        Relay row id ("" when no model is set).
 * @property {string} label           The row's label.
 * @property {string} kind            "subscription", "key" or "".
 * @property {string} account         Display identity ("" on the model socket).
 * @property {string} reason          Why there is no quota ("" when there is).
 * @property {string | null} fetchedAt When the numbers drawn were read: fetched_at, or
 *                                     last_fetched_at for an unanswered provider's last ones.
 * @property {number} calls           Model calls the relay has served since it started.
 * @property {Record<string, number>} callsBy
 * @property {number} lastStatus      The provider's last answer status (0 = none yet).
 * @property {import("../model.js").QuotaResult | null} quota
 */

/**
 * Turn the relay's usage answer into pi-usage's shape.
 *
 * @param {unknown} answer
 * @param {{ now?: number }} [options]
 * @returns {Promise<RelayUsage>}
 */
export async function quotaFromRelay(answer, options = {}) {
  const now = options.now ?? Date.now();
  const root = record(answer) ?? {};
  const relay = record(root.relay) ?? {};
  const callsBy = {};
  for (const [name, n] of Object.entries(record(relay.requests) ?? {})) {
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) callsBy[String(name).slice(0, 40)] = Math.round(n);
  }
  const provider = typeof root.provider === "string" ? root.provider.slice(0, 64) : "";
  const kind = root.kind === "subscription" || root.kind === "key" ? root.kind : "";
  const account = typeof root.account === "string" ? root.account.slice(0, 120) : "";
  /** @type {RelayUsage} */
  const out = {
    provider,
    label: typeof root.label === "string" ? root.label.slice(0, 80) : provider,
    kind,
    account,
    reason: typeof root.reason === "string" ? root.reason.slice(0, 40) : "",
    fetchedAt: typeof root.fetched_at === "string" ? root.fetched_at : null,
    calls: Object.values(callsBy).reduce((a, b) => a + b, 0),
    callsBy,
    lastStatus: Number.isInteger(relay.last_upstream_status) ? relay.last_upstream_status : 0,
    quota: null,
  };
  if (root.version !== RELAY_USAGE_VERSION) {
    out.reason = out.reason || "unreadable";
    return out;
  }
  const row = ROWS[provider];
  if (!row || (out.reason !== "" && out.reason !== "unanswered")) return out;
  const reads = record(root.reads) ?? {};
  const credential = {
    label: row.label,
    source: "pc-model-relay",
    sourceKind: /** @type {"pi"} */ ("pi"),
    // The parsers refuse to run without a credential; the relay holds the real
    // one, and this placeholder is never sent anywhere: replayFetch answers
    // every request from the relay's reads.
    access: "held-by-pc-model-relay",
    key: "held-by-pc-model-relay",
    kind: kind === "key" ? "api_key" : "oauth",
    email: account || null,
    account: account || undefined,
  };
  const parsed = async (from) => {
    const quota = await row.fetchQuota(/** @type {any} */ (credential), { now, fetchFn: replayFetch(from), timeoutMs: 5000 });
    return { ...quota, label: row.label, account: account || (quota.account === "unknown" ? "" : quota.account) };
  };
  try {
    const statuses = numbersOf(reads).map((read) => record(read)?.status);
    if (out.reason === "") out.quota = await parsed(reads);
    // The laptop parsers word a refusal for pi's own /login; in a slice the
    // sign-in or the key is the Model setting's, so say that instead.
    if (out.quota?.ok === false && statuses.includes(401)) {
      out.quota.error = kind === "subscription"
        ? "The provider refused the sign-in; sign in again in Settings, Model."
        : "The provider refused the key; enter it again in Settings, Model.";
    } else if (out.reason === "unanswered" || (out.quota?.ok === false && statuses.some(passes))) {
      // A PROVIDER THAT GIVES NO NUMBERS JUST NOW STILL SHOWS WHAT IT HAD, dated by when those were read. A row that
      // never had any is dated by nothing.
      const last = Number.isFinite(Date.parse(root.last_fetched_at)) ? record(root.last_reads) : null;
      const quota = last === null ? null : await parsed(last);
      // A window that began again since then has other numbers now.
      const windows = quota?.ok ? quota.windows.filter(({ resetsAt }) => !(Date.parse(resetsAt ?? "") <= now)) : [];
      out.reason = "unanswered";
      out.quota = quota !== null && windows.length > 0 ? { ...quota, windows } : null;
      out.fetchedAt = out.quota !== null ? root.last_fetched_at : null;
    } else if (out.quota?.ok === false) {
      out.quota.error = "The provider gives no usage for this account.";
    }
  } catch (error) {
    out.reason = "unreadable";
  }
  return out;
}

/** A failed read that a later one gets past: too many questions (429), or a provider that is down or silent. */
export const passes = (status) => status === 429 || status === 408 || status >= 500;

/**
 * Keeps the numbers each account last had, for as long as the process runs, and gives them to an answer whose reads
 * failed and brought none along. A relay that says `keeps_last` does that itself, and knows whose sign-in they were.
 * An account that left the answer, or whose sign-in or key ended, is forgotten.
 *
 * @returns {(answer: any) => any}
 */
export function lastKept() {
  /** @type {Map<string, { last_reads: any, last_fetched_at: any }>} */
  let kept = new Map();
  return (answer) => {
    if (record(answer)?.keeps_last === true) return answer;
    const next = new Map();
    const one = (entry, list) => {
      const reads = numbersOf(record(entry?.reads) ?? {});
      const whole = reads.some(({ body }) => body !== undefined) && !reads.some(({ status }) => passes(status));
      // The answer's own entry is named by its provider, which is also the name of that provider's first account.
      const key = JSON.stringify([list, entry?.provider, entry?.kind, entry?.account]);
      const last = whole ? { last_reads: entry.reads, last_fetched_at: entry.fetched_at } : kept.get(key);
      if (last && (!entry.reason || entry.reason === "unanswered")) next.set(key, last);
      return { ...next.get(key), ...entry };
    };
    const out = Array.isArray(answer?.accounts) ? { ...one(answer, false), accounts: answer.accounts.map((entry) => one(entry, true)) } : one(answer, false);
    kept = next;
    return out;
  };
}

/**
 * Every account the relay holds, each read as quotaFromRelay reads the one in use. A relay from before the list
 * answers that one alone; no account at all is an empty list.
 *
 * @param {unknown} answer
 * @param {{ now?: number }} [options]
 * @returns {Promise<Array<RelayUsage & { id: string, number: number, nickname: string }>>}
 */
export async function accountsFromRelay(answer, options = {}) {
  const root = record(answer) ?? {};
  if (!Array.isArray(root.accounts)) {
    const only = await quotaFromRelay(answer, options);
    return only.provider === "" ? [] : [{ ...only, id: only.provider, number: 1, nickname: "" }];
  }
  const entries = root.accounts.map(record).filter((entry) => entry !== null);
  return Promise.all(
    entries.map(async (entry) => ({
      ...(await quotaFromRelay({ ...entry, version: root.version, provider: entry.slot }, options)),
      id: String(entry.provider ?? "").slice(0, 120),
      number: Number.isInteger(entry.number) ? entry.number : 1,
      nickname: typeof entry.nickname === "string" ? entry.nickname.slice(0, 80) : "",
    })),
  );
}

/**
 * The accounts as the pi CLI lists them: Mistral keys of one organisation are one, because its budgets are the
 * organisation's. The first carries the row and `shares` has every account in it, itself included.
 *
 * @template {{ id: string, provider: string, reason: string, quota: import("../model.js").QuotaResult | null }} A
 * @param {A[]} accounts
 * @param {(account: A) => string} nameOf  What the row's note calls an account.
 * @returns {(A & { shares: A[] })[]}
 */
export function withShared(accounts, nameOf) {
  const by = new Map(accounts.map((account) => [account.id, account]));
  const rows = new Map(accounts.map((account) => [account.id, { ...account, shares: [account] }]));
  // Fresh numbers and a silent provider's old ones are not one answer.
  for (const reason of new Set(accounts.map((account) => account.reason))) {
    const keys = accounts.filter((account) => account.provider === "mistral" && account.reason === reason && account.quota);
    const quotas = keys.map(({ id, quota }) => ({ .../** @type {import("../model.js").QuotaResult} */ (quota), slot: id }));
    for (const quota of mergeSharedBudgets(quotas, (id) => nameOf(by.get(id)))) {
      const [first, ...others] = quota.sharedSlots ?? [quota.slot];
      rows.set(first, { ...by.get(first), quota, shares: [first, ...others].map((id) => by.get(id)) });
      for (const id of others) rows.delete(id);
    }
  }
  return [...rows.values()];
}

/** @param {{ nickname: string, number: number }} account */
export const nameOf = ({ nickname, number }) => nickname || String(number);

/**
 * The rows a page draws, each with its title: "Mistral", and "Mistral · work" where the provider has several accounts.
 *
 * @param {unknown} answer
 * @param {Parameters<typeof accountsFromRelay>[1]} [options]
 */
export async function rowsFromRelay(answer, options) {
  const read = await accountsFromRelay(answer, options);
  return withShared(read, nameOf).map((row) => {
    const several = read.filter(({ provider }) => provider === row.provider).length > 1;
    const which = several ? row.shares.map(nameOf) : [row.nickname].filter((name) => name !== "");
    return { ...row, title: [row.quota?.label || row.label || row.provider, ...which].join(" · ") };
  });
}

/** Tenant-facing words for a reason. */
export const REASON_TEXT = {
  // A STORE THE RELAY COULD NOT READ IS NOT "NO MODEL CHOSEN" (fault 312-A, main 2026-12-24,
  // tenant test). MEASURED: the machine restarted at 10:24:01Z and was unlocked at 10:24:2xZ;
  // the relay started at 10:24:24Z, before OpenBao answered, and at 10:25:47Z its usage answer
  // still said reason "none" over the empty snapshot of that first read — so this card said
  // "No model is chosen yet" over a slice that held the key and, a minute later, chose a model
  // by itself. The relay names that state "store" beside store_ok=false (serveRows' own word),
  // and the card says the wait instead of the gap.
  store: "Your piercloud is still reading its model settings.",
  none: "No model is chosen yet.",
  not_offered: "The chosen provider is not offered here any more.",
  rebind: "The provider's address changed; enter the key or sign in again.",
  expired: "The sign-in expired; sign in again.",
  unsupported: "This provider reports no usage.",
  // That one provider gave no numbers just now, whatever the cause: it was asked too often, it is down, it hung. The
  // next reading asks again. With earlier numbers the row says staleLine instead.
  unanswered: "No numbers right now. They come back by themselves.",
  unreadable: "The relay's usage answer could not be read.",
  unreachable: "The model relay is not answering.",
};

/**
 * How old numbers are, in words: "just now", "6 minutes ago", "2 hours ago" — and "" when
 * there is no time to tell (an older relay, an empty fetched_at).
 *
 * @param {string | null} fetchedAt the age's own date, RFC 3339
 * @param {number} [now]
 * @returns {string}
 */
export function agoText(fetchedAt, now = Date.now()) {
  const at = typeof fetchedAt === "string" ? Date.parse(fetchedAt) : NaN;
  if (!Number.isFinite(at)) return "";
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/**
 * The words beside earlier numbers of a provider that gives no new ones just now; "" for any other row.
 *
 * @param {RelayUsage} usage
 */
export function staleLine(usage) {
  if (usage.reason !== "unanswered" || !usage.quota) return "";
  return `Numbers from ${agoText(usage.fetchedAt)}. Newer ones come by themselves.`;
}

/**
 * One plain-text summary, for the agent's tool.
 *
 * @param {RelayUsage & { title?: string }} usage
 * @returns {string}
 */
export function usageText(usage) {
  const lines = [];
  const who = usage.title || usage.label || usage.provider || "No model";
  const how = usage.kind === "subscription" ? "subscription" : usage.kind === "key" ? "API key" : "";
  lines.push(`${who}${how ? ` (${how}${usage.account ? `, ${usage.account}` : ""})` : ""}`);
  if (usage.reason) {
    const stale = staleLine(usage);
    lines.push(stale || (REASON_TEXT[usage.reason] ?? usage.reason));
    if (!stale) return lines.join("\n");
  }
  const quota = usage.quota;
  if (!quota) return lines.join("\n");
  if (quota.plan) lines.push(`Plan: ${quota.plan}`);
  if (!quota.ok && quota.error) lines.push(quota.error);
  for (const w of quota.windows) {
    const used = w.usedPercent === null ? "?" : `${Math.round(w.usedPercent)}% used`;
    const reset = w.resetsInSec === null ? "" : `, ${humanReset(w.resetsInSec)}`;
    lines.push(`${w.label}: ${used}${reset}${w.note ? ` (${w.note})` : ""}`);
  }
  // Claude's own words for an account it says has none ("No resets right now" on its usage page, 2027-01-02), and for
  // one whose reason is not that: it didn't say, which is not a count of 0.
  const resets = resetsText(quota.resets, {
    locale: "en",
    none: "No usage resets right now",
    unsaid: "Claude didn't say if there are resets",
  });
  if (resets !== "") lines.push(resets);
  if (quota.note) lines.push(quota.note);
  return lines.join("\n");
}
