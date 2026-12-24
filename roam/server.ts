// The server half: the model relay's usage read, parsed by pi-usage's own provider parsers (lib/, vendored from src/).
//
// It reads the relay's zone-facing model socket, which answers numbers, nicknames and no key and no e-mail address. The
// relay asks the providers itself; nothing here can name a URL, a provider or a header.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { type AccountUsage, Usage } from "./contract.ts";
import { noPlanLine, resetText } from "./lib/src/pc/home-line.js";
import { readRelay } from "./lib/src/pc/relay-read.js";
import { accountsFromRelay, REASON_TEXT } from "./lib/src/pc/relay-usage.js";

const SOCKET = process.env.PC_USAGE_RELAY_SOCKET || "/opt/pc-piroam-relay/model.sock";
const USAGE_PATH = "/.pc-model-relay/usage";

type Relayed = Awaited<ReturnType<typeof accountsFromRelay>>[number];

function drawn(usage: Relayed, several: boolean): AccountUsage {
	const quota = usage.quota;
	const name = quota?.label || usage.label || usage.provider;
	const which = usage.nickname || (several ? String(usage.number) : "");
	const failed = quota !== null && !quota.ok ? (quota.error ?? "Usage could not be read.") : "";
	const reason = usage.reason === "" ? "" : ((REASON_TEXT as Record<string, string>)[usage.reason] ?? usage.reason);
	return {
		id: usage.id,
		title: which === "" ? name : `${name} · ${which}`,
		plan: quota?.plan ?? "",
		windows: (quota?.windows ?? []).map((w) => {
			const used = typeof w.usedPercent === "number" ? Math.round(w.usedPercent) : undefined;
			const reset = resetText(w);
			const parts = [used === undefined ? "" : `${used}% used`, reset, w.note ?? ""].filter((part) => part !== "");
			return { id: w.id, label: w.label, ...(used === undefined ? {} : { used }), text: parts.join(" · ") };
		}),
		note: reason || failed || quota?.note || noPlanLine(usage, quota),
		bad: failed !== "" || (reason !== "" && usage.reason !== "unsupported"),
	};
}

async function read({ fresh }: { readonly fresh: boolean }) {
	try {
		const found = await accountsFromRelay(await readRelay(SOCKET, fresh ? `${USAGE_PATH}?refresh=1` : USAGE_PATH));
		const held = new Map<string, number>();
		for (const { provider } of found) held.set(provider, (held.get(provider) ?? 0) + 1);
		return {
			accounts: found.map((usage) => drawn(usage, (held.get(usage.provider) ?? 0) > 1)),
			problem: found.length === 0 ? "No account is connected yet." : "",
		};
	} catch {
		return { accounts: [], problem: REASON_TEXT.unreachable };
	}
}

export default defineFacet((host) => {
	host.serve(Usage, () => ({ read }), { admit: admitOwner });
});
