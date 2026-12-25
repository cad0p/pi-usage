// What the page draws, made from the relay's answer: pi-usage's own provider parsers, the pi CLI's colour rule and the
// home card's sentences (lib/, vendored from src/). No socket here, so it is one test.
import type { AccountUsage, Tone, UsageAnswer } from "./contract.ts";
import { noPlanLine, resetText, tightest } from "./lib/src/pc/home-line.js";
import { accountsFromRelay, numbersAgeLine, REASON_TEXT, withShared } from "./lib/src/pc/relay-usage.js";
import { budgetOf } from "./lib/src/providers/mistral.js";
import { thresholdKey } from "./lib/src/render/theme.js";

type Relayed = Awaited<ReturnType<typeof accountsFromRelay>>[number];
type Row = Relayed & { readonly shares: readonly Relayed[] };

const nameOf = ({ nickname, number }: Relayed): string => nickname || String(number);

function titleOf(usage: Row, several: boolean): string {
	const which = several ? usage.shares.map(nameOf) : [usage.nickname].filter((name) => name !== "");
	return [usage.quota?.label || usage.label || usage.provider, ...which].join(" · ");
}

/** The name the relay gives this account's entry in Pi Roam's model list (pc-tenant modelsjson.go, accountName). */
function modelNameOf({ id, provider, label, nickname, number }: Relayed): string {
	if (id === provider) return label;
	return nickname === "" ? `${label} ${number}` : `${label} (${nickname})`;
}

function leftOf(w: { readonly usedPercent?: number | null; readonly remainingPercent?: number | null }) {
	const left = w.remainingPercent ?? (typeof w.usedPercent === "number" ? 100 - w.usedPercent : null);
	if (left === null) return undefined;
	return { percent: Math.min(100, Math.max(0, Math.round(left))), tone: thresholdKey(left) as Tone };
}

/** The window that stops this account: the one closest to its limit, of those its calls are charged to. */
function topOf({ id, provider, quota }: Relayed) {
	const spent = provider === "mistral" ? quota?.windows.filter((w) => w.id === budgetOf(id)) : undefined;
	const closest = tightest(spent?.length ? { windows: spent } : quota);
	const left = closest === null ? undefined : leftOf(closest);
	return closest === null || left === undefined ? {} : { top: { label: closest.label, ...left, reset: resetText(closest) } };
}

function drawn(usage: Row, title: string): AccountUsage {
	const quota = usage.quota;
	const failed = quota !== null && !quota.ok ? (quota.error ?? "Usage could not be read.") : "";
	const reason = usage.reason === "" ? "" : ((REASON_TEXT as Record<string, string>)[usage.reason] ?? usage.reason);
	// A provider that did not answer in time keeps its last numbers, and the sentence says how old they are.
	const age = usage.reason === "unanswered" && quota !== null ? numbersAgeLine(usage.fetchedAt) : "";
	return {
		id: usage.id,
		title,
		provider: quota?.label || usage.label || usage.provider,
		name: usage.shares.length > 1 ? usage.shares.map(nameOf).join(" · ") : usage.nickname || `Account ${usage.number}`,
		plan: quota?.plan ?? "",
		chats: usage.shares.map((one) => ({ model: modelNameOf(one), ...topOf(one) })),
		windows: (quota?.windows ?? []).map((w) => {
			const left = leftOf(w);
			const parts = [left === undefined ? "" : `${left.percent}% left`, resetText(w), w.note ?? ""];
			const text = parts.filter((part) => part !== "").join(" · ");
			return { id: w.id, label: w.label, ...(left === undefined ? {} : { left }), text };
		}),
		...topOf(usage),
		note: [reason, age].filter((part) => part !== "").join(" ") || failed || quota?.note || noPlanLine(usage, quota),
		bad: failed !== "" || (reason !== "" && usage.reason !== "unsupported"),
		silent: usage.reason === "unsupported",
	};
}

export async function answerOf(relayed: unknown): Promise<UsageAnswer> {
	const read = await accountsFromRelay(relayed);
	const held = new Map<string, number>();
	for (const { provider } of read) held.set(provider, (held.get(provider) ?? 0) + 1);
	return {
		accounts: withShared(read, nameOf).map((usage) => drawn(usage, titleOf(usage, (held.get(usage.provider) ?? 0) > 1))),
		problem: read.length === 0 ? "No account is connected yet." : "",
	};
}
