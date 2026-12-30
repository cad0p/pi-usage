// The accounts that left the model relay, from the files pc-tenant's pc-piroam-config writes for Pi Roam. A model call takes
// the same stand-in to the same place, so an account whose calls work has its usage read too.
// `relayed`: the model list still sends some account's calls to the relay. `read`: the gate's own list was there and could
// be read — a read that failed is not a piercloud with no accounts (switch.ts, gateProblem), and it is the one thing that
// separates "add an account in Secrets" from "the gate did not answer". `named`: how many accounts the list names at all,
// so a list whose accounts are every one of them off is not worded as a piercloud with no accounts either.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type GateAccount, wordsOf } from "./lib/src/pc/gate-usage.js";

const DIR = process.env.PC_USAGE_PI_DIR || "/etc/pi";

const text = async (name: string) => await readFile(join(DIR, name), "utf8").catch(() => undefined);

/**
 * One file of the gate's, as an object, with whether it is a document this build reads. `key` is the member the page
 * needs — `rows` for the account list, `providers` for the model list — so a file that is there but empty, or that some
 * other writer left half written, is a read that failed and never a list of none (the AI key page's own rule,
 * model_key_serve.go: "an answer with no provider row at all is NOT a piercloud with no accounts").
 */
async function json(name: string, key: string): Promise<{ doc: Record<string, any>; ok: boolean }> {
	try {
		const doc: unknown = JSON.parse((await text(name)) ?? "");
		if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return { doc: {}, ok: false };
		// A member that is there and is null (or a list) is not the map this page reads: half a document is a failed
		// read, and "no accounts" is a sentence about a piercloud, not about a writer that broke off (switch.ts).
		const value = (doc as Record<string, unknown>)[key];
		const map = value !== null && typeof value === "object" && !Array.isArray(value);
		return { doc: doc as Record<string, any>, ok: Object.hasOwn(doc, key) && map };
	} catch {
		return { doc: {}, ok: false };
	}
}

/** What the model list calls an account, without the name the person gave it: the provider, and what the id says. */
function ungiven(shown: string, name: string | undefined): string {
	if (!name || !shown.endsWith(name + ")")) return shown;
	const at = shown.lastIndexOf(" (", shown.length - name.length - 1);
	return at < 0 ? shown : shown.slice(0, at);
}

/** What the person calls their accounts, by id, and what Pi Roam's model list calls every account (pc-piroam-config). */
export type Called = { readonly names: Readonly<Record<string, string>>; readonly models: Readonly<Record<string, string>> };

/** A usage answer with those names in it, whoever read the numbers. */
export function withNames(answer: any, { names }: Called): any {
	if (!Array.isArray(answer?.accounts)) return answer;
	return { ...answer, accounts: answer.accounts.map((one: any) => (Object.hasOwn(names, one?.provider) ? { ...one, nickname: names[one.provider] } : one)) };
}

export async function gateAccounts(): Promise<{ accounts: GateAccount[]; relayed: boolean; read: boolean; named: number; called: Called }> {
	const [rowsFile, modelsFile, namesFile] = await Promise.all([json("accounts.json", "rows"), json("models.json", "providers"), json("account-names.json", "names")]);
	const { rows } = rowsFile.doc;
	const { providers } = modelsFile.doc;
	const words = (from: Record<string, unknown>) => Object.fromEntries(Object.entries(from).filter((one): one is [string, string] => typeof one[1] === "string"));
	const names = words(namesFile.doc.names ?? {});
	const models = words(Object.fromEntries(Object.entries<{ name?: unknown }>(providers ?? {}).map(([id, entry]) => [id, entry?.name])));
	const read = rowsFile.ok && modelsFile.ok;
	const keyOf = (entry: any) => String(entry?.apiKey ?? "");
	const held = Object.entries<{ accounts?: { id: string }[] }>(rows ?? {}).flatMap(([slot, row]) =>
		(row.accounts ?? []).map(async ({ id }): Promise<GateAccount[]> => {
			const entry = providers?.[id] ?? providers?.[`pc-relay-${id}`];
			// A key can have a stand-in and not be the one that is used: the account may be signed in on the relay.
			if (!keyOf(entry).startsWith("!cat ")) return [];
			const standIn = (await text(join("stand-ins", id)))?.trim();
			if (!standIn) return [];
			const shown = ungiven(entry.name ?? "", names[id]);
			// pi's own rule for a Claude sign-in: its token says so. ChatGPT and Copilot have nothing else.
			const signIn = slot === "openai-codex" || slot === "github-copilot" || standIn.includes("sk-ant-oat");
			return [{ id, slot, ...wordsOf(id, slot, shown), kind: signIn ? "subscription" : "key", standIn }];
		}),
	);
	const relayed = Object.values(providers ?? {}).some((entry) => keyOf(entry).startsWith("!printenv "));
	// `named`: every account the gate's list names, usable or not. An account that is off keeps its place in the list so
	// the screens can still name it (modelrelay/accountsfile.go), so a list that names one is not a piercloud where
	// nothing was set up: the page has its own sentence for "named, and none of them can be asked" (switch.ts).
	const named = Object.values<{ accounts?: unknown[] }>(rows ?? {}).reduce((sum, row) => sum + (row.accounts ?? []).length, 0);
	// The accounts are read even when one of the two files failed: an account whose stand-in is there can still be asked,
	// and `read` is what the page says its sentence from.
	return { accounts: (await Promise.all(held)).flat(), relayed, read, named, called: { names, models } };
}
