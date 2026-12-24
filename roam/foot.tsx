// The side panel's bottom row with the usage ring in it, left of Inbox. Pi Roam gives a replacement of this row its data
// and actions and no drawn pieces, so its five controls are drawn again here, as plugins/coding/rail-foot-view.tsx does.
import { IconButton, type IconButtonProps, Sidebar, Stack, Tooltip } from "@earendil-works/elanor-react";
import { DockToRightIcon, homePath, InboxIcon, PiMark, SettingsIcon, useLinkHref, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { RailFootView } from "@earendil-works/pi-roam/v1/web/coding";
import type { ComponentProps, ReactNode } from "react";
import { Ring, sentenceOf } from "./accounts.tsx";
import styles from "./foot.module.css";
import { sheet, useLatest } from "./latest.ts";
import { LOOK } from "./look.ts";
import { messages } from "./plugin.ts";
import { List, useOpen } from "./section.tsx";

type Model = ComponentProps<typeof RailFootView>["model"];

export function Foot({ model }: { readonly model: Model }) {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	const { allowed } = useLatest();
	const [open] = useOpen();
	const { frame, settings, inbox, things } = model;
	const compact = frame.kind === "sidebar" && frame.collapsed;
	const side = compact ? "inline-end" : "top";
	const inboxButton =
		inbox === undefined ? null : (
			<FootButton
				aria-current={inbox.pressed ? "page" : undefined}
				aria-pressed={inbox.pressed}
				data-coding-inbox-entry=""
				label={inbox.label}
				onClick={inbox.toggle}
				side={side}
				tip={inbox.tip}
			>
				<span className={styles.inbox}>
					<InboxIcon />
					{inbox.waiting ? <span aria-hidden="true" className={styles.dot} data-coding-inbox-badge="" /> : null}
				</span>
			</FootButton>
		);
	const gear =
		settings === undefined ? null : (
			<FootButton
				aria-pressed={settings.pressed}
				data-coding-pi-settings={settings.pressed ? "on" : "off"}
				label={t("Settings")}
				onClick={settings.toggle}
				side={side}
			>
				<SettingsIcon />
			</FootButton>
		);
	const mark = (
		<Tooltip.Root>
			<Tooltip.Trigger render={<a aria-label={t("Home")} className={styles.mark} data-coding-pi-mark="" href={href(homePath([]))} />}>
				<PiMark size={20} />
			</Tooltip.Trigger>
			<Tip side={side} text={t("Home")} />
		</Tooltip.Root>
	);
	const usage = allowed ? <UsageButton compact={compact} side={side} /> : null;
	const turn = TURN[things.shown];
	return (
		<>
			{LOOK === "expanding" && allowed && open && !compact ? (
				<div className={styles.above} data-pc-usage-section="open">
					<List />
				</div>
			) : null}
			<Stack
				align="center"
				className={styles.foot}
				data-coding-rail-foot=""
				data-frame={compact ? "compact" : frame.kind}
				direction={compact ? "column" : "row"}
				gap="small"
			>
				{compact ? null : mark}
				{compact ? usage : null}
				{compact ? inboxButton : null}
				{compact ? gear : null}
				{frame.kind === "sidebar" ? (
					<Sidebar.Trigger
						aria-expanded={!compact}
						aria-label={t(compact ? "Expand sidebar" : "Collapse sidebar")}
						aria-pressed={undefined}
						className={styles.collapse}
						data-coding-rail-collapse=""
					>
						<DockToRightIcon aria-hidden="true" />
					</Sidebar.Trigger>
				) : null}
				{compact ? mark : null}
				{compact ? null : usage}
				{compact ? null : inboxButton}
				{compact ? null : (
					<FootButton data-coding-things-switch={things.shown} label={t(turn.label)} onClick={() => things.show(turn.next)} side="top">
						<svg aria-hidden="true" fill="currentColor" focusable="false" height={20} viewBox="0 -960 960 960" width={20}>
							<path d={turn.icon} />
						</svg>
					</FootButton>
				)}
				{compact ? null : gear}
			</Stack>
		</>
	);
}

/** The ring. Its name and its tip say the window it shows. */
function UsageButton({ compact, side }: { readonly compact: boolean; readonly side: "top" | "inline-end" }) {
	const { found } = useLatest();
	const [open, setOpen] = useOpen();
	// The narrow panel has no room for the accounts: there the ring opens the sheet.
	const expands = LOOK === "expanding" && !compact;
	return (
		<FootButton
			aria-expanded={expands ? open : undefined}
			aria-pressed={expands ? open : undefined}
			data-pc-usage-ring=""
			label={`Usage. ${sentenceOf(found)}`}
			onClick={expands ? () => setOpen(!open) : () => sheet.open()}
			side={side}
			tip={sentenceOf(found)}
		>
			<Ring found={found} />
		</FootButton>
	);
}

function FootButton({
	label,
	tip = label,
	side,
	children,
	...props
}: Omit<IconButtonProps, "children" | "density"> & {
	readonly label: string;
	readonly tip?: string;
	readonly side: "top" | "inline-end";
	readonly children: ReactNode;
}) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={<IconButton aria-label={label} density="compact" {...props} />}>{children}</Tooltip.Trigger>
			<Tip side={side} text={tip} />
		</Tooltip.Root>
	);
}

function Tip({ side, text }: { readonly side: "top" | "inline-end"; readonly text: string }) {
	return (
		<Tooltip.Portal>
			<Tooltip.Positioner side={side}>
				<Tooltip.Popup data-coding-tip="">{text}</Tooltip.Popup>
			</Tooltip.Positioner>
		</Tooltip.Portal>
	);
}

/** The things switch: what a press does, and Pi Roam's icon for what shows now (rail-things-icons.tsx). */
const TURN = {
	none: {
		next: "content",
		label: "Show content",
		icon: "M480 -216L144 -480L480 -744L816 -480ZM480 -308L698.9 -480L480 -652L261.1 -480Z",
	},
	content: {
		next: "all",
		label: "Show all things",
		icon: "M480 -312L144 -576L480 -840L816 -576ZM480 -404L698.9 -576L480 -748L261.1 -576ZM480 -120L144 -384L202 -430L480 -211.6L758 -430L816 -384Z",
	},
	all: {
		next: "none",
		label: "Hide things",
		icon: "M480 -394L180 -630L480 -866L780 -630ZM480 -486L663.1 -630L480 -774L296.9 -630ZM480 -244L180 -480L238 -526L480 -335.6L722 -526L780 -480ZM480 -94L180 -330L238 -376L480 -185.6L722 -376L780 -330Z",
	},
} as const;
