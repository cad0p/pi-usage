// The usage history's rows: what one day of spend by model comes to, added up by day or by month. Pure, no
// framework and no file: the pi CLI's month files are one source of these rows (src/local/history.js) and Pi Roam's own
// chats another (roam/history.ts), and both count the same buckets the same way, so the two histories can be read side
// by side. Days are UTC days: a piercloud's ledger has no time zone of the person reading it.
//
// A row is one model's spend in one bucket: tokens by kind as pi-ai counts them, their cost, and how many messages made
// them. Sessions are not here: a session's day is the union of its models' rows, which the caller has.

/** One day, in milliseconds. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The UTC day `time` falls in, as the epoch of its midnight.
 * @param {number} time
 * @returns {number}
 */
export function dayOf(time) {
	return Math.floor(time / DAY_MS) * DAY_MS;
}

/**
 * The UTC month `time` falls in, as the epoch of its first midnight.
 * @param {number} time
 * @returns {number}
 */
export function monthOf(time) {
	const at = new Date(time);
	return Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
}

/**
 * The bucket `time` falls in, for `grain` ("day" or "month").
 * @param {"day" | "month"} grain
 * @param {number} time
 * @returns {number}
 */
export function bucketOf(grain, time) {
	return grain === "month" ? monthOf(time) : dayOf(time);
}

/**
 * The bucket after `at`, for `grain`.
 * @param {"day" | "month"} grain
 * @param {number} at
 * @returns {number}
 */
export function bucketAfter(grain, at) {
	if (grain === "day") return at + DAY_MS;
	const one = new Date(at);
	return Date.UTC(one.getUTCFullYear(), one.getUTCMonth() + 1, 1);
}

/**
 * The first bucket of the window of `days` days that ends with `now`'s day, for `grain`: days count the window,
 * months hold the month that `days` days reach back into.
 * @param {"day" | "month"} grain
 * @param {number} days
 * @param {number} now
 * @returns {number}
 */
export function windowStart(grain, days, now) {
	const span = Math.max(1, days) * DAY_MS;
	return bucketOf(grain, dayOf(now) - span + DAY_MS);
}

/**
 * A row of no spend: tokens by kind, their cost and the messages that made them.
 * @returns {{input: number, output: number, cacheRead: number, cacheWrite: number, tokens: number, cost: number, messages: number}}
 */
export function emptyRow() {
	return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, cost: 0, messages: 0 };
}

/**
 * One of pi-ai's usages as a row: its counters and its cost, left out ones counting nothing.
 * @param {any} usage
 * @returns {{input: number, output: number, cacheRead: number, cacheWrite: number, tokens: number, cost: number, messages: number}}
 */
export function usageRow(usage) {
	const cost = usage?.cost ?? {};
	const input = usage?.input ?? 0;
	const output = usage?.output ?? 0;
	const cacheRead = usage?.cacheRead ?? 0;
	const cacheWrite = usage?.cacheWrite ?? 0;
	return {
		input,
		output,
		cacheRead,
		cacheWrite,
		tokens: usage?.totalTokens ?? input + output + cacheRead + cacheWrite,
		cost: cost.total ?? (cost.input ?? 0) + (cost.output ?? 0) + (cost.cacheRead ?? 0) + (cost.cacheWrite ?? 0),
		messages: 0,
	};
}

/**
 * `one` added into `into`, both rows; answers `into`.
 * @param {ReturnType<typeof emptyRow>} into
 * @param {ReturnType<typeof emptyRow>} one
 * @returns {ReturnType<typeof emptyRow>}
 */
export function addRow(into, one) {
	into.input += one.input;
	into.output += one.output;
	into.cacheRead += one.cacheRead;
	into.cacheWrite += one.cacheWrite;
	into.tokens += one.tokens;
	into.cost += one.cost;
	into.messages += one.messages;
	return into;
}

/**
 * What a model spent since it was last booked: every counter of `now` over `before`'s, never below zero (a ledger
 * that shrank was reset, and a negative spend is no spend). The first booking counts the whole ledger.
 * @param {Record<string, any> | undefined} before
 * @param {any} now
 * @returns {{input: number, output: number, cacheRead: number, cacheWrite: number, tokens: number, cost: number, messages: number}}
 */
export function deltaOf(before, now) {
	const was = before === undefined ? undefined : usageRow(before);
	const is = usageRow(now);
	if (was === undefined) return is;
	const over = (key) => Math.max(0, is[key] - was[key]);
	return {
		input: over("input"),
		output: over("output"),
		cacheRead: over("cacheRead"),
		cacheWrite: over("cacheWrite"),
		tokens: over("tokens"),
		cost: over("cost"),
		messages: 0,
	};
}

/**
 * Whether a row spent anything at all (a ledger older than the pricing, or a model that answered nothing, spends 0).
 * @param {ReturnType<typeof emptyRow>} row
 * @returns {boolean}
 */
export function spentAny(row) {
	return row.tokens > 0 || row.cost > 0;
}
