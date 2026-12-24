// What the page draws, made from the relay's answer: pi-usage's own provider parsers (lib/, vendored from src/) and the
// home card's sentences. No socket here, so it is one test.
import type { AccountUsage, Tightest, UsageAnswer } from "./contract.ts";
import { noPlanLine, resetText, tightest } from "./lib/src/pc/home-line.js";
import { accountsFromRelay, REASON_TEXT } from "./lib/src/pc/relay-usage.js";

type Relayed = Awaited<ReturnType<typeof accountsFromRelay>>[number];

function titleOf(usage: Relayed, several: boolean): string {
	const name = usage.quota?.label || usage.label || usage.provider;
	const which = usage.nickname || (several ? String(usage.number) : "");
	return which === "" ? name : `${name} · ${which}`;
}

function drawn(usage: Relayed, title: string): AccountUsage {
	const quota = usage.quota;
	const failed = quota !== null && !quota.ok ? (quota.error ?? "Usage could not be read.") : "";
	const reason = usage.reason === "" ? "" : ((REASON_TEXT as Record<string, string>)[usage.reason] ?? usage.reason);
	return {
		id: usage.id,
		title,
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

/** The one window of every account closest to its limit, picked by the rule the home card picks one account's by. */
function closest(found: readonly { readonly usage: Relayed; readonly title: string }[]): Tightest | undefined {
	const windows = found.flatMap(({ usage, title }) => {
		const w = tightest(usage.quota);
		return w === null ? [] : [{ ...w, title }];
	});
	const w = tightest({ windows });
	if (w === null) return undefined;
	return { account: w.title, label: w.label, used: Math.round(w.usedPercent), reset: resetText(w) };
}

export async function answerOf(relayed: unknown): Promise<UsageAnswer> {
	const read = await accountsFromRelay(relayed);
	const held = new Map<string, number>();
	for (const { provider } of read) held.set(provider, (held.get(provider) ?? 0) + 1);
	const found = read.map((usage) => ({ usage, title: titleOf(usage, (held.get(usage.provider) ?? 0) > 1) }));
	const top = closest(found);
	return {
		accounts: found.map(({ usage, title }) => drawn(usage, title)),
		...(top === undefined ? {} : { tightest: top }),
		problem: found.length === 0 ? "No account is connected yet." : "",
	};
}
