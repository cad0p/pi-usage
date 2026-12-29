// THE SWITCH: /etc/pc/model-relay-off. While that file is there this piercloud has no model relay at all, so the page
// reads the secret gate's own numbers (gate.ts through lib/src/pc/gate-usage.js) and says the gate's own sentences.
// One file and one seam: the path pc-agentd's config.ts, pc-piroam-config, pc-models-json and pc-accounts' list.ts
// name, and PC_MODEL_RELAY_OFF moves it for a sandbox.
//
// THE ONE RULE THIS FILE ENFORCES: a piercloud without the relay NEVER reads a sentence about a relay. "The model relay
// is not answering." is true on a slice that has one (lib/src/pc/relay-usage.js says it when the socket is silent) and
// a lie that stands for ever on a slice that has none — there is no relay to answer, and none is coming back.
import { existsSync } from "node:fs";
import { NO_ACCOUNT_LINE } from "./answer.ts";

/** A slice's switch file: the model relay is not this piercloud's account keeper any more. */
export const RELAY_OFF = "/etc/pc/model-relay-off";

/** A path seam from the environment, in server.ts's style. */
function seam(name: string): string | undefined {
	const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
	const value = proc?.env?.[name];
	return value === undefined || value === "" ? undefined : value;
}

/** WHERE THE SWITCH IS: the seam, else the slice's path. */
export function relayOffPath(): string {
	return seam("PC_MODEL_RELAY_OFF") ?? RELAY_OFF;
}

/** Whether this piercloud runs without the model relay: the file's presence, and nothing inferred from a failed read. */
export function relayOff(): boolean {
	try {
		return existsSync(relayOffPath());
	} catch {
		return false;
	}
}

/** The three sentences a page reads on a piercloud whose account keeper is the secret gate. */
export const GATE_COPY = {
	/**
	 * WHERE AN ACCOUNT IS ADDED, in the platform's own words, word for word: pc-install's AI key page says it
	 * (model_key_serve.go, modelKeySecretsSentence) and Pi Roam's Accounts says it beside the key form it no longer
	 * has (pc-accounts' words.ts, keysInSecrets). Three screens, one sentence.
	 */
	secrets: "Your piercloud keeps keys in Secrets now: add, replace or remove one there.",
	/**
	 * THE GATE'S OWN LIST COULD NOT BE READ. Never "the relay is not answering": the files this page reads are the
	 * ones pc-models-json writes from the secrets broker, so a missing or unreadable one is the gate's silence, and
	 * a read that failed is not a piercloud with no accounts.
	 */
	silent: "Your piercloud did not answer about your accounts, so there are no numbers here yet.",
	/**
	 * THE LIST NAMES ACCOUNTS AND NONE OF THEM CAN BE ASKED. An account that is off keeps its place in the list (that is
	 * how the screens still name it), so an empty page over it is not a piercloud where nothing was set up, and telling
	 * a person to add one when one is there — only switched off — is the wrong sentence for the wrong state. It is also
	 * what a render that has not caught up yet reads: the account is named, its stand-in is not laid yet.
	 */
	noneUsable: "None of your accounts can be used right now, so there are no numbers here.",
} as const;

/**
 * The line the page prints when the gate's own list holds no account to draw. The three states are three sentences and
 * they are not the same state: a list that could not be read is nobody knows, a list that names accounts and none of them
 * usable is a piercloud whose accounts are all off, and no account at all is a piercloud where nothing is set up yet,
 * which is where a person is told where one is added.
 *
 * @param {boolean} listRead whether the gate's own list (accounts.json and models.json) was there and could be read
 * @param {number} named how many accounts that list names, usable or not
 * @returns {string}
 */
export function gateProblem(listRead: boolean, named = 0): string {
	if (!listRead) return GATE_COPY.silent;
	if (named > 0) return GATE_COPY.noneUsable;
	return `${NO_ACCOUNT_LINE} ${GATE_COPY.secrets}`;
}

/**
 * THE ONE SENTENCE A PROVIDER'S OWN ANSWER GETS HERE. relay-usage.js words the "unreadable" reason as "The relay's
 * usage answer could not be read." — true where a relay answered, and a relay sentence everywhere else. On this
 * piercloud the numbers came from each account's own provider through the gate, so the sentence names the provider
 * and no relay.
 */
export const GATE_UNREADABLE = { unreadable: "The provider's usage answer could not be read." } as const;
