// The reading half: one answer, made by asking the gate's accounts at their own providers and, on a piercloud that has
// one, the relay for the rest. It holds no facet and imports no framework, so the try runs THIS file (server.ts is the
// facet, and nothing else), and the three sentences a piercloud without the relay reads are decided in switch.ts.
//
// An account that left the model relay is asked about at its provider, through the slice's gate (gate.ts). The others
// come from the relay's zone-facing model socket, which answers numbers, nicknames and no key and no e-mail address.
//
// WITHOUT THE RELAY (/etc/pc/model-relay-off, switch.ts) there is no socket to read and none is coming: every account is
// the gate's, every number is asked through it, and the page says the gate's own sentences — never a relay's, which on
// this piercloud would stand there for ever.
import { existsSync } from "node:fs";
import { answerOf } from "./answer.ts";
import type { UsageAnswer } from "./contract.ts";
import { gateAccounts } from "./gate.ts";
import { readLocal } from "./local.ts";
import { gateUsage } from "./lib/src/pc/gate-usage.js";
import { readRelay } from "./lib/src/pc/relay-read.js";
import { lastKept, REASON_TEXT } from "./lib/src/pc/relay-usage.js";
import { GATE_UNREADABLE, gateProblem, relayOff } from "./switch.ts";

const SOCKET = process.env.PC_USAGE_RELAY_SOCKET || "/opt/pc-piroam-relay/model.sock";
const USAGE_PATH = "/.pc-model-relay/usage";

const withGate = gateUsage();
const withLast = lastKept();

/** Whether this is a plain Pi Roam (nothing of piercloud around it): no gate layout, no relay socket, no seam. */
function plain(): boolean {
	if (process.env.PC_USAGE_PI_DIR || process.env.PC_USAGE_RELAY_SOCKET || relayOff()) return false;
	try {
		// A piercloud always has /etc/pi (or /etc/pc) even when one of its gate files is missing: a missing file is
		// the gate's silence (switch.ts), never a reason to read the person's own credentials.
		return !existsSync("/etc/pi") && !existsSync("/etc/pc") && !existsSync(SOCKET);
	} catch {
		return true;
	}
}

export async function read({ fresh }: { readonly fresh: boolean }): Promise<UsageAnswer> {
	if (plain()) return await readLocal({ fresh });
	// THE SWITCH IS READ FIRST, and nothing below it runs while the file is there: no relay is asked, so no relay's silence
	// can be printed. The three states this page can be in are the gate's, and each has its own sentence.
	if (relayOff()) {
		const { accounts, read: listRead, named } = await gateAccounts();
		if (accounts.length === 0) return { accounts: [], problem: gateProblem(listRead, named) };
		// Every number here came from the account's own provider through the gate, so a provider answer the page could not
		// read is worded as that, never as a relay's (GATE_UNREADABLE).
		return await answerOf(await withGate(undefined, accounts, fresh), GATE_UNREADABLE);
	}
	let error: unknown;
	const relay = readRelay(SOCKET, fresh ? `${USAGE_PATH}?refresh=1` : USAGE_PATH)
		.then(withLast)
		.catch((failed: unknown) => {
			error = failed ?? new Error("the relay's usage read failed");
		});
	const { accounts, relayed } = await gateAccounts();
	const answer = accounts.length === 0 ? await relay : await withGate(relay, accounts, fresh);
	if (error === undefined) return await answerOf(answer);
	const ours = accounts.length === 0 ? [] : (await answerOf(answer)).accounts;
	// A slice whose relay is gone, with no account left on it, lacks nothing.
	if (ours.length > 0 && !relayed && !existsSync(SOCKET)) return { accounts: ours, problem: "" };
	// Only a relay that did not answer is called silent: an answer that could not be read is another sentence.
	const silent = (error as { noAnswer?: boolean } | null)?.noAnswer !== false;
	return { accounts: ours, problem: silent ? REASON_TEXT.unreachable : REASON_TEXT.unreadable };
}
