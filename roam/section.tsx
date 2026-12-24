// The usage in the side panel, above its bottom row: Pi Roam's own place for a plugin's section. As proposal B it has a
// line that opens and closes it; as C the ring does that (ring.tsx). Never more than a part of the panel, so the chats
// keep theirs.
import { Button } from "@earendil-works/elanor-react";
import { arr, bool, str } from "@earendil-works/pi-roam/v1";
import { KeyboardArrowDownIcon, plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { Account, AccountLine, othersText, Ring, sentenceOf, shortLabel } from "./accounts.tsx";
import type { AccountUsage } from "./contract.ts";
import { hasRoom, shownOf, useLatest } from "./latest.ts";
import { LOOK } from "./look.ts";
import styles from "./usage.module.css";

/** Open or closed, per person on this device, as the panel's own folds are. */
const Open = plugin("pc.usage").pageSlot<boolean>("section", { initial: false, stored: { version: 1, schema: bool() } });

/** The providers whose many accounts are unfolded, kept the same way. */
const Unfolded = plugin("pc.usage").pageSlot<readonly string[]>("unfolded", { initial: [], stored: { version: 1, schema: arr(str()) } });

/** From this many accounts of one provider on, they are one line that opens. */
const MANY = 4;

export function useOpen() {
	return usePageSlot(Open);
}

function List() {
	const latest = useLatest();
	const { found, chat } = latest;
	const { account: mine, others } = shownOf(latest);
	const said = found === undefined || found.problem !== "" ? sentenceOf(latest) : othersText(others);
	const here = chat === undefined ? undefined : mine;
	// The open chat's provider first: that is the one asked about, and the list may scroll.
	const groups = new Map<string, AccountUsage[]>(here === undefined ? [] : [[here.provider, []]]);
	for (const account of found?.accounts ?? []) groups.set(account.provider, [...(groups.get(account.provider) ?? []), account]);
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
		</div>
	);
}

type ManyProps = { readonly provider: string; readonly accounts: readonly AccountUsage[]; readonly here: AccountUsage | undefined };

/** A provider with many accounts: one line that opens, the open chat's account always, the rest with the most left first. */
function Many({ provider, accounts, here }: ManyProps) {
	const [unfolded, setUnfolded] = usePageSlot(Unfolded);
	const open = unfolded.includes(provider);
	const mine = accounts.find((account) => account === here);
	const left = ({ top }: AccountUsage) => top?.percent ?? -1;
	const rest = accounts.filter((account) => account !== mine).sort((a, b) => left(b) - left(a));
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
	const { account } = shownOf(latest);
	const top = account?.top;
	const none = latest.found === undefined ? "" : "no numbers";
	return (
		<Button aria-expanded={open} className={styles.fold} hierarchy="tertiary" onClick={() => setOpen(!open)}>
			<Ring latest={latest} />
			<span className={styles.foldName}>{open || account === undefined ? "Usage" : account.title}</span>
			<span className={styles.foldEnd}>{open ? "" : top === undefined ? none : `${shortLabel(top.label)} ${top.percent}% left`}</span>
			<span aria-hidden="true" className={styles.chevron}>
				<KeyboardArrowDownIcon />
			</span>
		</Button>
	);
}

export function UsageSection() {
	const { allowed } = useLatest();
	const [open, setOpen] = useOpen();
	if (!allowed || (LOOK === "expanding" && !open)) return null;
	return (
		<div className={styles.section} data-pc-usage-section={open ? "open" : "closed"}>
			{LOOK === "section" ? <Fold open={open} setOpen={setOpen} /> : null}
			{open ? <List /> : null}
		</div>
	);
}
