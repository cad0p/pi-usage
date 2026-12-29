// reading.ts for a Pi Roam that isn't on a piercloud: the accounts signed in on this machine, asked by the pi CLI's engine
// in a short process of its own (ask.mjs).
import { execFile } from "node:child_process";
import { pluginFile } from "@earendil-works/chord/plugins";
import { answerOfRows } from "./answer.ts";
import type { UsageAnswer } from "./contract.ts";

const NONE = "No account is signed in on this machine yet. Sign in with the pi CLI or Claude Code, and it shows here.";
const ASK = pluginFile("ask.mjs");

type Asked = { readonly last: Record<string, unknown>; readonly rows: Parameters<typeof answerOfRows>[0] };

/** What the last read left, for the next one: the pace of each provider and the last numbers of each account. */
let last: Asked["last"] = {};
let running: Promise<Asked> | undefined;
/** When a read failed: it leaves no pace behind, so the next one waits as long as a Refresh does. */
let failedAt = 0;
const AGAIN_MS = 15_000;
const FAILED = "The usage could not be read.";

function ask(fresh: boolean): Promise<Asked> {
	return new Promise((resolve, reject) => {
		const child = execFile(process.execPath, [ASK], { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (failed, out) => {
			try {
				if (failed === null) return resolve(JSON.parse(out) as Asked);
			} catch {}
			// Without the cause: its text can quote what the engine had read.
			failedAt = Date.now();
			reject(new Error(FAILED));
		});
		// A process that ended early closes the pipe; the callback above says so.
		child.stdin?.on("error", () => {});
		child.stdin?.end(JSON.stringify({ last, fresh }));
	});
}

export async function read({ fresh }: { readonly fresh: boolean }): Promise<UsageAnswer> {
	if (running === undefined && Date.now() - failedAt < AGAIN_MS) throw new Error(FAILED);
	// One read at a time: whoever asks meanwhile gets the same numbers.
	running ??= ask(fresh).finally(() => {
		running = undefined;
	});
	const asked = await running;
	last = asked.last;
	return asked.rows.length === 0 ? { accounts: [], problem: NONE } : answerOfRows(asked.rows);
}
