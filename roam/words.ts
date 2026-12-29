// The words of the closed line, the side panel and the sheet: made here once, so the three never say one thing two ways.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { AccountUsage, UsageWindow } from "./contract.ts";
import { firstOf, type Latest, shownOf } from "./latest.ts";
import { humanDuration } from "./lib/src/model.js";
import { messages } from "./plugin.ts";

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
	/** Which account to use first, in one sentence; "" when nothing is about to be lost. */
	const firstLine = () => {
		const first = firstOf(latest);
		return first === undefined ? "" : t("first", first.account.title, windowOf(first.window), first.window.left?.percent ?? 0, timeOf(first.window));
	};
	/** The open chat's account is nearly used up: which window, and who has room meanwhile. "" while it isn't. */
	const goneLine = () => {
		const { account, top, others } = shownOf(latest);
		const window = account?.windows.find(({ id }) => id === top?.window);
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
	return { t, windowOf, renewsOf, firstLine, goneLine, missingLine };
}

export type Words = ReturnType<typeof useWords>;
