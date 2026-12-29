// reading.ts for a Pi Roam that isn't on a piercloud: the accounts signed in on this machine, asked by the pi CLI's engine.
import { answerOfRows } from "./answer.ts";
import type { UsageAnswer } from "./contract.ts";
import { localUsage } from "./lib/src/plain-usage.js";

const NONE = "No account is signed in on this machine yet. Sign in with the pi CLI or Claude Code, and it shows here.";

const readLocal = localUsage();

export async function read({ fresh }: { readonly fresh: boolean }): Promise<UsageAnswer> {
	const rows = await readLocal(fresh);
	return rows.length === 0 ? { accounts: [], problem: NONE } : answerOfRows(rows);
}
