/**
 * Which accounts are used up, and until when, in one small file for whoever picks an account for a chat
 * (pi-fallback-provider reads it: a chat then asks a used-up account once, not five times, and never moves to one).
 *
 * It says what a usage read that was made anyway found: nothing is asked for it. `<agent dir>/used-up.json` holds
 * `{ "<account id>": { "until": <epoch ms>, "at": <epoch ms of the read> } }`, by the account's name in auth.json. A read
 * writes what it found about its accounts anew, so one that works again before its time leaves the file at the next read;
 * an account the read got no numbers for keeps what is known.
 */

import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { budgetOf } from "../providers/mistral.js";

export const USED_UP_FILE = "used-up.json";

/** The families whose windows count for every model of an account. Antigravity's and Copilot's are for some models only. */
const WHOLE = new Set(["claude", "codex", "opencode-go", "mistral", "devin"]);

/**
 * When an account that is used up can be used again: the latest end of its used-up windows. Null when it isn't used up, or
 * nothing says until when.
 *
 * @param {string} id The auth.json name, such as `mistral-2-api`.
 * @param {Pick<import("../model.js").QuotaResult, "family" | "windows">} quota
 * @param {number} now
 * @returns {number | null}
 */
export function usedUpUntil(id, { family, windows }, now) {
  // Credits bought beside a plan go on when it is used up.
  if (!WHOLE.has(family) || windows.some((w) => w.id === "credits")) return null;
  const counted = family === "mistral" ? windows.filter((w) => w.id === budgetOf(id)) : windows;
  const ends = counted
    .filter((w) => (w.usedPercent ?? 0) >= 100 || w.remainingPercent === 0)
    .map((w) => Date.parse(w.resetsAt ?? ""))
    .filter((end) => end > now);
  return ends.length === 0 ? null : Math.max(...ends);
}

/**
 * Writes what one read found. It never throws: the file only saves a chat some tries.
 *
 * @param {string} agentDir
 * @param {{ id: string, quota: import("../model.js").QuotaResult | null }[]} accounts Those of this read, with new numbers.
 * @param {number} [now]
 */
export function noteUsedUp(agentDir, accounts, now = Date.now()) {
  const path = join(agentDir, USED_UP_FILE);
  /** @type {Record<string, { until: number, at: number }>} */
  let kept = {};
  let before = "";
  try {
    before = readFileSync(path, "utf-8");
    const parsed = JSON.parse(before);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) kept = parsed;
  } catch {
    // None yet, or one that can't be read: this read's own words replace it.
  }
  const next = Object.fromEntries(Object.entries(kept).filter(([, one]) => Number(one?.until) > now));
  for (const { id, quota } of accounts) {
    if (!quota?.ok) continue;
    const until = usedUpUntil(id, quota, now);
    if (until === null) delete next[id];
    else next[id] = { until, at: now };
  }
  const text = `${JSON.stringify(next, null, 2)}\n`;
  if (text === before || (before === "" && Object.keys(next).length === 0)) return;
  const temp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, text, { mode: 0o600 });
    renameSync(temp, path);
  } catch {
    rmSync(temp, { force: true });
  }
}
