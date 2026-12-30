/**
 * Mistral quota.
 *
 * Pi's built-in `mistral` provider stores an API key (a Vibe key or a
 * la Plateforme key; Mistral accepts either on the same API). The plan's usage
 * is served by Mistral's public billing API, the same two reads the Vibe CLI
 * makes for its footer gauge (`vibe/app_server/_billing.py`):
 *
 *   GET /v1/billing/subscription -> plan_name, payg_enabled, vibe_payg_enabled
 *   GET /v1/billing/budget       -> vibe_budget, api_budget: usage_percentage,
 *                                   initial_budget, currency, reset_at, payg_enabled
 *
 * Both are read-only GETs that cost no tokens. `/budget` needs the
 * `see_org_inference_usage` permission, so a member without it still gets the
 * plan, with a note instead of windows. The key is sent only as a Bearer header
 * to api.mistral.ai and never appears in a result.
 */

import { buildWindow, clampPercent, degradedResult, stringValue } from "../model.js";
import { requestJson } from "../http.js";

const API_BASE = "https://api.mistral.ai/v1";
const SUBSCRIPTION_URL = `${API_BASE}/billing/subscription`;
const BUDGET_URL = `${API_BASE}/billing/budget`;

/**
 * Which budget a stored account spends. Both are on every key's answer, but a call is charged to one: Vibe, unless the
 * entry's name ends in `-api` (pi-config's request-marks.json, which the slice's relay applies too). So a used up Vibe
 * budget says nothing about an `-api` account.
 *
 * @param {string} entryId The auth.json name, such as `mistral-2-api`.
 * @returns {"vibe" | "api"}
 */
export function budgetOf(entryId) {
  return entryId.endsWith("-api") ? "api" : "vibe";
}

/** A monthly budget, in the order every surface lists them. */
const BUDGETS = [
  { field: "vibe_budget", id: "vibe", label: "Vibe monthly" },
  { field: "api_budget", id: "api", label: "API monthly" },
];

const MONTH_SECONDS = 2_592_000;
const PAYG = "pay-as-you-go";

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
 * The account label shown by every surface: the base auth.json entry is the
 * family's first account, `#1`; a sibling slot is `#<slot>` (`#1-api`).
 *
 * @param {{ slot?: string | null }} credential
 * @returns {string}
 */
function accountLabel(credential) {
  return credential.slot ? `#${credential.slot}` : "#1";
}

/**
 * "127.50 EUR", or null when the budget carries no usable amount.
 *
 * @param {unknown} amount
 * @param {unknown} currency
 * @returns {string | null}
 */
function money(amount, currency) {
  const value = typeof amount === "number" ? amount : typeof amount === "string" && amount.trim() !== "" ? Number(amount) : NaN;
  // A budget is a few hundred euros; anything absurd is not printed as 1e+308.
  if (!Number.isFinite(value) || value < 0 || value >= 1e9) return null;
  const code = stringValue(currency);
  const safeCode = code && /^[A-Za-z]{3}$/.test(code) ? ` ${code.toUpperCase()}` : "";
  return `${value.toFixed(2)}${safeCode}`;
}

/**
 * Map a `/billing/budget` body onto canonical windows.
 *
 * Mistral also repeats one budget at the top level of the body (today the API
 * one); it is read only when neither named budget is present, so an older or
 * smaller answer still shows something and a full answer never shows a budget
 * twice.
 *
 * A budget that does not say whether pay-as-you-go is on falls back to the
 * subscription's flag for it (`vibe_payg_enabled` for Vibe, `payg_enabled`
 * for the API).
 *
 * @param {unknown} body
 * @param {number} now
 * @param {{ vibe?: boolean | null, api?: boolean | null }} [payg] From `/billing/subscription`.
 * @returns {import("../model.js").QuotaWindow[]}
 */
