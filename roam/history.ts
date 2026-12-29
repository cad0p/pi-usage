// The history's two decisions, without a framework or a store, so a try runs THIS file: what the rows of a window come
// to (`rowsOf`), and what one chat's ledger adds since it was last booked (`bookingOf`).
//
// THE ONE RULE: the spend is Pi Roam's own, per conversation (`pi.usage`: pi-ai's usages summed per provider/model).
// The pi CLI's files are another history, counted by pi-usage's own src/local/history.js, and the two are never added
// together. A ledger without cost (a free model, or one no price is known for) gives tokens and no price at all: no
// price table lives here.
import { addRow, bucketOf, deltaOf, emptyRow, spentAny } from "./lib/src/pc/history-rows.js";

/** One model's spend in one day, as this plugin's own table keeps it. */
export type SpendRow = {
	readonly at: number;
	readonly model: string;
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly tokens: number;
	readonly cost: number;
};

/** One chat's spend on one model in one day: what makes a bucket's `chats` a count and not a sum. */
export type ChatRow = { readonly at: number; readonly model: string; readonly session: string };

/** One bucket of the window: its own totals, and how many chats spent in it. */
export type BucketRow = { readonly at: number; readonly tokens: number; readonly cost: number; readonly chats: number };

/** One model in one bucket. */
export type FigureRow = { readonly at: number; readonly model: string; readonly tokens: number; readonly cost: number; readonly chats: number };

/** What a window holds: its buckets, the models of each, and its totals. */
export type Window = {
	readonly buckets: readonly BucketRow[];
	readonly rows: readonly FigureRow[];
	readonly totals: { readonly tokens: number; readonly cost: number; readonly chats: number };
};

/** The key a row of a bucket is found by. */
const keyOf = (at: number, model: string) => at + "|" + model;

/**
 * The rows of the window [`from`, `to`) for `grain`. A day is its own bucket; months sum the days at every read, so a
 * month still running shows what it has. `chats` counts the chats behind a row once each, and a bucket's counts each
 * chat that spent anything in it (models of one chat counted once). Newest bucket first, and inside a bucket the most
 * tokens first, so two people read the same list the same way.
 */
export function rowsOf(
	spend: readonly SpendRow[],
	chats: readonly ChatRow[],
	window: { readonly from: number; readonly to: number; readonly grain: "day" | "month" },
): Window {
	const { from, to, grain } = window;
	const figures = new Map<string, { at: number; model: string; figure: ReturnType<typeof emptyRow> }>();
	const sessions = new Map<string, Set<string>>();
	const everyone = new Set<string>();
	for (const row of spend) {
		if (row.at < from || row.at >= to) continue;
		const at = bucketOf(grain, row.at);
		const key = keyOf(at, row.model);
		const held = figures.get(key) ?? { at, model: row.model, figure: emptyRow() };
		addRow(held.figure, row);
		figures.set(key, held);
	}
	for (const row of chats) {
		if (row.at < from || row.at >= to) continue;
		const at = bucketOf(grain, row.at);
		const set = sessions.get(keyOf(at, row.model)) ?? new Set<string>();
		set.add(row.session);
		sessions.set(keyOf(at, row.model), set);
		everyone.add(row.session);
	}
	const rows: FigureRow[] = [];
	const buckets = new Map<number, { at: number; tokens: number; cost: number; sessions: Set<string> }>();
	let tokens = 0;
	let cost = 0;
	for (const [key, { at, model, figure }] of figures) {
		const held = sessions.get(key);
		tokens += figure.tokens;
		cost += figure.cost;
		rows.push({ at, model, tokens: figure.tokens, cost: figure.cost, chats: held?.size ?? 0 });
		const bucket = buckets.get(at) ?? { at, tokens: 0, cost: 0, sessions: new Set<string>() };
		bucket.tokens += figure.tokens;
		bucket.cost += figure.cost;
		for (const session of held ?? []) bucket.sessions.add(session);
		buckets.set(at, bucket);
	}
	rows.sort((a, b) => (a.at === b.at ? b.tokens - a.tokens : b.at - a.at));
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

/** What one chat's ledger adds now: the rows to book, and the day to book them to. */
export type Booking = {
	/** The day the spend is booked to: the chat's last activity the first time it is seen, today after that. */
	readonly day: number;
	readonly rows: readonly {
		readonly at: number;
		readonly model: string;
		readonly tokens: number;
		readonly input: number;
		readonly output: number;
		readonly cacheRead: number;
		readonly cacheWrite: number;
		readonly cost: number;
	}[];
};

/**
 * What `models` (a conversation's `pi.usage.models`) adds over `before` (the ledger booked last time, or none), booked
 * to one day. The first booking counts the whole ledger and is booked to the day the chat last moved (`touchedAt`): a
 * spend from three weeks ago must not be drawn as today's. After that every new token is today's, which is the most a
 * watermark can tell: `pi.usage` keeps no date.
 */
export function bookingOf(
	models: Readonly<Record<string, unknown>>,
	before: Readonly<Record<string, unknown>> | undefined,
	when: { readonly now: number; readonly touchedAt: number },
): Booking {
	const day = bucketOf("day", before === undefined ? when.touchedAt : when.now);
	const rows: Booking["rows"][number][] = [];
	for (const model of Object.keys(models).sort()) {
		const figure = deltaOf(before?.[model], models[model]);
		// A model this chat answered nothing on since the last booking is no row: a list of models is not spend.
		if (!spentAny(figure)) continue;
		rows.push({
			at: day,
			model,
			tokens: figure.tokens,
			input: figure.input,
			output: figure.output,
			cacheRead: figure.cacheRead,
			cacheWrite: figure.cacheWrite,
			cost: figure.cost,
		});
	}
	return { day, rows };
}

/** A conversation's ledger as `pi.usage` stores it. */
export type Ledger = {
	readonly models?: Readonly<Record<string, unknown>>;
	readonly tools?: Readonly<Record<string, unknown>>;
};

/**
 * The models' part of a conversation's ledger (`pi.usage`'s `models`), or none when the view carries no ledger yet: the
 * conversation has not answered once. Tool spend is left out on purpose: it has no model identity, so a page by model
 * could only put it somewhere made up.
 */
export function modelsOf(ledger: Ledger | undefined): Readonly<Record<string, unknown>> {
	const models = ledger?.models;
	return models !== null && typeof models === "object" && !Array.isArray(models) ? models : {};
}
