// What the page draws, made from the relay's answer: pi-usage's own provider parsers, the pi CLI's colour rule and the
// home card's sentences (lib/, vendored from src/). No socket here, so it is one test.
import type { AccountUsage, Tone, UsageAnswer } from "./contract.ts";
import { noPlanLine, tightest, windowLength, windowName } from "./lib/src/pc/home-line.js";
import { windowRank } from "./lib/src/model.js";
import { nameOf, REASON_TEXT, rowsFromRelay, staleLine } from "./lib/src/pc/relay-usage.js";
import { budgetOf } from "./lib/src/providers/mistral.js";
import { thresholdKey, wholeUsed } from "./lib/src/render/theme.js";
import { resetsLeft } from "./lib/src/resets.js";

/** The page's line over an empty list: no account is connected, and nothing failed. It is the first half of the sentence a
 * piercloud without the relay reads (switch.ts, gateProblem), so the same state is never worded two ways. */
export const NO_ACCOUNT_LINE = "No account is connected yet.";

type Row = Awaited<ReturnType<typeof rowsFromRelay>>[number];
type Relayed = Row["shares"][number];
/** Gets the accounts of a read that answered, each with its numbers. */
export type Seen = (accounts: readonly Pick<Relayed, "id" | "quota">[]) => void;

/** A wording this page may differ by piercloud: the one reason whose own words name the relay, "unreadable", is worded
 * by the caller (switch.ts, GATE_UNREADABLE) on a piercloud where the numbers came from the providers themselves. */
export type Copy = {
	readonly unreadable?: string;
	/** What the model list calls each account now, by id: a renamed one is in no rule. */
	readonly models?: Readonly<Record<string, string>>;
};

/** The name the relay gives this account's entry in Pi Roam's model list (pc-tenant modelsjson.go, accountName). */
function modelNameOf({ id, provider, label, nickname, number }: Relayed): string {
	if (id === provider) return label;
	return nickname === "" ? `${label} ${number}` : `${label} (${nickname})`;
}

/** 100 only when nothing at all is left: the page then says "used up". */
function usedOf(w: { readonly usedPercent?: number | null; readonly remainingPercent?: number | null }) {
	const used = w.usedPercent ?? (typeof w.remainingPercent === "number" ? 100 - w.remainingPercent : null);
	if (used === null) return undefined;
	return { percent: wholeUsed(used), tone: thresholdKey(100 - used) as Tone };
}

/** The window that stops this account: the one closest to its limit, of those its calls are charged to. */
function topOf({ id, provider, quota }: Relayed) {
	const spent = provider === "mistral" ? quota?.windows.filter((w) => w.id === budgetOf(id)) : undefined;
	const closest = tightest(spent?.length ? { windows: spent } : quota);
	const used = closest === null ? undefined : usedOf(closest);
	return closest === null || used === undefined ? {} : { top: { window: closest.id, ...used } };
}

/** "Claude · Account 2" as its row under "Claude" is called, not "Claude · 2"; a nickname stays. */
function titleOf({ title, nickname, number, shares, quota, label, provider }: Row): string {
	const alone = title === (quota?.label || label || provider);
	return alone || nickname !== "" || shares.length > 1 ? title : `${quota?.label || label || provider} · Account ${number}`;
}

function renewsIn(resetsAt: string | null | undefined) {
	const at = Date.parse(resetsAt ?? "");
	return Number.isFinite(at) ? { renewsIn: Math.max(0, Math.round((at - Date.now()) / 1000)) } : {};
}

/** An address is shown only where it is one: the relay's `account` is the sign-in's own email on an admin socket, "" on the model one, and a nickname is neither. */
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What the account's provider told about its usage resets; a page only when it said so in this answer, not in an earlier one. */
function resetsOf({ quota, reason }: Row) {
	const left = resetsLeft(quota?.resets);
	const page = reason === "" ? quota?.resets?.page : undefined;
	return { ...(left === undefined ? {} : { resets: left }), ...(page === undefined ? {} : { resetsPage: page }) };
}

function drawn(usage: Row, copy: Copy): AccountUsage {
	const quota = usage.quota;
	const failed = quota !== null && !quota.ok ? (quota.error ?? "Usage could not be read.") : "";
	const wording: Record<string, string> = copy.unreadable === undefined ? REASON_TEXT : { ...REASON_TEXT, unreadable: copy.unreadable };
	const reason = usage.reason === "" ? "" : (wording[usage.reason] ?? usage.reason);
	const stale = staleLine(usage);
	return {
		id: usage.id,
		title: titleOf(usage),
		provider: quota?.label || usage.label || usage.provider,
		name: usage.shares.length > 1 ? usage.shares.map(nameOf).join(" · ") : usage.nickname || `Account ${usage.number}`,
		plan: quota?.plan ?? "",
		chats: usage.shares.map((one) => ({ model: copy.models?.[one.id] ?? modelNameOf(one), ...topOf(one) })),
		windows: (quota?.windows ?? []).map((w) => {
			const used = usedOf(w);
			// Claude's "severity normal" is the colour in other words.
			const note = w.note?.startsWith("severity ") ? "" : (w.note ?? "");
			const lasts = windowLength(w);
			return {
				id: w.id,
				name: windowName(w),
				label: w.label.replace(/ window$/, ""),
				...(used === undefined ? {} : { used }),
				...renewsIn(w.resetsAt),
				...(lasts === null ? {} : { lasts: Math.max(1, Math.round(lasts)) }),
				lapses: usage.kind !== "key" && w.money !== true && [2, 3].includes(windowRank(w)),
				note,
			};
		}),
		...topOf(usage),
		...resetsOf(usage),
		email: ADDRESS.test(quota?.account ?? "") ? quota.account : "",
		key: usage.kind === "key" && failed === "" && reason === "" && (quota?.windows ?? []).length === 0,
		note: stale || reason || failed || quota?.note || noPlanLine(usage, quota),
		stale,
		bad: failed !== "" || (reason !== "" && usage.reason !== "unsupported" && usage.reason !== "unanswered"),
		silent: usage.reason === "unsupported",
	};
}

export function answerOfRows(rows: Row[], copy: Copy = {}): UsageAnswer {
	return { accounts: rows.map((row) => drawn(row, copy)), problem: rows.length === 0 ? NO_ACCOUNT_LINE : "" };
}

export async function answerOf(relayed: unknown, copy: Copy = {}, seen?: Seen): Promise<UsageAnswer> {
	const rows = await rowsFromRelay(relayed);
	// Numbers an account gave just now, not its earlier ones.
	seen?.(rows.filter(({ reason }) => reason === "").flatMap(({ shares }) => shares.map(({ id, quota }) => ({ id, quota }))));
	return answerOfRows(rows, copy);
}
