// The page half: the usage in the side panel (section.tsx), and /usage as the pi CLI has it. That one opens over
// whatever is on the screen, from the message box, from the box's / list and from the command menu, and closes with
// Escape or Back.
import { Button } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import {
	type Command,
	command,
	pageHold,
	SheetFrame,
	useAction,
	useCommand,
	useHeld,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { composerPart, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useState } from "react";
import { Account, sentenceOf } from "./accounts.tsx";
import { Usage } from "./contract.ts";
import { ChatAccount } from "./chat.tsx";
import { HistoryPane } from "./history-pane.tsx";
import { NOT_YOURS, SLASH } from "./host.ts";
import { publish, shownOf, useLatest } from "./latest.ts";
import { messages, usagePlugin } from "./plugin.ts";
import { UsageSection } from "./section.tsx";
import styles from "./usage.module.css";

/** How often the numbers are read again while the page shows. The relay asks the providers at most once a minute. */
const AGAIN_MS = 5 * 60_000;

const NAME = "usage";
const SHEET = "usage";

/**
 * Commands a plugin runs on the page when a person sends their name, by name. Pi Roam has no such registry: pc-tenant's
 * patch page-commands reads it at the send. Without the patch the command menu still opens the sheet.
 */
const COMMANDS = Symbol.for("pi.composer-commands");
type Commands = Map<string, (args: string) => void>;

const OpenUsage: Command = { id: usagePlugin.id("open"), title: messages.message("Usage") };

function UsageHold() {
	const sheet = useSheet();
	const { open } = sheet;
	const reading = useReading();
	// Which of the two the sheet shows: the accounts as they stand now, or the history of what was spent (the pi CLI's
	// own two views, /usage and its History).
	const [seen, setSeen] = useState<"now" | "history">("now");
	useCommand(OpenUsage, () => open(SHEET));
	useEffect(() => {
		const page = globalThis as { [COMMANDS]?: Commands };
		const commands = (page[COMMANDS] ??= new Map());
		const run = () => open(SHEET);
		commands.set(NAME, run);
		return () => {
			if (commands.get(NAME) === run) commands.delete(NAME);
		};
	}, [open]);
	return sheet.isOpen(SHEET) ? (
		<SheetFrame onClose={sheet.close} title={seen === "history" ? "History" : "Usage"}>
			<div aria-label="Usage" className={styles.views} role="group">
				<Button
					aria-pressed={seen === "now"}
					hierarchy={seen === "now" ? "primary" : "tertiary"}
					onClick={() => setSeen("now")}
				>
					Now
				</Button>
				<Button
					aria-pressed={seen === "history"}
					hierarchy={seen === "history" ? "primary" : "tertiary"}
					onClick={() => setSeen("history")}
				>
					History
				</Button>
			</div>
			{seen === "now" ? <Accounts {...reading} /> : <HistoryPane />}
		</SheetFrame>
	) : null;
}

type Reading = { readonly read: (fresh: boolean) => void; readonly pending: boolean; readonly error: string | undefined };

/** Reads the usage for the whole page: at the start, every few minutes while the page shows, and when it shows again. */
function useReading(): Reading {
	const hold = useHeld(Usage, {}, []);
	const usage = hold.kind === "ready" ? hold.held.plain : undefined;
	const refused = hold.kind !== "ready" && hold.kind !== "loading";
	const { run, pending, error } = useAction();
	const read = useCallback(
		(fresh: boolean) => {
			if (usage !== undefined) void run(async (ctx) => publish({ found: await usage.read({ fresh }, ctx) }));
		},
		[usage, run],
	);
	useEffect(() => publish({ allowed: !refused }), [refused]);
	useEffect(() => {
		const again = () => {
			if (document.visibilityState === "visible") read(false);
		};
		again();
		const timer = setInterval(again, AGAIN_MS);
		document.addEventListener("visibilitychange", again);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", again);
		};
	}, [read]);
	return { read, pending, error };
}

function Accounts({ read, pending, error }: Reading) {
	const latest = useLatest();
	const { allowed, found, chat } = latest;
	const mine = shownOf(latest).account;
	useEffect(() => read(false), [read]);
	if (!allowed) return <p className={styles.quiet}>{NOT_YOURS}</p>;
	return (
		<div className={styles.accounts} data-pc-usage="">
			{error === undefined ? null : <p className={styles.bad}>{error}</p>}
			{(found === undefined && error === undefined) || found?.problem ? <p className={styles.quiet}>{sentenceOf(latest)}</p> : null}
			{found?.accounts.map((account) => (
				<Account account={account} here={chat !== undefined && account === mine} key={account.id} />
			))}
			{found === undefined && error === undefined ? null : (
				<div>
					<Button disabled={pending} onClick={() => read(true)}>
						Refresh
					</Button>
				</div>
			)}
		</div>
	);
}

/** `/usage` in the message box's `/` list. The space after a pick closes the list, as Pi Roam's own `/compact ` does. */
function UsageSource({ query, report }: TextSourceProps) {
	useEffect(() => {
		const score = rankLabel(query, NAME);
		const hint = "How much of each account is used, and when it resets";
		report({ query, items: score > 0 ? [{ key: NAME, label: NAME, hint, score, insert: `/${NAME} ` }] : [], done: true });
	}, [query, report]);
	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, OpenUsage);
	pageHold(self, UsageHold);
	self.contribute(CodingRailSections, [{ slot: "body", part: usagePlugin.id("section"), order: 90, component: UsageSection }]);
	composerPart(self, { slot: "below", part: usagePlugin.id("chat-account"), component: ChatAccount });
	if (!SLASH) return;
	composerPart(self, {
		slot: "suggestions",
		part: usagePlugin.id("command"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("Usage"), source: UsageSource },
	});
});
