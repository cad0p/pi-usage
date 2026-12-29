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
