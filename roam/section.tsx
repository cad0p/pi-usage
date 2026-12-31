// The usage in the side panel, above its bottom row. Closed: the open chat's account with its windows, on two lines.
// Pressed: every account with every window right there. Pi Roam gives a plugin's section one place, inside the panel's one
// scroller; there the chats and the accounts would share a scrollbar. So the section stands right after that scroller, in
// the same column: two scrollers, each with its own bar, and the edge between them can be dragged (section-height.ts).
import { Button, ScrollArea } from "@earendil-works/elanor-react";
import { bool } from "@earendil-works/pi-roam/v1";
import { KeyboardArrowDownIcon, plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Accounts, Ring } from "./accounts.tsx";
import type { AccountUsage } from "./contract.ts";
import { type Latest, shownOf, useLatest } from "./latest.ts";
import { useSectionHeight } from "./section-height.ts";
import styles from "./usage.module.css";
import { rowsOf, waitsFor } from "./windows.ts";
import { useWords, type Words } from "./words.ts";

/** Open or closed, per person on this device, as the panel's own folds are. */
const Open = plugin("pc.usage").pageSlot<boolean>("section", { initial: false, stored: { version: 1, schema: bool() } });

type FoldProps = { readonly latest: Latest; readonly words: Words; readonly open: boolean; readonly setOpen: (open: boolean) => void };

/** "5 hours 87% · Week 52% used": the window that stops this chat, and the longest one beside it. */
function windowsText(account: AccountUsage, stops: string, { t, windowOf, usedUp }: Words): string {
	const out = waitsFor(account);
	if (out !== undefined) return usedUp(account, out);
	const measured = rowsOf(account).filter(({ used }) => used !== undefined);
	const last = measured.filter(({ id }) => id !== stops).at(-1);
	const shown = measured.filter((one) => one.id === stops || one === last);
	return shown.map((one, at) => `${windowOf(one)} ${t(at === shown.length - 1 ? "used" : "percent", one.used?.percent ?? 0)}`).join(" · ");
}

function Fold({ latest, words, open, setOpen }: FoldProps) {
	const { t } = words;
	const { account, top } = shownOf(latest);
	const numbers = account === undefined ? "" : top !== undefined ? windowsText(account, top.window, words) : t(account.key ? "apiKey" : "noNumbers");
	// Two lines and never more: whose it is and how much is used. What to do about it is in the list.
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

/**
 * The section's place: an element of ours right after the panel's scroller. "here" (where Pi Roam put the section, under
 * the last chat) when a later Pi Roam has no such scroller. `marker` stands in the panel until the place is known.
 */
function usePlace() {
	const marker = useRef<HTMLSpanElement>(null);
	const [place, setPlace] = useState<HTMLElement | "here" | undefined>(undefined);
	useLayoutEffect(() => {
		const scroller = marker.current?.closest<HTMLElement>("[data-coding-rail-scroll]") ?? null;
		// The desktop's scroller is in a box with the bar Elanor draws for it; the phone drawer's stands alone.
		const box = scroller?.closest("[data-coding-sidebar]") ? scroller.parentElement : scroller;
		if (box === null) {
			setPlace("here");
			return;
		}
		const made = document.createElement("div");
		made.className = styles.place ?? "";
		box.after(made);
		setPlace(made);
		return () => {
			made.remove();
			setPlace(undefined);
		};
	}, []);
	return { marker, place };
}

export function UsageSection() {
	const latest = useLatest();
	return latest.allowed ? <Placed latest={latest} /> : null;
}

function Placed({ latest }: { readonly latest: Latest }) {
	const { marker, place } = usePlace();
	if (place === undefined) return <span hidden ref={marker} />;
	const section = <Section latest={latest} />;
	return place === "here" ? section : createPortal(section, place);
}

function Section({ latest }: { readonly latest: Latest }) {
	const words = useWords(latest);
	const [open, setOpen] = usePageSlot(Open);
	const { height, share, setSection, edge, row, onKeyDown } = useSectionHeight(open);
	return (
		<div
			className={styles.section}
			data-pc-usage-section={open ? "open" : "closed"}
			ref={setSection}
			style={height === undefined ? undefined : ({ "--usage-height": `${height}px` } as CSSProperties)}
		>
			{/* The whole row drags, not only its edge: a finger needs the room, and a press on Usage stays a press. In the
			    phone's drawer the drag is ours, not the swipe that closes it. */}
			<div className={styles.top} data-base-ui-swipe-ignore={open ? "" : undefined} {...row}>
				{open ? (
					// biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA pattern for a splitter; <hr> takes no focus.
					<div
						aria-label={words.t("resize")}
						aria-orientation="horizontal"
						aria-valuemax={100}
						aria-valuemin={0}
						aria-valuenow={share}
						className={styles.edge}
						data-pc-usage-edge=""
						onKeyDown={onKeyDown}
						ref={edge}
						role="separator"
						tabIndex={0}
					/>
				) : null}
				<Fold latest={latest} open={open} setOpen={setOpen} words={words} />
			</div>
			{open ? (
				<ScrollArea.Root className={styles.scroll}>
					<ScrollArea.Viewport aria-label={words.t("Usage")} className={styles.list} data-pc-usage-list="">
						<Accounts latest={latest} words={words} />
					</ScrollArea.Viewport>
					<ScrollArea.Scrollbar visibility="scrolling">
						<ScrollArea.Thumb />
					</ScrollArea.Scrollbar>
				</ScrollArea.Root>
			) : null}
		</div>
	);
}
