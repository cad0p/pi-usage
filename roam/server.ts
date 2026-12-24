// The server half: every account's usage, made into finished words (answer.ts).
//
// An account that left the model relay is asked about at its provider, through the slice's gate (gate.ts). The others
// come from the relay's zone-facing model socket, which answers numbers, nicknames and no key and no e-mail address.
import { existsSync } from "node:fs";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { answerOf } from "./answer.ts";
import { Usage, type UsageAnswer } from "./contract.ts";
import { gateAccounts } from "./gate.ts";
import { gateUsage } from "./lib/src/pc/gate-usage.js";
import { readRelay } from "./lib/src/pc/relay-read.js";
import { REASON_TEXT } from "./lib/src/pc/relay-usage.js";

const SOCKET = process.env.PC_USAGE_RELAY_SOCKET || "/opt/pc-piroam-relay/model.sock";
const USAGE_PATH = "/.pc-model-relay/usage";

const withGate = gateUsage();

async function read({ fresh }: { readonly fresh: boolean }): Promise<UsageAnswer> {
	let error: unknown;
	const relay = readRelay(SOCKET, fresh ? `${USAGE_PATH}?refresh=1` : USAGE_PATH).catch((failed: unknown) => {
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

export default defineFacet((host) => {
	host.serve(Usage, () => ({ read }), { admit: admitOwner });
});
