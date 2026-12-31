// The History, under Usage: the days (7, 30, 90) or the months, what each model spent, from the chats this person may
// read on this piercloud and from nothing else. The rows come from the plugin's own table, so the sheet opens at once
// however many chats there are; the counting goes on behind it, a moment at a time, and says while it isn't done.
//
// No price is made up: a chat whose ledger carries no cost (a free model, or one no price is known for) counts its
// tokens and draws no money. A month's rows are its days summed, so the month still running shows what it has.
import { Button } from "@earendil-works/elanor-react";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { History, type HistoryCount, type HistoryRows } from "./contract.ts";
import styles from "./usage.module.css";

/** What the window is: the days of the last week, month or quarter, or the months they reach back into. */
type Choice = { readonly days: number; readonly grain: "day" | "month" };

/** The choices, in the order the buttons stand: the pi CLI's own three windows, then the months. */
const CHOICES: readonly (Choice & { readonly label: string })[] = [
	{ days: 7, grain: "day", label: "7 days" },
	{ days: 30, grain: "day", label: "30 days" },
	{ days: 90, grain: "day", label: "90 days" },
	{ days: 366, grain: "month", label: "Months" },
];

/** How often the counting goes on while the sheet is open, in milliseconds. */
const AGAIN_MS = 400;

/**
 * What a cost is, said where a cost is drawn: the provider's own list price for those tokens, as the model's price list
 * gives it. On a subscription plan that is not money taken from anyone's card, and a page that only said "$19.97" would
 * be telling a person they had spent it.
 */
const ESTIMATE = "Costs are the providers' list prices for these tokens: on a subscription plan that is not money you paid.";

export function HistoryPane() {
	const hold = useHeld(History, {}, []);
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const refused = hold.kind !== "ready" && hold.kind !== "loading";
	const { run, pending, error } = useAction();
	const [choice, setChoice] = useState<Choice>(CHOICES[1] as Choice);
	const [found, setFound] = useState<HistoryRows | undefined>(undefined);
	const [count, setCount] = useState<HistoryCount | undefined>(undefined);
	const [round, setRound] = useState(0);

	// The rows of the window: read when it changes, and once more when the counting finished.
	useEffect(() => {
		if (plain === undefined) return;
		let live = true;
		void run(async (ctx) => {
			const rows = await plain.read({ days: choice.days, grain: choice.grain }, ctx);
			if (live) setFound(rows);
			return rows;
		});
		return () => {
			live = false;
		};
	}, [plain, choice.days, choice.grain, round, run]);

	// The counting: one pass at a time while the sheet shows, until every chat is counted.
	useEffect(() => {
		if (plain === undefined) return;
		let stopped = false;
		const tick = async () => {
			while (!stopped) {
				// `run` answers a Result, never the call's own value (pi-roam's useAction): read `value` or the loop never
				// ends, and `count` holds an object with no fields, so "Still counting" could never say a number.
				const answer = await run(async (ctx) => await plain.catchUp({}, ctx));
				if (stopped) return;
				if (answer.kind === "failed") return;
				if (answer.kind === "done") {
					setCount(answer.value);
					if (answer.value.done) {
						// One more read of the window, now that every store has been read once: the days must add up to it.
						setRound((was) => was + 1);
						return;
					}
				}
				await new Promise((wake) => setTimeout(wake, AGAIN_MS));
			}
		};
		void tick();
		return () => {
			stopped = true;
		};
	}, [plain, run]);

	// Refused or failed: the app's own words for it, never a page's own guess (a denial says why it was one).
	if (refused) return <p className={styles.quiet}>{refusalOf(hold)}</p>;

	const totals = found?.totals;
	const counting = count !== undefined && !count.done;
	return (
		<div className={styles.history} data-pc-usage-history={refused ? "refused" : found === undefined ? "reading" : "ready"}>
			<div aria-label="The window" className={styles.choices} role="group">
				{CHOICES.map((one) => {
					const here = one.days === choice.days && one.grain === choice.grain;
					return (
						<Button
							aria-pressed={here}
							// Never grey while it counts: counting runs behind the page, and a button that greys every pass looks broken.
							// Only the first answer of a window is waited for, so a press can't ask for two at once.
							disabled={pending && found === undefined && !here}
							hierarchy={here ? "primary" : "secondary"}
							key={one.label}
							onClick={() => setChoice({ days: one.days, grain: one.grain })}
						>
							{one.label}
						</Button>
					);
				})}
			</div>
			{error === undefined ? null : <p className={styles.bad}>{error}</p>}
			{found === undefined ? (
				<p className={styles.quiet}>{error === undefined ? "Reading your history…" : ""}</p>
			) : found.rows.length === 0 ? (
				<p className={styles.quiet}>{counting ? "Counting your chats…" : "No spend in this window yet."}</p>
			) : (
				<>
					<p className={styles.line} data-pc-usage-history-totals="">
						<span>{plural(totals?.chats ?? 0, "chat") + " · " + tokensText(totals?.tokens ?? 0) + " tokens"}</span>
						<span>{costText(totals?.cost ?? 0)}</span>
					</p>
					{found.buckets.map((bucket) => (
						<section aria-label={bucketText(bucket.at, found.grain)} className={styles.bucket} key={bucket.at}>
							<div className={styles.bucketHead}>
								<span className={styles.bucketName}>{bucketText(bucket.at, found.grain)}</span>
								<span className={styles.foldEnd}>
									{tokensText(bucket.tokens) + (costText(bucket.cost) === "" ? "" : " · " + costText(bucket.cost))}
								</span>
							</div>
							{found.rows
								.filter((row) => row.at === bucket.at)
								.map((row) => (
									<div className={styles.historyRow} data-pc-usage-model={row.model} data-pc-usage-what={row.what} key={(row.what ?? "") + "|" + row.model}>
										<span className={styles.historyModel}>
											{row.what === undefined ? modelName(row.model) : whatText(row.what) + " · " + modelName(row.model)}
										</span>
										{row.what === undefined ? <span className={styles.historyProvider}>{providerName(row.model)}</span> : null}
										<span className={styles.foldEnd}>
											{tokensText(row.tokens) + (row.chats > 0 ? " · " + plural(row.chats, "chat") : "")}
										</span>
										<span className={styles.historyCost}>{costText(row.cost)}</span>
									</div>
								))}
						</section>
					))}
				</>
			)}
			{counting && found !== undefined && found.rows.length > 0 ? (
				<p className={styles.quiet}>Still counting your chats: these sums can grow.</p>
			) : null}
			{found !== undefined && found.rows.length > 0 && (totals?.cost ?? 0) > 0 ? (
				<p className={styles.quiet}>{ESTIMATE}</p>
			) : null}
			{found !== undefined && found.problem !== "" ? <p className={styles.quiet}>{found.problem}</p> : null}
		</div>
	);
}