export function parseBudgetWindows(body, now = Date.now(), payg = {}) {
  const root = record(body);
  if (!root) return [];

  /** @type {Array<{ id: string, label: string, entry: Record<string, unknown> }>} */
  const named = [];
  for (const spec of BUDGETS) {
    const entry = record(root[spec.field]);
    if (entry) named.push({ id: spec.id, label: spec.label, entry });
  }
  const windows = toWindows(named, now, payg);
  // The top-level copy stands in only when no named budget produced a window,
  // so a full answer never shows a budget twice and an unreadable named one
  // does not hide a readable top-level one.
  if (windows.length === 0 && root.usage_percentage !== undefined) {
    return toWindows([{ id: "budget", label: "Monthly budget", entry: root }], now, payg);
  }
  return windows;
}

/**
 * @param {Array<{ id: string, label: string, entry: Record<string, unknown> }>} budgets
 * @param {number} now
 * @param {{ vibe?: boolean | null, api?: boolean | null }} payg
 * @returns {import("../model.js").QuotaWindow[]}
 */
function toWindows(budgets, now, payg) {
  /** @type {import("../model.js").QuotaWindow[]} */
  const windows = [];
  for (const { id, label, entry } of budgets) {
    // No readable percentage, no window: "n/a" must not become an empty bar.
    if (clampPercent(entry.usage_percentage) === null) continue;
    const notes = [];
    const amount = money(entry.initial_budget, entry.currency);
    if (amount) notes.push(`of ${amount}`);
    const paygOn = typeof entry.payg_enabled === "boolean" ? entry.payg_enabled : (id === "vibe" ? payg.vibe : payg.api) === true;
    if (paygOn) notes.push(PAYG);
    windows.push({
      ...buildWindow({
        id,
        label,
        usedPercent: entry.usage_percentage,
        resetsAt: entry.reset_at ?? null,
        windowSeconds: MONTH_SECONDS,
        note: notes.length > 0 ? notes.join(" · ") : null,
        now,
      }),
      // A budget, not a plan's allowance: what isn't spent isn't lost (roam/answer.ts, lapses).
      money: true,
    });
  }
  return windows;
}

/**
 * The pay-as-you-go flags of a `/billing/subscription` body.
 *
 * @param {unknown} body
 * @returns {{ vibe: boolean | null, api: boolean | null }}
 */
export function parsePayg(body) {
  const root = record(body);
  const flag = (value) => (typeof value === "boolean" ? value : null);
  return { vibe: flag(root?.vibe_payg_enabled), api: flag(root?.payg_enabled) };
}

/**
 * The plan's name from a `/billing/subscription` body, or null.
 *
 * @param {unknown} body
 * @returns {string | null}
 */
export function parsePlanName(body) {
  const name = stringValue(record(body)?.plan_name);
  if (!name) return null;
  // A display string only: keep it short and free of control characters.
  const clean = name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim().slice(0, 40);
  return clean === "" ? null : clean;
}

/**
 * @param {import("../http.js").HttpResult} response
 * @param {string} what
 * @returns {string}
 */
function failureMessage(response, what) {
  if (response.status === 401) return "Mistral key rejected (401); run /login mistral in Pi";
  if (response.status === 403) return `Mistral ${what} not readable with this key (403)`;
  if (response.status === 404) return `Mistral billing API not served (404 on ${what})`;
  return `Mistral ${what} request failed: ${response.error ?? `HTTP ${response.status}`}`;
}

/**
 * The label of one slot as every surface prints it.
 *
 * @param {string | null | undefined} slot
 * @returns {string}
 */
function slotText(slot) {
  return typeof slot === "string" && slot !== "" ? `#${slot}` : "#1";
}

/**
 * Collapse keys of one organisation into one account.
 *
 * Mistral's budgets belong to the organisation, not to the key, so two keys of
 * one organisation (a Vibe key and an API key, say) answer the same plan and the
 * same budgets, and two rows would show one budget twice. Mistral exposes no
 * organisation id to a key (`/v1/me` and its kin answer 404), so the answers
 * themselves are the identity: results merge only when plan, window ids, used
 * percentages, resets and notes are all identical **and** at least one used
 * percentage lies strictly between 0 and 100. Mistral reports usage as a long
 * fraction (81.053541208), which two organisations do not share by chance; a
 * fresh (0) or spent (100) budget does not identify an organisation, so such
 * keys stay apart rather than risk a false merge.
 *
 * The first key of a group (in auth.json order) carries the merged row:
 * `sharedSlots` lists every slot, and the note says which keys share it.
 * Failed results and results without windows are never merged.
 *
 * @param {import("../model.js").QuotaResult[]} results  In credential order, `slot` set.
 * @param {(slot: string | null) => string} [nameOf]  What the note calls a slot.
 * @returns {import("../model.js").QuotaResult[]}
 */
