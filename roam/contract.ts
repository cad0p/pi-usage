// What the page asks the server: every account's usage, as finished words and a percentage.
import { arr, bool, method, obj, oneOf, opt, Server, str, type Static, unsafe } from "@earendil-works/pi-roam/v1";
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
