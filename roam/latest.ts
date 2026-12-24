// The one reading every place on the page draws from: the ring, the section and the sheet. usage-hold (web.tsx) keeps it
// fresh while the page shows.
import { useSyncExternalStore } from "react";
import type { AccountUsage, UsageAnswer } from "./contract.ts";

export type Latest = {
	/** Owners only: for anyone else no place draws anything. */
	readonly allowed: boolean;
	readonly found: UsageAnswer | undefined;
	/** What Pi Roam's model list calls the account of the chat last open on this page (chat.tsx). */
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

/** The page hold owns the sheet; the ring only asks for it. */
export const sheet: { open: () => void } = { open: () => undefined };

export type Shown = {
	/** The open chat's account; before any chat was open, the first that reports numbers. */
	readonly account: AccountUsage | undefined;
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
			: (accounts.find(({ model }) => model === chat) ?? (accounts.length === 1 ? accounts[0] : undefined));
	const room = accounts.filter((one) => one !== account && hasRoom(one));
	return { account, others: account?.top?.tone === "danger" ? room.length : 0 };
}
