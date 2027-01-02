// How the accounts are drawn, the same in the sheet and in the side panel, and the ring. Every window of an account is a
// row that says its name, how much is used and when it renews. The layout is T3 Code's Usage limits (pingdotgg/t3code, MIT;
// the idea, none of its code). Numbers and colours are those of the pi CLI's /usage: percent used, bars that fill, green, yellow and red.
import { Link, Meter } from "@earendil-works/elanor-react";
import type { AccountUsage, UsageWindow } from "./contract.ts";
import { type Latest, shownOf } from "./latest.ts";
import styles from "./usage.module.css";
import { rowsOf, usedUpOf, waitsFor } from "./windows.ts";
import type { Words } from "./words.ts";

type Marks = { readonly here: AccountUsage | undefined; readonly first: AccountUsage | undefined; readonly words: Words };

type AccountsProps = {
	readonly latest: Latest;
	readonly words: Words;
	/** The sheet's: with each account's plan and its provider's own remarks. */
	readonly full?: boolean;
};

export function Accounts({ latest, words, full = false }: AccountsProps) {
	const { found, chat } = latest;
	const { t } = words;
	const mine = shownOf(latest).account;
	const here = chat === undefined ? undefined : mine;
	const accounts = found?.accounts ?? [];
	// The open chat's provider first, and its account first there: that is the one asked about, and the list may scroll.
	const groups = new Map<string, AccountUsage[]>(here === undefined ? [] : [[here.provider, [here]]]);
	const silent = new Map<string, number>();
	for (const account of accounts) {
		if (account === here) continue;
		if (account.silent) silent.set(account.provider, (silent.get(account.provider) ?? 0) + 1);
		else groups.set(account.provider, [...(groups.get(account.provider) ?? []), account]);
	}
	const { first } = words;
	const plans = accounts.some(({ windows }) => windows.some(({ name }) => name === "week" || name === "month"));
	const advice = [words.firstLine() || (plans ? t("noneFirst") : ""), words.goneLine()].filter((line) => line !== "");
	const bars = accounts.flatMap(barsOf);
	return (
		<>
			{words.missingLine() === "" ? null : <p className={styles.quiet}>{words.missingLine()}</p>}
			{advice.map((line, at) => (
				<p className={at === 0 && first !== undefined ? styles.advice : styles.quiet} data-pc-usage-advice="" key={line}>
					{line}
				</p>
			))}
			{[...groups].map(([provider, members]) => (
				<Provider accounts={members} first={first?.account} full={full} here={here} key={provider} provider={provider} words={words} />
			))}
			{silent.size === 0 ? null : <p className={styles.quiet}>{t("silent", [...silent].map(named).join(", "))}</p>}
			{bars.length === 0 ? null : <Colours lines={bars.some((window) => words.evenOf(window) !== undefined)} words={words} />}
		</>
	);
}

/** "DeepSeek", "OpenCode Go (14)"; a label's own remark in brackets is left out. */
function named([provider, count]: readonly [string, number]): string {
	const name = provider.replace(/ \(.*\)$/, "");
	return count === 1 ? name : `${name} (${count})`;
}

type ProviderProps = Marks & { readonly provider: string; readonly accounts: readonly AccountUsage[]; readonly full: boolean };

/** From this many accounts of one provider on that wait for the same moment, they are one line. */
const SAME = 2;

/**
 * One provider's accounts: those with something left, those used up, then the keys without windows. A provider with one
 * account is that account.
 */
function Provider({ provider, accounts, full, ...marks }: ProviderProps) {
	const { t, timeOf } = marks.words;
	const several = accounts.length > 1;
	const waiting = new Map<string, AccountUsage[]>();
	for (const account of accounts) {
		const window = waitsFor(account);
		// One with a reset stands alone: it needn't wait. AND ONE WHOSE RESETS HAVE A PAGE OF THEIR OWN, because a folded
		// account is drawn as a line of words and not as a row: a used-up account is exactly the one whose page a person
		// wants, and folding it into "2 accounts used up" would take that page away when it matters most. In the sheet
		// only, where the page is drawn: the side panel has no page to keep, and folds as it always did.
		if (window === undefined || account === marks.here || account.resets?.count || (full && account.resetsPage !== undefined)) continue;
		waiting.set(timeOf(window), [...(waiting.get(timeOf(window)) ?? []), account]);
	}
	const together = [...waiting].filter(([, those]) => those.length >= SAME);
	const single = accounts.filter((account) => !together.some(([, those]) => those.includes(account)));
	const rank = (account: AccountUsage) => (account === marks.here ? 0 : account.windows.length === 0 ? 3 : waitsFor(account) === undefined ? 1 : 2);
	const ordered = [...single].sort((a, b) => rank(a) - rank(b));
	return (
		<section aria-label={provider} className={styles.provider} data-pc-usage-provider={provider}>
			{several ? (
				<h3 className={styles.title}>
					<span className={styles.name}>{t("accounts", provider, accounts.length)}</span>
				</h3>
			) : null}
			{ordered.map((account) => (
				<Account account={account} full={full} key={account.id} name={several ? account.name : account.title} {...marks} />
			))}
			{together.map(([time, those]) => (
				<div className={styles.account} data-pc-usage-together={those.length} key={time}>
					<p className={styles.usedUp}>{t("manyUsedUp", those.length, time)}</p>
					{full ? <p className={styles.names}>{those.map(({ name }) => name).join(", ")}</p> : null}
				</div>
			))}
		</section>
	);
}

type AccountProps = Marks & { readonly account: AccountUsage; readonly name: string; readonly full: boolean };

