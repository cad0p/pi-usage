// The one reading every place on the page draws from: the side panel's line and its list, and the sheet. usage-hold (web.tsx) keeps it
// fresh while the page shows.
import { useSyncExternalStore } from "react";
import type { AccountUsage, UsageAnswer } from "./contract.ts";

export type Latest = {
	/** Owners only: for anyone else no place draws anything. */
	readonly allowed: boolean;
	readonly found: UsageAnswer | undefined;
	/** What Pi Roam's model list calls the account of the chat on the screen, or of a new one on the start page (chat.tsx). */
	readonly chat: string | undefined;
};

let latest: Latest = { allowed: true, found: undefined, chat: undefined };
const readers = new Set<() => void>();

export function publish(change: Partial<Latest>): void {
	latest = { ...latest, ...change };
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
	/** The chat's account; until Pi Roam has told it, the first that reports numbers. */
	readonly account: AccountUsage | undefined;
	/** The window that stops this chat. */
	readonly top: AccountUsage["top"];
	/** How many other accounts still have room, when this one is nearly used up; else 0. */
	readonly others: number;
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
			: (accounts.find(({ chats }) => chats.some(({ model }) => model === chat)) ?? (accounts.length === 1 ? accounts[0] : undefined));
	const top = (account?.chats.find(({ model }) => model === chat) ?? account)?.top;
	const room = accounts.filter((one) => one !== account && hasRoom(one));
	return { account, top, others: top?.tone === "danger" ? room.length : 0 };
}
