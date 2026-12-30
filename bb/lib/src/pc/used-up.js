/**
 * Which accounts are used up, and until when, for whoever picks an account for a chat (pi-fallback-provider reads it: a
 * chat then asks a used-up account once, not five times, and never moves to one).
 *
 * It says what a usage read that was made anyway found: nothing is asked for it. `<agent dir>/used-up/<account>.json`
 * holds `{ "account": "<name in auth.json>", "until": <epoch ms>, "at": <epoch ms of the read> }`. A read writes or
 * removes the files of its own accounts, so one that works again before its time is gone at the next read; an account the
 * read got no numbers for keeps what is known. ONE FILE PER ACCOUNT, as in fallback-rests: the CLI and a panel may write
 * at the same moment, and with one shared file the last would undo what the other found.
 */

import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { budgetOf } from "../providers/mistral.js";

export const USED_UP_DIR = "used-up";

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
 * Writes what one read found. It never throws: the files only save a chat some tries.
 *
 * @param {string} agentDir
 * @param {{ id: string, quota: import("../model.js").QuotaResult | null }[]} accounts Those of this read, with new numbers.
 * @param {number} [now]
 */
export function noteUsedUp(agentDir, accounts, now = Date.now()) {
  for (const { id, quota } of accounts) {
    let temp = "";
    // Everything is inside: what goes wrong here must never take away the numbers the person asked for.
    try {
      if (!quota?.ok) continue;
      const dir = join(agentDir, USED_UP_DIR);
      const path = join(dir, `${encodeURIComponent(id)}.json`);
      const until = usedUpUntil(id, quota, now);
      if (until === null) {
        rmSync(path, { force: true });
        continue;
      }
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      temp = `${path}.${process.pid}.tmp`;
      writeFileSync(temp, `${JSON.stringify({ account: id, until, at: now })}\n`, { mode: 0o600 });
      renameSync(temp, path);
    } catch {
      try {
        if (temp !== "") rmSync(temp, { force: true });
      } catch {
        // A folder that can't be written: the chat tries as it did before.
      }
    }
  }
}
