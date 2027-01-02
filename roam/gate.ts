// The accounts that left the model relay, from the files pc-tenant's pc-piroam-config writes for Pi Roam. A model call takes
// the same stand-in to the same place, so an account whose calls work has its usage read too.
// `relayed`: the model list still sends some account's calls to the relay. `read`: the gate's own list was there and could
// be read — a read that failed is not a piercloud with no accounts (switch.ts, gateProblem), and it is the one thing that
// separates "add an account in Secrets" from "the gate did not answer". `named`: how many accounts the list names at all,
// so a list whose accounts are every one of them off is not worded as a piercloud with no accounts either.
import { request } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type GateAccount, wordsOf } from "./lib/src/pc/gate-usage.js";

const DIR = process.env.PC_USAGE_PI_DIR || "/etc/pi";

const text = async (name: string) => await readFile(join(DIR, name), "utf8").catch(() => undefined);

/**
 * WHOSE SIGN-IN EACH ACCOUNT IS, from the gate's own sign-in door — and the door is the whole safety of it. It answers
 * every stored sign-in with the address the provider gave it (pc-tenant gate/internal/signin: `Kept.Account`, the
 * `account.email_address` of the sign-in's kept answer), and it admits a peer by the KERNEL's word for who connected
 * (`SO_PEERCRED`, door.go): root, Pi Roam's own user, and bb's. pc-agent — the user every agent and every chat's tool
 * call runs as — is not named there, so it is hung up on before a byte is read, and no file holds this: nothing an agent
 * can `cat`, no file to keep in step.
 *
 * The address reaches only an answer the owner's own page asked for: this facet's read is `admitOwner` (server.ts), and
 * the person's address is in a link and a line, never in the numbers (`resetsAddress`).
 *
 * A door that is not there, or a socket the slice refuses, is NO ADDRESS and never a failed read: the page shows its
 * numbers exactly as before.
 */
const DOOR = process.env.PC_GATE_SIGNIN_DOOR || "/run/pc-egress-gate/signins.sock";

/** An address, and not something that only looks like one: resets.js builds the link out of it, and says so. */
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** One GET on the gate's door, answered as JSON. Bounded well under the page's own wait: the numbers are the news. */
function doorGet(path: string, timeoutMs = 1500): Promise<any> {
	return new Promise((resolve) => {
		const request_ = request({ socketPath: DOOR, path, method: "GET", headers: { accept: "application/json" }, timeout: timeoutMs }, (response) => {
			const chunks: Buffer[] = [];
			let size = 0;
			response.on("data", (chunk: Buffer) => {
				size += chunk.length;
				if (size > 256 << 10) {
					request_.destroy();
					return;
				}
				chunks.push(chunk);
			});
			response.on("end", () => {
				if (response.statusCode !== 200) {
					resolve(undefined);
					return;
				}
				try {
					resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
				} catch {
					resolve(undefined);
				}
			});
			response.on("error", () => resolve(undefined));
		});
		request_.on("timeout", () => request_.destroy());
		request_.on("error", () => resolve(undefined));
		request_.end();
	});
}

/**
 * The address of each account that is a sign-in, by the account's own id ("anthropic-2"), and none for anything else.
 * `ended` is a sign-in that is gone: it names nobody now.
 */
export async function addresses(): Promise<Readonly<Record<string, string>>> {
	const answer = await doorGet("/v1/signins");
	const rows: any[] = Array.isArray(answer?.signins) ? answer.signins : [];
	const out: Record<string, string> = {};
	for (const row of rows) {
		const id = typeof row?.id === "string" ? row.id : "";
		const address = typeof row?.account === "string" ? row.account.trim() : "";
		if (id === "" || row?.ended === true || !ADDRESS.test(address)) continue;
		out[id] = address;
	}
	return out;
}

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

type Row = { readonly accounts?: readonly { readonly id: string }[]; readonly projects?: Readonly<Record<string, readonly string[]>> };
/** Every account of a row: those of all chats, then those of one project each (pc-accounts/projects.ts). */
const idsOf = (row: Row) => [...(row.accounts ?? []).map(({ id }) => id), ...Object.values(row.projects ?? {}).flat()];

/** The project of each account that is for one alone, by the account's id. */
export async function projectOf(): Promise<ReadonlyMap<string, string>> {
	const rows: Row[] = Object.values((await json("accounts.json", "rows")).doc.rows ?? {});
	return new Map(rows.flatMap(({ projects = {} }) => Object.entries(projects).flatMap(([project, ids]) => ids.map((id) => [id, project] as const))));
}

export async function gateAccounts(): Promise<{ accounts: GateAccount[]; relayed: boolean; read: boolean; named: number; called: Called }> {
	const [rowsFile, modelsFile, namesFile, whose] = await Promise.all([json("accounts.json", "rows"), json("models.json", "providers"), json("account-names.json", "names"), addresses()]);
	const { rows } = rowsFile.doc;
	const { providers } = modelsFile.doc;
	const words = (from: Record<string, unknown>) => Object.fromEntries(Object.entries(from).filter((one): one is [string, string] => typeof one[1] === "string"));
	const names = words(namesFile.doc.names ?? {});
	const models = words(Object.fromEntries(Object.entries<{ name?: unknown }>(providers ?? {}).map(([id, entry]) => [id, entry?.name])));
	const read = rowsFile.ok && modelsFile.ok;
	const keyOf = (entry: any) => String(entry?.apiKey ?? "");
	const held = Object.entries<Row>(rows ?? {}).flatMap(([slot, row]) =>
		idsOf(row).map(async (id): Promise<GateAccount[]> => {
			const entry = providers?.[id] ?? providers?.[`pc-relay-${id}`];
			// A key can have a stand-in and not be the one that is used: the account may be signed in on the relay.
			if (!keyOf(entry).startsWith("!cat ")) return [];
			const standIn = (await text(join("stand-ins", id)))?.trim();
			if (!standIn) return [];
			const shown = ungiven(entry.name ?? "", names[id]);
			// pi's own rule for a Claude sign-in: its token says so. ChatGPT and Copilot have nothing else.
			const signIn = slot === "openai-codex" || slot === "github-copilot" || standIn.includes("sk-ant-oat");
			// Its address, for the account whose sign-in the gate holds. A key has none, and a sign-in the door did not name
			// (a door that is not there, a slice that refused it) gives none either: the page then shows its numbers and no
			// address, which is what it did before there was one.
			const address = whose[id];
			return [{ id, slot, ...wordsOf(id, slot, shown), kind: signIn ? "subscription" : "key", standIn, ...(address === undefined ? {} : { address }) }];
		}),
	);
	const relayed = Object.values(providers ?? {}).some((entry) => keyOf(entry).startsWith("!printenv "));
	// `named`: every account the gate's list names, usable or not. An account that is off keeps its place in the list so
	// the screens can still name it (modelrelay/accountsfile.go), so a list that names one is not a piercloud where
	// nothing was set up: the page has its own sentence for "named, and none of them can be asked" (switch.ts).
	const named = Object.values<Row>(rows ?? {}).reduce((sum, row) => sum + idsOf(row).length, 0);
	// The accounts are read even when one of the two files failed: an account whose stand-in is there can still be asked,
	// and `read` is what the page says its sentence from.
	return { accounts: (await Promise.all(held)).flat(), relayed, read, named, called: { names, models } };
}
