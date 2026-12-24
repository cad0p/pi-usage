// The accounts that left the model relay, from the files pc-tenant's pc-piroam-config writes for Pi Roam. A model call takes
// the same stand-in to the same place, so an account whose calls work has its usage read too.
// `relayed`: the model list still sends some account's calls to the relay.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type GateAccount, wordsOf } from "./lib/src/pc/gate-usage.js";

const DIR = process.env.PC_USAGE_PI_DIR || "/etc/pi";

const text = async (name: string) => await readFile(join(DIR, name), "utf8").catch(() => undefined);

async function json(name: string): Promise<Record<string, any>> {
	try {
		return JSON.parse((await text(name)) ?? "{}");
	} catch {
		return {};
	}
}

export async function gateAccounts(): Promise<{ accounts: GateAccount[]; relayed: boolean }> {
	const [{ rows }, { providers }] = await Promise.all([json("accounts.json"), json("models.json")]);
	const keyOf = (entry: any) => String(entry?.apiKey ?? "");
	const held = Object.entries<{ accounts?: { id: string }[] }>(rows ?? {}).flatMap(([slot, row]) =>
		(row.accounts ?? []).map(async ({ id }): Promise<GateAccount[]> => {
			const entry = providers?.[id] ?? providers?.[`pc-relay-${id}`];
			// A key can have a stand-in and not be the one that is used: the account may be signed in on the relay.
			if (!keyOf(entry).startsWith("!cat ")) return [];
			const standIn = (await text(join("stand-ins", id)))?.trim();
			if (!standIn) return [];
			const shown = entry.name ?? "";
			// pi's own rule for a Claude sign-in: its token says so. ChatGPT and Copilot have nothing else.
			const signIn = slot === "openai-codex" || slot === "github-copilot" || standIn.includes("sk-ant-oat");
			return [{ id, slot, ...wordsOf(id, slot, shown), kind: signIn ? "subscription" : "key", standIn }];
		}),
	);
	const relayed = Object.values(providers ?? {}).some((entry) => keyOf(entry).startsWith("!printenv "));
	return { accounts: (await Promise.all(held)).flat(), relayed };
}
