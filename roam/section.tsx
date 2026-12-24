// The usage in the side panel, above its bottom row: Pi Roam's own place for a plugin's section. As proposal B it has a
// line that opens and closes it; as C the ring does that (ring.tsx). Never more than a part of the panel, so the chats
// keep theirs.
import { Button } from "@earendil-works/elanor-react";
import { bool } from "@earendil-works/pi-roam/v1";
import { KeyboardArrowDownIcon, plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { Account, othersText, Ring, sentenceOf, shortLabel } from "./accounts.tsx";
import { shownOf, useLatest } from "./latest.ts";
import { LOOK } from "./look.ts";
import styles from "./usage.module.css";

/** Open or closed, per person on this device, as the panel's own folds are. */
const Open = plugin("pc.usage").pageSlot<boolean>("section", { initial: false, stored: { version: 1, schema: bool() } });

export function useOpen() {
	return usePageSlot(Open);
}

function List() {
	const latest = useLatest();
	const { found, chat } = latest;
	const { account: mine, others } = shownOf(latest);
	const said = found === undefined || found.problem !== "" ? sentenceOf(latest) : othersText(others);
	return (
		<div className={styles.list} data-pc-usage-list="">
			{said === "" ? null : <p className={styles.quiet}>{said}</p>}
			{found?.accounts.map((account) => (
				<Account account={account} here={chat !== undefined && account === mine} key={account.id} narrow />
			))}
		</div>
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
