// The usage in the side panel, above its bottom row: Pi Roam's own place for a plugin's section. Closed, one line: the
// open chat's account and its window closest to the limit. Pressed, every account right there, and never more than a part
// of the panel, so the chats keep theirs.
import { Button } from "@earendil-works/elanor-react";
import { arr, bool, str } from "@earendil-works/pi-roam/v1";
import { KeyboardArrowDownIcon, plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { Account, AccountLine, othersText, Ring, sentenceOf, shortLabel } from "./accounts.tsx";
import type { AccountUsage } from "./contract.ts";
import { hasRoom, shownOf, useLatest } from "./latest.ts";
import styles from "./usage.module.css";

/** Open or closed, per person on this device, as the panel's own folds are. */
const Open = plugin("pc.usage").pageSlot<boolean>("section", { initial: false, stored: { version: 1, schema: bool() } });

/** The providers whose many accounts are unfolded, kept the same way. */
const Unfolded = plugin("pc.usage").pageSlot<readonly string[]>("unfolded", { initial: [], stored: { version: 1, schema: arr(str()) } });

/** From this many accounts of one provider on, they are one line that opens. */
const MANY = 4;

function List() {
	const latest = useLatest();
	const { found, chat } = latest;
	const { account: mine, others } = shownOf(latest);
	const said = found === undefined || found.problem !== "" || mine === undefined ? sentenceOf(latest) : othersText(others);
	const here = chat === undefined ? undefined : mine;
	// The open chat's provider first: that is the one asked about, and the list may scroll.
	const groups = new Map<string, AccountUsage[]>(here === undefined ? [] : [[here.provider, []]]);
	const silent = new Map<string, number>();
	for (const account of found?.accounts ?? []) {
		if (account.silent && account !== here) silent.set(account.provider, (silent.get(account.provider) ?? 0) + 1);
		else groups.set(account.provider, [...(groups.get(account.provider) ?? []), account]);
	}
	return (
		<div className={styles.list} data-pc-usage-list="">
			{said === "" ? null : <p className={styles.quiet}>{said}</p>}
			{[...groups].map(([provider, accounts]) =>
				accounts.length < MANY ? (
					accounts.map((account) => <Account account={account} here={account === here} key={account.id} narrow />)
				) : (
					<Many accounts={accounts} here={here} key={provider} provider={provider} />
				),
			)}
			{silent.size === 0 ? null : <p className={styles.quiet}>{`No usage reported by ${[...silent].map(named).join(", ")}.`}</p>}
		</div>
	);
}

/** "DeepSeek", "OpenCode Go (14)"; a label's own remark in brackets is the sheet's. */
function named([provider, count]: readonly [string, number]): string {
	const name = provider.replace(/ \(.*\)$/, "");
	return count === 1 ? name : `${name} (${count})`;
}

type ManyProps = { readonly provider: string; readonly accounts: readonly AccountUsage[]; readonly here: AccountUsage | undefined };

/** A provider with many accounts: one line that opens, the open chat's account always, the rest in the pi CLI's order. */
function Many({ provider, accounts, here }: ManyProps) {
	const [unfolded, setUnfolded] = usePageSlot(Unfolded);
	const open = unfolded.includes(provider);
	const mine = accounts.find((account) => account === here);
	const rest = accounts.filter((account) => account !== mine);
	const room = accounts.filter(hasRoom).length;
	return (
		<section aria-label={provider} className={styles.many} data-pc-usage-many={provider}>
			<Button
				aria-expanded={open}
				className={`${styles.fold} ${styles.manyFold}`}
				hierarchy="tertiary"
				onClick={() => setUnfolded(open ? unfolded.filter((one) => one !== provider) : [...unfolded, provider])}
			>
				<span className={styles.foldName}>{`${provider} · ${accounts.length} accounts`}</span>
				<span className={styles.foldEnd}>{room === 0 ? "none has room" : room === 1 ? "1 has room" : `${room} have room`}</span>
				<span aria-hidden="true" className={styles.chevron}>
					<KeyboardArrowDownIcon />
				</span>
			</Button>
			{mine === undefined ? null : <Account account={mine} here narrow />}
			{open ? rest.map((account) => <AccountLine account={account} key={account.id} />) : null}
		</section>
	);
}

function Fold({ open, setOpen }: { readonly open: boolean; readonly setOpen: (open: boolean) => void }) {
	const latest = useLatest();
	const { account, top, others } = shownOf(latest);
	const none = account === undefined ? "" : "no numbers";
	// Said in words, not only by the ring: whose usage is unknown, or that this account is nearly used up and others aren't.
	const beside = [account?.stale ?? "", othersText(others)].filter((part) => part !== "").join(" ");
	const more = open || latest.found === undefined ? "" : account === undefined ? sentenceOf(latest) : beside;
	return (
		<Button aria-expanded={open} className={styles.fold} hierarchy="tertiary" onClick={() => setOpen(!open)}>
			<Ring latest={latest} />
			<span className={styles.foldText}>
				<span className={styles.foldName}>{open || account === undefined ? "Usage" : account.title}</span>
				<span className={styles.foldEnd}>{open ? "" : top === undefined ? none : `${shortLabel(top.label)} ${top.percent}% left`}</span>
				{more === "" ? null : <span className={styles.foldMore}>{more}</span>}
			</span>
			<span aria-hidden="true" className={styles.chevron}>
				<KeyboardArrowDownIcon />
			</span>
		</Button>
	);
}

export function UsageSection() {
	const { allowed } = useLatest();
	const [open, setOpen] = usePageSlot(Open);
	if (!allowed) return null;
	return (
		<div className={styles.section} data-pc-usage-section={open ? "open" : "closed"}>
			<Fold open={open} setOpen={setOpen} />
			{open ? <List /> : null}
		</div>
	);
}
