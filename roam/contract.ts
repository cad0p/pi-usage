// What the page asks the server: every account's usage, as finished words and a percentage.
import { arr, bool, int, method, num, obj, oneOf, opt, Server, str, type Static, unsafe } from "@earendil-works/pi-roam/v1";
import { usagePlugin } from "./plugin.ts";

/** How a window stands, by the pi CLI's rule (lib/src/render/theme.js): green, yellow or red. */
const Tone = oneOf("ok", "warn", "danger");

export type Tone = Static<typeof Tone>;

const Percent = unsafe<number>({ type: "number", minimum: 0, maximum: 100 });

const Window = obj({
	id: str(),
	label: str(),
	/** Percent left, as the pi CLI counts; absent when the provider gave none (`text` then says what it did give). */
	left: opt(obj({ percent: Percent, tone: Tone })),
	text: str(),
});

/** An account's window closest to its limit: what the ring and the closed line show. */
const Top = obj({ label: str(), percent: Percent, tone: Tone, reset: str() });

const Account = obj({
	id: str(),
	title: str(),
	/** The provider, and which of its accounts this is: the side panel folds a provider with many into one line. */
	provider: str(),
	name: str(),
	plan: str(),
	/**
	 * What Pi Roam's model list calls this account, so a chat's account is found, and the window that stops its chats.
	 * Several when their keys share one organisation's budgets.
	 */
	chats: arr(obj({ model: str(), top: opt(Top) })),
	windows: arr(Window),
	/** Absent when the account reports no percentage. */
	top: opt(Top),
	note: str(),
	/** How old the numbers are, when the provider gives no new ones just now; else empty. */
	stale: str(),
	bad: bool(),
	/** The relay can't read this provider's usage at all: the side panel names these together. */
	silent: bool(),
});

/** One account as the page draws it. `note` is a sentence or empty; `bad` is true when it is a failure. */
export type AccountUsage = Static<typeof Account>;

const Answer = obj({ accounts: arr(Account), problem: str() });

export type UsageAnswer = Static<typeof Answer>;

/** Owners only (server.ts): the accounts are theirs. */
export const Usage = usagePlugin.remote("usage", {
	version: 4,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/** `fresh` asks the providers again; otherwise an answer the relay made in the last minute is good enough. */
		read: method(obj({ fresh: bool() }), Answer),
	},
});

/** One model's spend in one bucket (a day, or the month it was summed into), as the History page draws it. */
export const HistoryRow = obj({
	/** The bucket's own start, as an epoch: a UTC day's midnight, or a month's first midnight. */
	at: int({ min: 0 }),
	model: str(),
	tokens: int({ min: 0 }),
	cost: num(),
	/** The chats that spent on this model in this bucket. */
	chats: int({ min: 0 }),
});

/** One model's spend in one bucket (see `HistoryRow`). */
export type HistoryRow = Static<typeof HistoryRow>;

/** A bucket's own totals, and the chats that spent anything in it (a chat on two models counts once). */
export const HistoryBucket = obj({ at: int({ min: 0 }), tokens: int({ min: 0 }), cost: num(), chats: int({ min: 0 }) });

export type HistoryBucket = Static<typeof HistoryBucket>;

/** What a window of the history holds: its buckets, the models of each, its totals, and why it may be short. */
export const HistoryRows = obj({
	grain: oneOf("day", "month"),
	from: int({ min: 0 }),
	to: int({ min: 0 }),
	buckets: arr(HistoryBucket),
	rows: arr(HistoryRow),
	totals: obj({ tokens: int({ min: 0 }), cost: num(), chats: int({ min: 0 }) }),
	/** A sentence when the history could not be read whole; empty otherwise. */
	problem: str(),
});

export type HistoryRows = Static<typeof HistoryRows>;

/** What one pass of counting came to: the chats counted now, how many there are, whether it is finished, and why it may be short. */
export const HistoryCount = obj({ counted: int({ min: 0 }), chats: int({ min: 0 }), done: bool(), problem: str() });

export type HistoryCount = Static<typeof HistoryCount>;

/**
 * The usage history of the chats this person may read, from Pi Roam's own ledger (`pi.usage` in each conversation) and
 * from nothing else: the pi CLI's `/usage` counts the same things from its own files, and the two are never added to
 * each other. Every reader sees their own chats (the sessions plugin's own answer, `SessionAccess`), and a chat whose
 * ledger has no cost shows its tokens and no invented price.
 *
 * `read` answers from this plugin's own table, which `catchUp` fills: a page opens at once however many thousands of
 * chats it has, and `catchUp` books only the chats whose last activity is newer than what it booked, a few at a time.
 */
export const History = usagePlugin.remote("history", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/** The rows of the last `days` days (or the months they reach into), the newest bucket first in `rows`. */
		read: method(obj({ days: int({ min: 1, max: 366 }), grain: oneOf("day", "month") }), HistoryRows),
		/** Counts the chats not counted yet, at most `limit` (8 when left out); answers how far it got. */
		catchUp: method(obj({ limit: opt(int({ min: 1, max: 50 })) }), HistoryCount),
	},
});

