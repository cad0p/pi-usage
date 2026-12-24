// The page half: /usage as the pi CLI has it. It opens over whatever is on the screen, from the message box, from the
// box's / list and from the command menu, and closes with Escape or Back.
import { Button, Meter } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { type Command, command, pageHold, SheetFrame, useAction, useCommand, useHeld, useSheet } from "@earendil-works/pi-roam/v1/web";
import { composerPart, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { type AccountUsage, Usage } from "./contract.ts";
import { messages, usagePlugin } from "./plugin.ts";
import styles from "./usage.module.css";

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
		<SheetFrame onClose={sheet.close} title="Usage">
			<Accounts />
		</SheetFrame>
	) : null;
}

function Accounts() {
	const hold = useHeld(Usage, {}, []);
	const usage = hold.kind === "ready" ? hold.held.plain : undefined;
	const [found, setFound] = useState<{ readonly accounts: readonly AccountUsage[]; readonly problem: string }>();
	const { run, pending, error } = useAction();
	useEffect(() => {
		if (usage !== undefined) void run(async (ctx) => setFound(await usage.read({ fresh: false }, ctx)));
	}, [usage, run]);
	if (hold.kind !== "ready" && hold.kind !== "loading")
		return <p className={styles.quiet}>Only the owner of this piercloud can see the usage.</p>;
	return (
		<div className={styles.accounts} data-pc-usage="">
			{error === undefined ? null : <p className={styles.bad}>{error}</p>}
			{found === undefined && error === undefined ? <p className={styles.quiet}>Reading your usage…</p> : null}
			{found?.problem ? <p className={styles.quiet}>{found.problem}</p> : null}
			{found?.accounts.map((account) => (
				<Account account={account} key={account.id} />
			))}
			{usage === undefined || (found === undefined && error === undefined) ? null : (
				<div>
					<Button disabled={pending} onClick={() => void run(async (ctx) => setFound(await usage.read({ fresh: true }, ctx)))}>
						Refresh
					</Button>
				</div>
			)}
		</div>
	);
}

function Account({ account }: { readonly account: AccountUsage }) {
	return (
		<section aria-label={account.title} className={styles.account} data-pc-usage-account={account.id}>
			<h3 className={styles.title}>{account.plan === "" ? account.title : `${account.title} · ${account.plan}`}</h3>
			{account.windows.map(({ id, label, used, text }) => (
				<div className={styles.window} key={id}>
					<div className={styles.line}>
						<span>{label}</span>
						<span>{text}</span>
					</div>
					{used === undefined ? null : (
						<Meter.Root aria-label={label} semantic={used >= 90 ? "negative" : used >= 80 ? "warning" : "neutral"} value={Math.min(100, used)}>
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
	composerPart(self, {
		slot: "suggestions",
		part: usagePlugin.id("command"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("Usage"), source: UsageSource },
	});
});