export function mergeSharedBudgets(results, nameOf = slotText) {
  /** @type {Map<string, import("../model.js").QuotaResult & { sharedSlots?: Array<string | null> }>} */
  const groups = new Map();
  /** @type {import("../model.js").QuotaResult[]} */
  const merged = [];
  for (const result of results) {
    const windows = Array.isArray(result.windows) ? result.windows : [];
    const identifying = windows.some((window) => typeof window.usedPercent === "number" && window.usedPercent > 0 && window.usedPercent < 100);
    if (!result.ok || windows.length === 0 || !identifying) {
      merged.push(result);
      continue;
    }
    const key = JSON.stringify([
      result.plan ?? null,
      windows.map((window) => [window.id, window.usedPercent, window.resetsAt, window.note ?? null]),
    ]);
    const first = groups.get(key);
    if (!first) {
      groups.set(key, result);
      merged.push(result);
      continue;
    }
    first.sharedSlots = [...(first.sharedSlots ?? [first.slot ?? null]), result.slot ?? null];
  }
  for (const result of groups.values()) {
    const slots = /** @type {{ sharedSlots?: Array<string | null> }} */ (result).sharedSlots;
    if (!slots) continue;
    const labels = slots.map(nameOf);
    const sharing = `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]} share one organisation budget`;
    result.note = result.note ? `${result.note} · ${sharing}` : sharing;
  }
  return merged;
}

/**
 * @param {import("../auth/pi-auth.js").PiCredential} credential
 * @param {{
 *   now?: number,
 *   fetchFn?: typeof fetch,
 *   timeoutMs?: number,
 *   expiresInMin?: number | null,
 * }} [options]
 * @returns {Promise<import("../model.js").QuotaResult>}
 */
export async function fetchQuota(credential, options = {}) {
  const now = options.now ?? Date.now();
  const base = {
    family: "mistral",
    label: "Mistral (Pi)",
    account: accountLabel(credential),
    source: credential.source,
    sourceKind: credential.sourceKind ?? "pi",
    expiresInMin: options.expiresInMin ?? null,
  };

  if (!credential.key) {
    return degradedResult({ ...base, error: "no key stored for mistral in the Pi store; run /login mistral in Pi", now });
  }

  const request = (url) =>
    requestJson(url, {
      headers: { Authorization: `Bearer ${credential.key}`, Accept: "application/json" },
      fetchFn: options.fetchFn,
      timeoutMs: options.timeoutMs,
    });
  const [subscription, budget] = await Promise.all([request(SUBSCRIPTION_URL), request(BUDGET_URL)]);

  const plan = subscription.ok ? parsePlanName(subscription.body) : null;
  const payg = subscription.ok ? parsePayg(subscription.body) : { vibe: null, api: null };

  // A rejected key is a statement about the credential: report it once, as an
  // auth failure, whichever read noticed it.
  if (subscription.status === 401 || budget.status === 401) {
    return degradedResult({ ...base, plan, error: failureMessage({ status: 401 }, "billing"), now });
  }

  if (budget.ok) {
    const windows = parseBudgetWindows(budget.body, now, payg);
    if (windows.length === 0) {
      return degradedResult({ ...base, plan, error: "Mistral budget endpoint returned no budgets", now });
    }
    return {
      ...base,
      plan,
      windows,
      error: null,
      ok: true,
      updatedAt: new Date(now).toISOString(),
    };
  }

  // Without the usage permission the plan is still worth showing: the account
  // works, it just cannot see the organisation's budget.
  if (budget.status === 403 && subscription.ok) {
    return {
      ...base,
      plan,
      windows: [],
      note: `budget needs the see_org_inference_usage permission${payg.vibe === true || payg.api === true ? ` · ${PAYG} on` : ""}`,
      error: null,
      ok: true,
      updatedAt: new Date(now).toISOString(),
    };
  }

  return degradedResult({ ...base, plan, error: failureMessage(budget, "budget"), now });
}
