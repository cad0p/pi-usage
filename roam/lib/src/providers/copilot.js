/**
 * GitHub Copilot quota from a GitHub OAuth token.
 *
 * Endpoint: GET https://api.github.com/copilot_internal/user
 * Required: `Authorization: token <github oauth token>` (the GitHub token the
 * Copilot sign-in holds, not the short-lived Copilot API token) and the
 * editor identity headers Copilot's own clients send.
 *
 * Windows: `quota_snapshots.premium_interactions`, `.chat` and `.completions`,
 * each `{ entitlement, remaining, percent_remaining, unlimited, overage_count }`,
 * all resetting on `quota_reset_date` (a calendar date, monthly). An unlimited
 * snapshot is no window: it can never run out, and a bar at 0% would say it can.
 *
 * In a piercloud slice the request is made by pc-model-relay, which holds the
 * token; this module then only parses the relay's answer (src/pc).
 */

import { buildWindow, clampPercent, degradedResult, finiteNumber, stringValue } from "../model.js";
import { requestJson } from "../http.js";

export const USAGE_URL = "https://api.github.com/copilot_internal/user";

const SNAPSHOTS = [
  { field: "premium_interactions", id: "premium", label: "Premium requests" },
  { field: "chat", id: "chat", label: "Chat" },
  { field: "completions", id: "completions", label: "Completions" },
];

/**
 * @param {unknown} value
 * @returns {Record<string, unknown> | null}
 */
function record(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : null;
}

/**
 * Parse Copilot's user document into windows.
 *
 * @param {unknown} body
 * @param {number} [now]
 * @returns {{ plan: string | null, windows: import("../model.js").QuotaWindow[], unlimited: string[] }}
 */
export function parseCopilotUser(body, now = Date.now()) {
  const root = record(body) ?? {};
  const snapshots = record(root.quota_snapshots) ?? {};
  const resetsAt = stringValue(root.quota_reset_date_utc) ?? stringValue(root.quota_reset_date);
  /** @type {import("../model.js").QuotaWindow[]} */
  const windows = [];
  /** @type {string[]} */
  const unlimited = [];
  for (const spec of SNAPSHOTS) {
    const snap = record(snapshots[spec.field]);
    if (!snap) continue;
    if (snap.unlimited === true) {
      unlimited.push(spec.label);
      continue;
    }
    const remaining = clampPercent(snap.percent_remaining);
    const entitlement = finiteNumber(snap.entitlement);
    const left = finiteNumber(snap.remaining ?? snap.quota_remaining);
    if (remaining === null && (entitlement === null || left === null || entitlement <= 0)) continue;
    const overage = finiteNumber(snap.overage_count);
    const notes = [];
    if (entitlement !== null && left !== null) notes.push(`${Math.max(0, Math.round(entitlement) - Math.max(0, Math.round(left)))} of ${Math.round(entitlement)} used`);
    if (overage !== null && overage > 0) notes.push(`${Math.round(overage)} over`);
    windows.push(
      buildWindow({
        id: spec.id,
        label: spec.label,
        remainingPercent: remaining ?? (entitlement && left !== null ? (left / entitlement) * 100 : null),
        resetsAt,
        windowSeconds: 2_592_000,
        note: notes.length > 0 ? notes.join(" · ") : null,
        now,
      }),
    );
  }
  const plan = stringValue(root.copilot_plan) ?? stringValue(root.access_type_sku);
  return { plan: plan ? plan.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").slice(0, 40) : null, windows, unlimited };
}

/**
 * @param {{ access?: string | null, label?: string, account?: string, source?: string, sourceKind?: "pi" | "claude-code" }} credential
 * @param {{ now?: number, fetchFn?: typeof fetch, timeoutMs?: number, expiresInMin?: number | null }} [options]
 * @returns {Promise<import("../model.js").QuotaResult>}
 */
export async function fetchQuota(credential, options = {}) {
  const now = options.now ?? Date.now();
  const base = {
    family: "copilot",
    label: credential.label ?? "GitHub Copilot",
    account: credential.account ?? "unknown",
    source: credential.source ?? "",
    sourceKind: credential.sourceKind ?? "pi",
    expiresInMin: options.expiresInMin ?? null,
  };
  if (!credential.access) {
    return degradedResult({ ...base, error: "no GitHub token for Copilot", now });
  }
  const response = await requestJson(USAGE_URL, {
    headers: {
      Authorization: `token ${credential.access}`,
      Accept: "application/json",
      "Editor-Version": "vscode/1.107.0",
      "Editor-Plugin-Version": "copilot-chat/0.35.0",
    },
    fetchFn: options.fetchFn,
    timeoutMs: options.timeoutMs,
  });
  if (!response.ok) {
    const error = response.authError
      ? "GitHub sign-in expired or rejected; sign in to GitHub Copilot again"
      : `Copilot usage request failed: ${response.error}`;
    return degradedResult({ ...base, error, now });
  }
  const parsed = parseCopilotUser(response.body, now);
  if (parsed.windows.length === 0 && parsed.unlimited.length === 0) {
    return degradedResult({
      ...base,
      plan: parsed.plan,
      error: "Copilot usage response had no quota snapshots (API shape may have changed)",
      now,
    });
  }
  return {
    ...base,
    plan: parsed.plan,
    windows: parsed.windows,
    ...(parsed.unlimited.length > 0 ? { note: `${parsed.unlimited.join(" and ")} unlimited` } : {}),
    error: null,
    ok: true,
    updatedAt: new Date(now).toISOString(),
  };
}
