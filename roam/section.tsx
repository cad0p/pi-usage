// The usage in the side panel, above its bottom row: Pi Roam's own place for a plugin's section. Closed: the open chat's
// account with its windows, on two lines. Pressed: every account with every window right there, and
// never more than a part of the panel, so the chats keep theirs.
import { Button } from "@earendil-works/elanor-react";
import { bool } from "@earendil-works/pi-roam/v1";
import { KeyboardArrowDownIcon, plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { Accounts, Ring } from "./accounts.tsx";
import type { AccountUsage } from "./contract.ts";
import { type Latest, shownOf, useLatest } from "./latest.ts";
import styles from "./usage.module.css";
import { rowsOf, waitsFor } from "./windows.ts";
import { useWords, type Words } from "./words.ts";

/** Open or closed, per person on this device, as the panel's own folds are. */
const Open = plugin("pc.usage").pageSlot<boolean>("section", { initial: false, stored: { version: 1, schema: bool() } });

type FoldProps = { readonly latest: Latest; readonly words: Words; readonly open: boolean; readonly setOpen: (open: boolean) => void };

/** "5 hours 13% · Week 48% left": the window that stops this chat, and the longest one beside it. */
function windowsText(account: AccountUsage, stops: string, { t, windowOf, usedUp }: Words): string {
	const out = waitsFor(account);
	if (out !== undefined) return usedUp(account, out);
	const measured = rowsOf(account).filter(({ left }) => left !== undefined);
	const last = measured.filter(({ id }) => id !== stops).at(-1);
	const shown = measured.filter((one) => one.id === stops || one === last);
	return shown.map((one, at) => `${windowOf(one)} ${at === shown.length - 1 ? t("left", one.left?.percent ?? 0) : `${one.left?.percent ?? 0}%`}`).join(" · ");
}

function Fold({ latest, words, open, setOpen }: FoldProps) {
	const { t } = words;
	const { account, top } = shownOf(latest);
	const numbers = account === undefined ? "" : top !== undefined ? windowsText(account, top.window, words) : t(account.key ? "apiKey" : "noNumbers");
	// Two lines and never more: whose it is and what is left. What to do about it is in the list.
	const second = words.missingLine() || numbers;
	return (
		<Button aria-expanded={open} className={styles.fold} hierarchy="tertiary" onClick={() => setOpen(!open)}>
			<Ring latest={latest} />
			<span className={styles.foldText}>
				<span className={styles.foldName}>{open || account === undefined ? t("Usage") : account.title}</span>
				{open || second === "" ? null : <span className={styles.foldMore}>{second}</span>}
			</span>
			<span aria-hidden="true" className={styles.chevron}>
				<KeyboardArrowDownIcon />
			</span>
		</Button>
	);
}

export function UsageSection() {
	const latest = useLatest();
	const words = useWords(latest);
	const [open, setOpen] = usePageSlot(Open);
	if (!latest.allowed) return null;
	return (
		<div className={styles.section} data-pc-usage-section={open ? "open" : "closed"}>
			<Fold latest={latest} open={open} setOpen={setOpen} words={words} />
			{open ? (
				<div className={styles.list} data-pc-usage-list="">
					<Accounts latest={latest} words={words} />
				</div>
			) : null}
		</div>
	);
}
