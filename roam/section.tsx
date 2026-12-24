// The usage in the side panel, above its bottom row. Closed: one line with the window closest to its limit. Open: every
// account's windows, drawn as in the sheet, and never more than a part of the panel, so the chats keep theirs.
import { Button } from "@earendil-works/elanor-react";
import { bool } from "@earendil-works/pi-roam/v1";
import { KeyboardArrowDownIcon, plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { Account, Ring, sentenceOf, shortLabel } from "./accounts.tsx";
import { useLatest } from "./latest.ts";
import styles from "./usage.module.css";

/** Open or closed, per person on this device, as the panel's own folds are. */
const Open = plugin("pc.usage").pageSlot<boolean>("section", { initial: false, stored: { version: 1, schema: bool() } });

export function useOpen() {
	return usePageSlot(Open);
}

export function List() {
	const { found } = useLatest();
	return (
		<div className={styles.list} data-pc-usage-list="">
			{found === undefined || found.problem !== "" ? <p className={styles.quiet}>{sentenceOf(found)}</p> : null}
			{found?.accounts.map((account) => (
				<Account account={account} key={account.id} narrow />
			))}
		</div>
	);
}

/** The line that opens and closes, and the list. */
export function UsageSection() {
	const { allowed, found } = useLatest();
	const [open, setOpen] = useOpen();
	if (!allowed) return null;
	const top = found?.tightest;
	return (
		<div className={styles.section} data-pc-usage-section={open ? "open" : "closed"}>
			<Button aria-expanded={open} className={styles.fold} hierarchy="tertiary" onClick={() => setOpen(!open)} title={sentenceOf(found)}>
				<Ring found={found} />
				<span className={styles.foldName}>{open || top === undefined ? "Usage" : top.account}</span>
				<span className={styles.foldEnd}>
					{open ? "" : top === undefined ? (found === undefined ? "" : "no numbers") : `${shortLabel(top.label)} ${top.used}%`}
				</span>
				<span aria-hidden="true" className={styles.chevron}>
					<KeyboardArrowDownIcon />
				</span>
			</Button>
			{open ? <List /> : null}
		</div>
	);
}
