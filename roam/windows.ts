// Which of an account's windows count. No React and no socket here, so it is one test (tests/roam-windows.test.mjs).
import type { AccountUsage, UsageWindow } from "./contract.ts";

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

/**
 * What would be left now, in percent, of a window used evenly: the share of its time that is left. None when its length or
 * its end isn't known. The line on a bar and the account to use first both come from here, so they can't disagree.
 *
 * @param past seconds since the answer came
 */
export function evenOf({ renewsIn, lasts }: UsageWindow, past: number): number | undefined {
	if (renewsIn === undefined || lasts === undefined || renewsIn <= past) return undefined;
	return Math.min(100, Math.round(((renewsIn - past) / lasts) * 100));
}

/** So many percent more left than with even use, and an account is named to be used first. */
const SPARE = 25;

export type First = { readonly account: AccountUsage; readonly window: UsageWindow };

/**
 * The account to use first: of all weeks and months, the one with the most left over what even use would leave. Not one
 * that can't be used in time, because another window of the account is empty until this one's end or longer.
 */
export function firstOf(accounts: readonly AccountUsage[], past: number): First | undefined {
	let first: First | undefined;
	let most = SPARE;
	for (const account of accounts) {
		for (const window of account.windows) {
			const even = evenOf(window, past);
			if (!window.lapses || window.left === undefined || even === undefined) continue;
			const spare = window.left.percent - even;
			if (spare < most || (first !== undefined && spare === most)) continue;
			const { renewsIn = 0 } = window;
			if (account.windows.some((other) => other !== window && other.left?.percent === 0 && (other.renewsIn ?? Infinity) >= renewsIn)) continue;
			most = spare;
			first = { account, window };
		}
	}
	return first;
}
