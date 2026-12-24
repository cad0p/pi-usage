// How an account is drawn, the same in the sheet and in the side panel's section, and the ring.
import { Meter } from "@earendil-works/elanor-react";
import type { AccountUsage, UsageAnswer } from "./contract.ts";
import styles from "./usage.module.css";

export function semanticOf(used: number): "negative" | "warning" | "neutral" {
	return used >= 90 ? "negative" : used >= 80 ? "warning" : "neutral";
}

/** `narrow` is the side panel's: smaller, and "Weekly window" is "Weekly" so a window keeps to one line. */
export function Account({ account, narrow = false }: { readonly account: AccountUsage; readonly narrow?: boolean }) {
	return (
		<section aria-label={account.title} className={narrow ? `${styles.account} ${styles.narrow}` : styles.account} data-pc-usage-account={account.id}>
			<h3 className={styles.title}>{account.plan === "" ? account.title : `${account.title} · ${account.plan}`}</h3>
			{account.windows.map(({ id, label, used, text }) => (
				<div className={styles.window} key={id}>
					<div className={styles.line}>
						<span>{narrow ? shortLabel(label) : label}</span>
						<span>{text}</span>
					</div>
					{used === undefined ? null : (
						<Meter.Root aria-label={label} semantic={semanticOf(used)} value={Math.min(100, used)}>
							<Meter.Track>
								<Meter.Indicator />
							</Meter.Track>
						</Meter.Root>
					)}
				</div>
			))}
			{account.note === "" ? null : <p className={account.bad ? styles.bad : styles.quiet}>{account.note}</p>}
		</section>
	);
}

export function shortLabel(label: string): string {
	return label.replace(/ window$/, "");
}

/** One sentence for the window closest to its limit, or for why there is none. */
export function sentenceOf(found: UsageAnswer | undefined): string {
	if (found === undefined) return "Reading your usage…";
	const top = found.tightest;
	if (top !== undefined) return `${top.account}: ${top.label} ${top.used}% used${top.reset === "" ? "" : `, ${top.reset}`}`;
	return found.problem || "No account reports a usage limit.";
}

/** A meter bent into an icon: it fills with the window closest to its limit. Elanor's meter colours. */
export function Ring({ found }: { readonly found: UsageAnswer | undefined }) {
	const used = found?.tightest?.used;
	return (
		<svg
			aria-hidden="true"
			className={styles.ring}
			data-semantic={found === undefined ? "reading" : used === undefined ? "none" : semanticOf(used)}
			height={20}
			viewBox="0 0 20 20"
			width={20}
		>
			<circle className={styles.ringTrack} cx={10} cy={10} pathLength={100} r={7} />
			{used === undefined || used <= 0 ? null : (
				<circle className={styles.ringFill} cx={10} cy={10} pathLength={100} r={7} strokeDasharray={`${Math.min(100, used)} 100`} />
			)}
		</svg>
	);
}
