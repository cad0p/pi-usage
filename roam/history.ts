// The history's one decision, without a framework or a store, so a try runs THIS file: what a window of answers comes
// to (`rowsOf`).
//
// THE ONE RULE: every number is a finished model answer's own (history-answers.ts) — the answer's model, the answer's day.
// A model with no known price gives tokens and no price at all: no price table lives here, the price is the one the
// provider charged, as pi-ai recorded it in the answer's `usage`.
import { addRow, bucketOf, emptyRow } from "./lib/src/pc/history-rows.js";

/** One answer as this plugin's table keeps it: what a window is summed from. */
export type AnswerSeenRow = {
	readonly person: string;
	readonly session: string;
	readonly conversation: string;
	readonly entry: number;
	readonly at: number;
	readonly provider: string;
	readonly model: string;
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly tokens: number;
	readonly cost: number;
};

/** What a chat spent on one UTC day (`day`, its midnight) without an answer, for one reason (`what`) and one model. */
export type BesideSeen = {
	readonly session: string;
	readonly day: number;
	readonly what: string;
	readonly model: string;
	readonly tokens: number;
	readonly cost: number;
};

/** One bucket of the window: its own totals, and how many chats spent in it. */
export type BucketRow = { readonly at: number; readonly tokens: number; readonly cost: number; readonly chats: number };

/** One model in one bucket: its answers, or with `what` what it cost for that reason, without an answer. */
export type FigureRow = { readonly at: number; readonly model: string; readonly what?: string; readonly tokens: number; readonly cost: number; readonly chats: number };

/** What a window holds: its buckets, the models of each, and its totals. */
export type Window = {
	readonly buckets: readonly BucketRow[];
	readonly rows: readonly FigureRow[];
	readonly totals: { readonly tokens: number; readonly cost: number; readonly chats: number };
};

/** The key a row of a bucket is found by. */
const keyOf = (at: number, model: string, what = "") => at + "|" + what + "|" + model;

/** What of a ledger the known parts don't account for: never below zero, and no crumb of a float's rounding. */
export function restOf(ledger: number, known: number): number {
	const rest = ledger - known;
	return rest < 1e-6 ? 0 : rest;
}

/**
 * The rows of the window [`from`, `to`) for `grain`. A day is its own bucket; months sum the days at every read, so a
 * month still running shows what it has. `chats` counts the CHATS behind a row once each — a sub-agent's answers are its
 * chat's, so a chat with three agents is still one chat — and a bucket's counts each chat that spent anything in it.
 * Newest bucket first, and inside a bucket the most tokens first, what was spent without an answer after the answers, so
 * two people read the same list the same way.
 */
export function rowsOf(
	answers: readonly AnswerSeenRow[],
	window: { readonly from: number; readonly to: number; readonly grain: "day" | "month" },
	besides: readonly BesideSeen[] = [],
): Window {
	const { from, to, grain } = window;
	const figures = new Map<string, { at: number; model: string; what?: string; figure: ReturnType<typeof emptyRow> }>();
	const chats = new Map<string, Set<string>>();
	const everyone = new Set<string>();
	for (const answer of answers) {
		if (answer.at < from || answer.at >= to) continue;
		const at = bucketOf(grain, answer.at);
		const key = keyOf(at, answer.model);
		const held = figures.get(key) ?? { at, model: answer.model, figure: emptyRow() };
		addRow(held.figure, answer);
		figures.set(key, held);
		const set = chats.get(key) ?? new Set<string>();
		set.add(answer.session);
		chats.set(key, set);
		everyone.add(answer.session);
	}
	for (const { session, day, what, model, tokens: spent, cost: paid } of besides) {
		if (day < from || day >= to) continue;
		const at = bucketOf(grain, day);
		const key = keyOf(at, model, what);
		const held = figures.get(key) ?? { at, model, what, figure: emptyRow() };
		addRow(held.figure, { ...emptyRow(), tokens: spent, cost: paid });
		figures.set(key, held);
		chats.set(key, (chats.get(key) ?? new Set<string>()).add(session));
		everyone.add(session);
	}
	const rows: FigureRow[] = [];
	const buckets = new Map<number, { at: number; tokens: number; cost: number; sessions: Set<string> }>();
	let tokens = 0;
	let cost = 0;
	for (const [key, { at, model, what, figure }] of figures) {
		const held = chats.get(key);
		tokens += figure.tokens;
		cost += figure.cost;
		rows.push({ at, model, ...(what === undefined ? {} : { what }), tokens: figure.tokens, cost: figure.cost, chats: held?.size ?? 0 });
		const bucket = buckets.get(at) ?? { at, tokens: 0, cost: 0, sessions: new Set<string>() };
		bucket.tokens += figure.tokens;
		bucket.cost += figure.cost;
		for (const session of held ?? []) bucket.sessions.add(session);
		buckets.set(at, bucket);
	}
	const late = (row: FigureRow) => (row.what === undefined ? 0 : 1);
	rows.sort((a, b) => b.at - a.at || late(a) - late(b) || b.tokens - a.tokens);
	const out = [...buckets.values()]
		.sort((a, b) => b.at - a.at)
		.map(({ at, tokens: bucketTokens, cost: bucketCost, sessions: set }) => ({
			at,
			tokens: bucketTokens,
			cost: bucketCost,
			chats: set.size,
		}));
	return { buckets: out, rows, totals: { tokens, cost, chats: everyone.size } };
}
