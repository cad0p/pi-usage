/**
 * pi-usage inside a piercloud slice: quota from pc-model-relay's usage read.
 *
 * In a slice nothing outside pc-model-relay ever holds a model credential: the
 * API key or the subscription sign-in (Claude, ChatGPT, GitHub Copilot) lives
 * in the slice's OpenBao, and the relay is its only reader. So the relay makes
 * the provider's usage request itself, with a code-constant URL per row, and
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
 *     reason: "" | "none" | "not_offered" | "rebind" | "expired" | "unsupported",
 *     fetched_at: RFC 3339,
 *     reads: { usage | subscription | budget: { status: 200, body: {...} } },
 *     relay: { requests: { "pc-agentd": 12 }, last_upstream_status: 200 }
 *   }
 *
 * This file is copied verbatim into bb/lib and durable/lib by
 * scripts/vendor-pc.mjs, so both halves of the slice extension run it.
 */

import { fetchQuota as claudeQuota } from "../providers/claude.js";
import { fetchQuota as codexQuota } from "../providers/codex.js";
import { fetchQuota as copilotQuota } from "../providers/copilot.js";
import { fetchQuota as mistralQuota } from "../providers/mistral.js";
import { humanReset } from "../model.js";

/** The relay answer version this module reads. */
export const RELAY_USAGE_VERSION = 1;

/**
 * Relay row id -> the pi-usage provider that parses it. A row not named here
 * has no usage read: the panel shows the relay's own figures for it.
 */
const ROWS = {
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

/**
 * Which of the relay's reads a provider URL asks for.
 *
 * @param {string} url
 * @returns {string}
 */
export function readNameOf(url) {
  if (/\/billing\/subscription(?:$|\?)/.test(url)) return "subscription";
  if (/\/billing\/budget(?:$|\?)/.test(url)) return "budget";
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
 * @property {string | null} fetchedAt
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
  if (!row || out.reason !== "") return out;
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
  try {
    const quota = await row.fetchQuota(/** @type {any} */ (credential), { now, fetchFn: replayFetch(reads), timeoutMs: 5000 });
    out.quota = { ...quota, label: row.label, account: account || (quota.account === "unknown" ? "" : quota.account) };
    // The laptop parsers word a refusal for pi's own /login; in a slice the
    // sign-in or the key is the Model setting's, so say that instead.
    const refused = Object.values(reads).some((read) => record(read)?.status === 401);
    if (!quota.ok && refused) {
      out.quota.error = kind === "subscription"
        ? "The provider refused the sign-in; sign in again in Settings, Model."
        : "The provider refused the key; enter it again in Settings, Model.";
    }
  } catch (error) {
    out.reason = "unreadable";
  }
  return out;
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

/** Tenant-facing words for a reason. */
export const REASON_TEXT = {
  none: "No model is chosen yet.",
  not_offered: "The chosen provider is not offered here any more.",
  rebind: "The provider's address changed; enter the key or sign in again.",
  expired: "The sign-in expired; sign in again.",
  unsupported: "This provider reports no usage.",
  unreadable: "The relay's usage answer could not be read.",
  unreachable: "The model relay is not answering.",
};

/**
 * One plain-text summary, for the agent's tool and for logs.
 *
 * @param {RelayUsage} usage
 * @returns {string}
 */
export function usageText(usage) {
  const lines = [];
  const who = usage.label || usage.provider || "No model";
  const how = usage.kind === "subscription" ? "subscription" : usage.kind === "key" ? "API key" : "";
  lines.push(`${who}${how ? ` (${how}${usage.account ? `, ${usage.account}` : ""})` : ""}`);
  lines.push(`Model calls through the relay since it started: ${usage.calls}${usage.lastStatus ? ` (last answer HTTP ${usage.lastStatus})` : ""}`);
  if (usage.reason) {
    lines.push(REASON_TEXT[usage.reason] ?? usage.reason);
    return lines.join("\n");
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
  if (quota.note) lines.push(quota.note);
  return lines.join("\n");
}
