// The plain Pi Roam reading: the CLI's own quota collector, on the credentials this machine already
// has (Pi's auth.json, Claude Code's credentials, ...), with the same cache times as the slice's gate.
import { collectQuota } from "./lib/src/engine.js";
import { plainRows } from "./lib/src/plain-usage.js";
import { answerOfRows } from "./answer.ts";

const KEPT_MS = 60_000;
const KEPT_CLAUDE_MS = 5 * 60_000;
const FORCED_MS = 15_000;

let last = null;
let lastAt = 0;

/**
 * The usage of the accounts connected on this machine, as the page draws it.
 *
 * @param {{ fresh: boolean }} request
 */
export async function readLocal({ fresh }) {
  const now = Date.now();
  const age = last === null ? Infinity : now - lastAt;
  const kept = last !== null && age < (fresh ? FORCED_MS : KEPT_MS);
  if (kept) return last.answer;
  let report;
  try {
    report = await collectQuota({ localStats: false, timeoutMs: 10_000, force: fresh });
  } catch (error) {
    report = { providers: [] };
  }
  lastAt = Date.now();
  const rows = plainRows(report);
  const answer = rows.length === 0
    ? { accounts: [], problem: "No account is connected yet. Sign in with Pi, or with Claude Code, and it shows here." }
    : await answerOfRows(rows);
  last = { at: lastAt, answer, claude: rows.some((row) => row.provider === "claude") };
  return answer;
}