/** Why the history could not be asked for: the app's own sentence, or this page's when it gave none. */
function refusalOf(hold: { readonly kind: string; readonly why?: string; readonly error?: string }): string {
	if (hold.kind === "failed") return hold.error ?? "";
	if (hold.why !== undefined && hold.why !== "") return hold.why;
	return "The history could not be asked for on this piercloud.";
}

/** "5 chats", "1 chat". */
function plural(count: number, one: string): string {
	return count === 1 ? "1 " + one : count + " " + one + "s";
}

/** Tokens as a person reads them: 41.2M, 812k, 93. */
function tokensText(tokens: number): string {
	if (tokens >= 1_000_000_000) return (tokens / 1_000_000_000).toFixed(1) + "B";
	if (tokens >= 1_000_000) return (tokens / 1_000_000).toFixed(1) + "M";
	if (tokens >= 10_000) return Math.round(tokens / 1_000) + "k";
	return String(tokens);
}

/** Money, or nothing at all: a ledger with no cost draws no price, never "$0.000". */
function costText(cost: number): string {
	if (!(cost > 0)) return "";
	if (cost >= 100) return "$" + cost.toFixed(0);
	if (cost >= 1) return "$" + cost.toFixed(2);
	return "$" + cost.toFixed(3);
}

/** What was paid for when no answer shows it. A word of a newer Pi Roam's is no reason to hide the money. */
function whatText(what: string): string {
	if (what === "warming") return "Keeping the cache warm";
	if (what === "compaction") return "Summaries of long chats";
	if (what === "tools") return "Tools";
	return "Other";
}

/** One model's key, "provider/modelId", split: the model is what a person reads, the provider stands beside it. */
function modelName(key: string): string {
	const at = key.indexOf("/");
	return at === -1 ? key : key.slice(at + 1);
}

function providerName(key: string): string {
	const at = key.indexOf("/");
	return at === -1 ? "" : key.slice(0, at);
}

/** A day or a month in the reader's own words, in UTC: the ledger's days have no time zone of their own. */
function bucketText(at: number, grain: "day" | "month"): string {
	const date = new Date(at);
	return grain === "month"
		? date.toLocaleDateString(undefined, { timeZone: "UTC", month: "long", year: "numeric" })
		: date.toLocaleDateString(undefined, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
}
