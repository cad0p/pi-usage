// What the page asks the server: every account's usage, as finished words and a percentage.
import { arr, bool, int, method, num, obj, oneOf, opt, Server, str, type Static, unsafe } from "@earendil-works/pi-roam/v1";
import { usagePlugin } from "./plugin.ts";

/** How a window stands, by the pi CLI's rule (lib/src/render/theme.js): green, yellow or red. */
const Tone = oneOf("ok", "warn", "danger");

export type Tone = Static<typeof Tone>;

const Percent = unsafe<number>({ type: "number", minimum: 0, maximum: 100 });

const Window = obj({
	id: str(),
	/** By its length, so every provider's week is called the same and in the reader's language; "" goes by `label`. */
	name: oneOf("", "5h", "day", "week", "month"),
	label: str(),
	/** Percent used, 100 only when it is used up; absent when the provider gave none (`note` then says what it did give). */
	used: opt(obj({ percent: Percent, tone: Tone })),
	/** Seconds until it renews, counted from this answer; absent when the provider didn't say. */
	renewsIn: opt(int({ min: 0 })),
	/** Seconds from one renewal to the next; absent when nobody knows. */
	lasts: opt(int({ min: 1 })),
	/** A plan's week or month: what isn't used by its end is lost. Not money, and not hours or a day, which come back all the time. */
	lapses: bool(),
	note: str(),
});

export type UsageWindow = Static<typeof Window>;

/** An account's window closest to its limit, and how much of it is used: what the ring shows. */
const Top = obj({ window: str(), percent: Percent, tone: Tone });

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
	/** An API key: paid by use, so it has no windows, and that is no fault. */
	key: bool(),
	/** Absent when the account reports no percentage. */
	top: opt(Top),
	/** Its usage resets: how many, and when they expire (ISO times), of as many as the provider told. Absent: nobody knows. */
	resets: opt(obj({ count: int({ min: 0 }), expiresAt: arr(str()) })),
	/** The provider just said that it shows them only on its own page: this one. */
	resetsPage: opt(str()),
	/** Whose page that is, drawn beside the link: only where the answer is that account's owner's alone. Absent otherwise. */
	resetsAddress: opt(str()),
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
	version: 8,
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

/** What one pass of counting came to: whether it is finished. Never how many chats there are: they aren't all this person's. */
export const HistoryCount = obj({ done: bool() });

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
		/** Counts for a moment what the chats answered since they were last read; answers whether anything is left. */
		catchUp: method(obj({}), HistoryCount),
	},
});

