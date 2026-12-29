// The one reading every place on the page draws from: the side panel's line and its list, and the sheet. usage-hold (web.tsx) keeps it
// fresh while the page shows.
import { useSyncExternalStore } from "react";
import type { AccountUsage, UsageAnswer, UsageWindow } from "./contract.ts";

export type Latest = {
	/** Owners only: for anyone else no place draws anything. */
	readonly allowed: boolean;
	readonly found: UsageAnswer | undefined;
	/** When `found` came, by this device's clock: its windows count their seconds from here. */
	readonly at: number;
	/** What Pi Roam's model list calls the account of the chat on the screen, or of a new one on the start page (chat.tsx). */
	readonly chat: string | undefined;
};

let latest: Latest = { allowed: true, found: undefined, at: 0, chat: undefined };
const readers = new Set<() => void>();

export function publish(change: Partial<Latest>): void {
	latest = { ...latest, ...change, ...(change.found === undefined ? {} : { at: Date.now() }) };
	for (const tell of readers) tell();
}

const subscribe = (tell: () => void) => {
	readers.add(tell);
	return () => {
		readers.delete(tell);
	};
};

export function useLatest(): Latest {
	return useSyncExternalStore(subscribe, () => latest);
}

export type Shown = {
	/** The chat's account, or none when it isn't in the list; until Pi Roam has told it, the first that reports numbers. */
	readonly account: AccountUsage | undefined;
	/** The window that stops this chat. */
	readonly top: AccountUsage["top"];
	/** The other accounts that still have room, when this one is nearly used up; else none. */
	readonly others: readonly AccountUsage[];
};

/** Not nearly used up in any window (red, by the pi CLI's rule). */
export function hasRoom({ top }: AccountUsage): boolean {
	return top !== undefined && top.tone !== "danger";
}

export function shownOf({ found, chat }: Latest): Shown {
	const accounts = found?.accounts ?? [];
	const account =
		chat === undefined
			? (accounts.find(({ top }) => top !== undefined) ?? accounts[0])
			: accounts.find(({ chats }) => chats.some(({ model }) => model === chat));
	const top = (account?.chats.find(({ model }) => model === chat) ?? account)?.top;
	const room = accounts.filter((one) => one !== account && hasRoom(one));
	return { account, top, others: top?.tone === "danger" ? room : [] };
}

const LENGTHS = ["5h", "day", "week", "month"];

/**
 * The window that is used up and so ends the use of every shorter one: with nothing left of the week, what is left of the
 * 5 hours can't be used. None for 5 hours: the week goes on after them.
 */
export function usedUpOf({ windows }: AccountUsage): UsageWindow | undefined {
	return windows.filter(({ name, left }) => LENGTHS.indexOf(name) > 0 && left?.percent === 0).sort((a, b) => LENGTHS.indexOf(b.name) - LENGTHS.indexOf(a.name))[0];
}

/** The windows worth a row: without the shorter ones of a used-up one. */
export function rowsOf(account: AccountUsage): readonly UsageWindow[] {
	const out = usedUpOf(account);
	if (out === undefined) return account.windows;
	return account.windows.filter((one) => one === out || one.name === "" || LENGTHS.indexOf(one.name) > LENGTHS.indexOf(out.name));
}

/** The window an account with nothing left waits for: its used-up week, or, with every window empty, the first to renew. */
export function waitsFor(account: AccountUsage): UsageWindow | undefined {
	const { windows } = account;
	const out = usedUpOf(account);
	if (out !== undefined || windows.length === 0 || windows.some(({ left }) => left?.percent !== 0)) return out;
	return [...windows].sort((a, b) => (a.renewsIn ?? Infinity) - (b.renewsIn ?? Infinity))[0];
}

/** The account to use first: much of its week or month is left, and that window ends before any other such one. */
export function firstOf({ found }: Latest): { readonly account: AccountUsage; readonly window: UsageWindow } | undefined {
	const lost = (found?.accounts ?? []).flatMap((account) => account.windows.filter(({ id }) => id === account.lost).map((window) => ({ account, window })));
	return lost.sort((a, b) => (a.window.renewsIn ?? 0) - (b.window.renewsIn ?? 0))[0];
}
