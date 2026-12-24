// The one reading every place on the page draws from: the ring, the section and the sheet. usage-hold (web.tsx) keeps it
// fresh while the page shows.
import { useSyncExternalStore } from "react";
import type { UsageAnswer } from "./contract.ts";

export type Latest = {
	/** Owners only: for anyone else no place draws anything. */
	readonly allowed: boolean;
	readonly found: UsageAnswer | undefined;
};

let latest: Latest = { allowed: true, found: undefined };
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
