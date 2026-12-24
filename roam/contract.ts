// What the page asks the server: every account's usage, as finished words and a percentage.
import { arr, bool, method, obj, opt, Server, str, type Static, unsafe } from "@earendil-works/pi-roam/v1";
import { usagePlugin } from "./plugin.ts";

const Percent = unsafe<number>({ type: "number", minimum: 0 });

const Window = obj({
	id: str(),
	label: str(),
	/** Percent used; absent when the provider gave none (`text` then says what it did give). */
	used: opt(Percent),
	text: str(),
});

const Account = obj({ id: str(), title: str(), plan: str(), windows: arr(Window), note: str(), bad: bool() });

/** One account as the page draws it. `note` is a sentence or empty; `bad` is true when it is a failure. */
export type AccountUsage = Static<typeof Account>;

/** The window closest to its limit, over every account. */
const Top = obj({ account: str(), label: str(), used: Percent, reset: str() });

export type Tightest = Static<typeof Top>;

/** `tightest` is absent when no account reports a percentage. */
const Answer = obj({ accounts: arr(Account), tightest: opt(Top), problem: str() });

export type UsageAnswer = Static<typeof Answer>;

/** Owners only (server.ts): the accounts are theirs. */
export const Usage = usagePlugin.remote("usage", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/** `fresh` asks the providers again; otherwise an answer the relay made in the last minute is good enough. */
		read: method(obj({ fresh: bool() }), Answer),
	},
});