function Account({ account, name, full, here, first, words }: AccountProps) {
	const { t, windowOf, renewsOf, resetsOf, usedUp } = words;
	const { note, stale, bad, key } = account;
	const out = waitsFor(account);
	// Every window empty is one line too; a used-up week leaves the month beside it standing.
	const windows = out !== undefined && usedUpOf(account) === undefined ? [out] : rowsOf(account);
	const none = windows.length === 0;
	// That there is none is worth a line only where there is room for it.
	const resets = account.resets?.count || full ? resetsOf(account) : "";
	const said = key || (note === "" && !none) ? "" : stale !== "" || none || full ? note : "";
	return (
		<section aria-label={account.title} className={styles.account} data-pc-usage-account={account.id}>
			<h4 className={styles.head}>
				<span className={styles.name}>{full && account.plan !== "" ? `${name} · ${account.plan}` : name}</span>
				{account === here ? <span className={styles.tag}>{t("thisChat")}</span> : null}
				{account === first ? <span className={`${styles.tag} ${styles.first}`}>{t("useFirst")}</span> : null}
				<span className={styles.end}>{key ? t("apiKey") : none ? t("noNumbers") : windows.some((window) => window !== out && window.renewsIn !== undefined) ? t("renews") : ""}</span>
			</h4>
			{windows.map((window) =>
				window === out ? (
					<p className={styles.usedUp} key={window.id}>
						{usedUp(account, window)}
					</p>
				) : (
					<WindowRow full={full} key={window.id} name={windowOf(window)} renews={renewsOf(window)} window={window} words={words} />
				),
			)}
			{resets === "" ? null : (
				<p className={account.resets?.count ? styles.resets : styles.names} data-pc-usage-resets={account.resets?.count}>
					{resets}
				</p>
			)}
			{// THE PAGE IS THIS ACCOUNT'S. Several sign-ins of one provider stand side by side, and one line for all of them
			 // would open whichever browser is signed in while saying one account's address: the link belongs in its row.
			 full && account.resetsPage !== undefined ? (
				<p className={styles.resetsPage}>
					<Link data-pc-usage-resets-page="" href={account.resetsPage} rel="noreferrer" target="_blank" variant="inherit">
						{t("resetsHere")}
					</Link>
					{account.resetsAddress === undefined ? null : <span className={styles.resetsAddress} data-pc-usage-resets-address="">{` · ${account.resetsAddress}`}</span>}
				</p>
			) : null}
			{said === "" ? null : <p className={bad ? styles.bad : styles.quiet}>{said}</p>}
		</section>
	);
}

type WindowRowProps = { readonly window: UsageWindow; readonly name: string; readonly renews: string; readonly full: boolean; readonly words: Words };

function WindowRow({ window, name, renews, full, words }: WindowRowProps) {
	const { used, note } = window;
	const even = words.evenOf(window);
	return (
		<div className={styles.window}>
			<span className={styles.windowName}>{name}</span>
			{used === undefined ? (
				<span className={styles.instead}>{note}</span>
			) : (
				<>
					<div className={styles.meter}>
						<Meter.Root aria-label={name} value={used.percent}>
							<Meter.Track>
								<Meter.Indicator className={styles.bar} data-tone={used.tone} />
							</Meter.Track>
						</Meter.Root>
						{even === undefined ? null : <span aria-label={words.t("even", even)} className={styles.even} data-pc-usage-even={even} role="img" style={{ insetInlineStart: `${even}%` }} />}
					</div>
					<span className={styles.used} data-tone={used.tone}>
						{words.t("used", used.percent)}
					</span>
				</>
			)}
			<span className={styles.renews}>{renews}</span>
			{full && used !== undefined && note !== "" ? <span className={styles.note}>{note}</span> : null}
		</div>
	);
}

/** The windows of an account that get a bar. */
function barsOf(account: AccountUsage): readonly UsageWindow[] {
	const out = waitsFor(account);
	if (out !== undefined && usedUpOf(account) === undefined) return [];
	return rowsOf(account).filter((window) => window !== out && window.used !== undefined);
}

/** What the three colours mean and, when a bar has one, its line for even use: once, under the list. */
function Colours({ lines, words: { t } }: { readonly lines: boolean; readonly words: Words }) {
	return (
		<p className={styles.colours}>
			{(["under", "between", "over"] as const).map((name, at) => (
				<span className={styles.colour} key={name}>
					<span aria-hidden="true" className={styles.dot} data-tone={(["ok", "warn", "danger"] as const)[at]} />
					{t(name)}
				</span>
			))}
			{lines ? (
				<span className={styles.evenLine}>
					<span aria-hidden="true" className={styles.evenSample} />
					{t("evenLine")}
				</span>
			) : null}
		</p>
	);
}

/** A meter bent into an icon: how much of the open chat's account is used. The green dot: nearly all of it, and others have room. */
export function Ring({ latest }: { readonly latest: Latest }) {
	const { top, others } = shownOf(latest);
	const percent = top?.percent;
	return (
		<svg
			aria-hidden="true"
			className={styles.ring}
			data-tone={latest.found === undefined ? "reading" : (top?.tone ?? "none")}
			height={20}
			viewBox="0 0 20 20"
			width={20}
		>
			<circle className={styles.ringTrack} cx={10} cy={10} pathLength={100} r={7} />
			{percent === undefined || percent === 0 ? null : (
				<circle className={styles.ringFill} cx={10} cy={10} pathLength={100} r={7} strokeDasharray={`${percent} 100`} />
			)}
			{others.length === 0 ? null : <circle className={styles.ringOthers} cx={10} cy={10} data-pc-usage-others={others.length} r={2.5} />}
		</svg>
	);
}
