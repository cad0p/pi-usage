// The server half: the model relay's usage read, made into finished words (answer.ts).
//
// It reads the relay's zone-facing model socket, which answers numbers, nicknames and no key and no e-mail address. The
// relay asks the providers itself; nothing here can name a URL, a provider or a header.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { answerOf } from "./answer.ts";
import { Usage, type UsageAnswer } from "./contract.ts";
import { readRelay } from "./lib/src/pc/relay-read.js";
import { REASON_TEXT } from "./lib/src/pc/relay-usage.js";

const SOCKET = process.env.PC_USAGE_RELAY_SOCKET || "/opt/pc-piroam-relay/model.sock";
const USAGE_PATH = "/.pc-model-relay/usage";

async function read({ fresh }: { readonly fresh: boolean }): Promise<UsageAnswer> {
	try {
		return await answerOf(await readRelay(SOCKET, fresh ? `${USAGE_PATH}?refresh=1` : USAGE_PATH));
	} catch (error) {
		// Only a relay that did not answer is called silent: an answer that could not be read is another sentence.
		const silent = (error as { noAnswer?: boolean } | null)?.noAnswer !== false;
		return { accounts: [], problem: silent ? REASON_TEXT.unreachable : REASON_TEXT.unreadable };
	}
}

export default defineFacet((host) => {
	host.serve(Usage, () => ({ read }), { admit: admitOwner });
});
