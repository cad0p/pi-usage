// The words of the closed line, the side panel and the sheet: made here once, so the three never say one thing two ways.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { AccountUsage, UsageWindow } from "./contract.ts";
import { hasRoom, type Latest, shownOf } from "./latest.ts";
import { humanDuration } from "./lib/src/model.js";
import { resetsText } from "./lib/src/resets.js";
import { messages } from "./plugin.ts";
import { evenOf, firstOf, usedUpOf } from "./windows.ts";

/** This device's clock, a minute at a time, so "in 48m" counts down between two reads. Nothing is asked. */
function useMinute(): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}

export function useWords(latest: Latest) {
	const { t } = useMessages(messages);
	const past = Math.max(0, Math.round((Math.max(useMinute(), latest.at) - latest.at) / 1000));
	const windowOf = ({ name, label }: UsageWindow) => (name === "" ? label : t(name));
	/** "3h 18m"; "" when the provider didn't say. */
	const timeOf = ({ renewsIn }: UsageWindow) => (renewsIn === undefined ? "" : humanDuration(Math.max(0, renewsIn - past)));
	const renewsOf = (window: UsageWindow) => {
		const time = timeOf(window);
		return time === "" ? "" : time === "now" ? t("renewsNow") : t("renewsIn", time);
	};
	const first = firstOf(latest.found?.accounts ?? [], past);
	/**
	 * Which account to use first, and what to use while a shorter window of it is nearly used up: one thought. "" when
	 * no account has that much to spare.
	 */
	const firstLine = () => {
		if (first === undefined) return "";
		const { account, window } = first;
		const its = window.name === "week" ? t("itsWeek") : window.name === "month" ? t("itsMonth") : t("its", windowOf(window));
		const use = t("first", account.title, 100 - (window.used?.percent ?? 0), its, timeOf(window));
		const gone = account.windows.find(({ id }) => id === account.top?.window);
		if (hasRoom(account) || gone === undefined || gone === window) return use;
		const wait = gone.name === "5h" ? t("hoursGone", timeOf(gone)) : t("windowGone", windowOf(gone), timeOf(gone));
		// The one with the least used meanwhile.
		const other = (latest.found?.accounts ?? []).filter((one) => one !== account && hasRoom(one)).sort((a, b) => (a.top?.percent ?? 0) - (b.top?.percent ?? 0))[0];
		const until = other === undefined ? "" : t("untilThen", other.provider === account.provider ? other.name : other.title);
		return `${use} ${[wait, until].filter((part) => part !== "").join("; ")}.`;
	};
	const usedUp = (account: AccountUsage, window: UsageWindow) =>
		usedUpOf(account) === undefined && account.windows.length > 1 ? t("allUsedUp", timeOf(window)) : t("usedUp", windowOf(window), timeOf(window));
	/** Its usage resets and when they expire, by this device's clock and dates; "" when nobody knows. */
	const resetsOf = ({ resets }: AccountUsage) =>
		resetsText(resets, { none: t("noResets"), say: (count: number, days: string, all: boolean) => t("resets", count, days, all) });
	/** With nothing to use first, the open chat's account nearly used up: which window, and who has room. */
	const goneLine = () => {
		const { account, top, others } = shownOf(latest);
		const window = account?.windows.find(({ id }) => id === top?.window);
		if (first !== undefined) return "";
		if (top?.tone !== "danger" || window === undefined) return "";
		const names = others.map((other: AccountUsage) => (other.provider === account?.provider ? other.name : other.title));
		const shown = names.length > 2 ? t("andMore", names.slice(0, 2).join(", "), names.length - 2) : names.join(", ");
		const room = names.length === 0 ? "" : t(names.length === 1 ? "oneHasRoom" : "haveRoom", shown);
		return [t("almostGone", windowOf(window), timeOf(window)), room].filter((part) => part !== "").join(" ");
	};
	/** Why the open chat has no numbers; "" when it has. */
	const missingLine = () => {
		const { found } = latest;
		if (found === undefined) return t("reading");
		if (found.problem !== "") return found.problem;
		return shownOf(latest).account === undefined ? t("notReported") : "";
	};
	return { t, first, windowOf, timeOf, evenOf: (window: UsageWindow) => evenOf(window, past), renewsOf, resetsOf, usedUp, firstLine, goneLine, missingLine };
}

export type Words = ReturnType<typeof useWords>;
