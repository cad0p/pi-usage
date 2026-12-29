// How an account is drawn, the same in the sheet and in the side panel, and the ring. Numbers and colours are the pi
// CLI's: percent left, bars that empty, green, yellow and red (answer.ts).
import { Meter } from "@earendil-works/elanor-react";
import type { AccountUsage } from "./contract.ts";
import { type Latest, shownOf } from "./latest.ts";
import styles from "./usage.module.css";

type AccountProps = {
	readonly account: AccountUsage;
	/** The side panel's: smaller, and "Weekly window" is "Weekly" so a window keeps to one line. */
	readonly narrow?: boolean;
	/** The open chat uses this one. */
	readonly here?: boolean;
};

export function Account({ account, narrow = false, here = false }: AccountProps) {
	return (
		<section aria-label={account.title} className={narrow ? `${styles.account} ${styles.narrow}` : styles.account} data-pc-usage-account={account.id}>
			<h3 className={styles.title}>
				{account.plan === "" ? account.title : `${account.title} · ${account.plan}`}
				{here ? <span className={styles.here}>this chat</span> : null}
			</h3>
			{account.windows.map(({ id, label, left, text }) => (
				<div className={styles.window} key={id}>
					<div className={styles.line}>
						<span>{narrow ? shortLabel(label) : label}</span>
						<span>{text}</span>
					</div>
					{left === undefined ? null : (
						<Meter.Root aria-label={label} value={left.percent}>
							<Meter.Track>
								<Meter.Indicator className={styles.bar} data-tone={left.tone} />
							</Meter.Track>
						</Meter.Root>
					)}
				</div>
			))}
			{account.note === "" ? null : <p className={account.bad ? styles.bad : styles.quiet}>{account.note}</p>}
		</section>
	);
}

/** One line of a provider with many accounts: its window closest to the limit. The sheet has every window. */
export function AccountLine({ account }: { readonly account: AccountUsage }) {
	const { id, name, top, note, stale, bad } = account;
	return (
		<div className={styles.one} data-pc-usage-account={id}>
			<Gauge percent={top?.percent} tone={top?.tone ?? "none"} />
			<span className={styles.foldName}>{name}</span>
			<span className={styles.foldEnd}>
				{top === undefined ? "no numbers" : [`${top.percent}% left`, top.reset].filter((part) => part !== "").join(" · ")}
			</span>
			{(top !== undefined && stale === "") || note === "" ? null : <p className={`${bad ? styles.bad : styles.quiet} ${styles.oneNote}`}>{note}</p>}
		</div>
	);
}

export function shortLabel(label: string): string {
	return label.replace(/ window$/, "");
}

export function othersText(others: number): string {
	return others === 0 ? "" : others === 1 ? "1 other account has room." : `${others} other accounts have room.`;
}

/** The open chat's account in words: its window closest to its limit, or why there is none. */
export function sentenceOf(latest: Latest): string {
	const { found } = latest;
	if (found === undefined) return "Reading your usage…";
	if (found.problem !== "") return found.problem;
	const { account, top, others } = shownOf(latest);
	if (account === undefined) return "This chat's account reports no usage.";
	const { title, note } = account;
	if (top === undefined) return note === "" ? `${title}: no usage limits were reported.` : note;
	const reset = top.reset === "" ? "" : `, ${top.reset}`;
	return [`${title}: ${top.label} ${top.percent}% left${reset}.`, account.stale, othersText(others)].filter((part) => part !== "").join(" ");
}

/** A meter bent into an icon: what the open chat's account has left. The green dot: that is little, others have room. */
export function Ring({ latest }: { readonly latest: Latest }) {
	const { top, others } = shownOf(latest);
	return <Gauge others={others} percent={top?.percent} tone={latest.found === undefined ? "reading" : (top?.tone ?? "none")} />;
}

type GaugeProps = { readonly percent: number | undefined; readonly tone: string; readonly others?: number };

function Gauge({ percent, tone, others = 0 }: GaugeProps) {
	return (
		<svg
			aria-hidden="true"
			className={styles.ring}
			data-tone={tone}
			height={20}
			viewBox="0 0 20 20"
			width={20}
		>
			<circle className={styles.ringTrack} cx={10} cy={10} pathLength={100} r={7} />
			{percent === undefined || percent === 0 ? null : (
				<circle className={styles.ringFill} cx={10} cy={10} pathLength={100} r={7} strokeDasharray={`${percent} 100`} />
			)}
			{others === 0 ? null : <circle className={styles.ringOthers} cx={10} cy={10} data-pc-usage-others={others} r={2.5} />}
		</svg>
	);
}
