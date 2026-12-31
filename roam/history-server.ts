// The history on the server: the History remote the page calls, and the reading that fills the store's table.
//
// WHERE EACH FACT COMES FROM, and nothing else:
// - the answers: each session's own store, on disk (`<dataDir>/workers/<session>/store.sqlite`), read READ-ONLY and FORWARD
//   from the store's mark — the past once, then every answer made since (history-pass.ts, which says why the files and
//   not a conversation: a conversation view starts that chat's worker, ~127 MB each, and counting must never wake a chat);
// - what a chat spent without an answer (keeping the cache warm, a summary, a model a tool asked): the same store file has it
//   by day, reason and model, written with the ledger itself; what only the ledger knows has no day, and is said as a sum;
// - the person an answer belongs to: the input entry's own `author`, never whoever opens the page — two people in one
//   shared chat are not both charged, and a chat no person has written in belongs to nobody and shows to nobody;
// - the window: this person's rows, and only theirs.
//
// Nothing here asks the access decider, and nothing here asks a chat anything: the page opens at once however many chats a
// Pi has, and the counting behind it costs file reads.
import { allow, constant, type Context, type FacetHost, type PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { History } from "./contract.ts";
import { type AnswerSeenRow, restOf, rowsOf } from "./history.ts";
import { readStore } from "./history-pass.ts";
import { type BesideRow, type WalkedRow, HistoryStore, serveHistoryStore } from "./history-store.ts";
import { bucketAfter, bucketOf, windowStart } from "./lib/src/pc/history-rows.js";

/** How long one pass goes on reading stores, in milliseconds (the reads are synchronous): one store at least, then until this is up. */
const PASS_MS = 100;

/** How long a store that was just read is left alone, so a chat that never stops writing can't keep a page counting. */
const REST_MS = 10_000;

/** How long a store that couldn't be read is left alone: it's tried again later and never holds up the others. */
const FAILED_MS = 60_000;

/** When a store was last tried, what its files looked like just before, and whether there's something left to read in it. */
type Tried = { readonly at: number; readonly stamp: string; readonly state: "read" | "more" | "failed" };

/** What this server tried, by the store's file: after a restart every store is looked at once more, from its mark on. */
const tried = new Map<string, Tried>();

/** The most rows a window reads out of one table (a bucket's chats are counted from them, so a huge one is short). */
const ROWS_MAX = 20_000;

/** Everyone signed in reads their own history: the chats decide what it holds, never this. */
const ANY = allow({});

/** What this page says of itself under the rows: always, in plain words, so a short sum never looks like a whole one. */
const NOBODY = "This page shows a person their own chats: sign in as yourself to see them.";

/** What this page says of itself under the rows: always, in plain words, so a short sum never looks like a whole one. */
const LIMITS = "Every answer counts on its own day, sub-agents included.";

/** Money whose day nobody noted: said once, beside the sums and never in them. */
const undated = (cost: number) =>
	`Another $${cost.toFixed(2)} went to keeping the cache warm and other work without an answer. Its days aren't known, so it isn't in the sums above.`;

/**
 * The session stores of this Pi, by the session each folder is named after (Pi Roam's own layout,
 * `src/migrate/migrate.ts:160`): what the past pass reads. None when this Pi has no workers folder yet.
 */
async function storesOf(dataDir: string): Promise<string[]> {
	try {
		const found = await readdir(join(dataDir, "workers"), { withFileTypes: true });
		return found.filter((one) => one.isDirectory()).map((one) => one.name).sort();
	} catch {
		return [];
	}
}

/** What a store's files look like now (SQLite writes to the -wal file first): the same words mean nothing was written since. */
async function stampOf(file: string): Promise<string> {
	const parts = await Promise.all(
		[file, `${file}-wal`].map((one) =>
			stat(one).then(
				(found) => `${found.mtimeMs}:${found.size}`,
				() => "none",
			),
		),
	);
	return parts.join("|");
}

/** Whether a store has to be read now: never tried, not read to its end, or written since and left alone long enough. */
function isDue(last: Tried | undefined, stamp: string, now: number): boolean {
	if (last === undefined || last.state === "more") return true;
	if (last.state === "failed") return now - last.at >= FAILED_MS;
	return stamp !== last.stamp && now - last.at >= REST_MS;
}

/** Serves the history's store and the `History` remote: no selection, because no chat is ever opened here. */
export function serveHistory(host: FacetHost<PiRoamPrincipal>): void {
	serveHistoryStore(host);
	host.serve(
		History,
		(_params, principal, _admitted, self) => {
			const store = self.get(HistoryStore, {});
			// Where this Pi keeps its chats' own stores: Pi Roam's data directory, the one its server was started with.
			const dataDir = self.registry(ServerRuntime).value.dataDir;
			// Whose rows these are: the person signed in (a page of their own), never a row of someone else's. A caller that is no
			// person (a worker, the server) is nobody: "" is the bucket of chats no person has written in, which shows to nobody.
			const person = principal.kind === "person" ? String(principal.person) : undefined;

			/** What of `session`'s ledgers, `ledger` in all, neither an answer nor a dated spend accounts for. */
			const restIn = async (session: SessionId, ledger: number, besides: number, ctx: Context): Promise<number> => {
				let answers = 0;
				let after: string | undefined;
				do {
					const page = await store.answers.ofChat.page({ session }, 1_000, ctx, after === undefined ? {} : { after });
					for (const row of page.items as readonly AnswerSeenRow[]) answers += row.cost;
					after = page.next;
				} while (after !== undefined);
				return restOf(ledger, answers + besides);
			};

			/**
			 * Reads what is new in the session stores, for PASS_MS per call, and answers whether nothing is left to read: the past
			 * once, and after that every answer made since — through the FILES and never through a conversation, so no chat is ever
			 * woken by counting (history-pass.ts says why that matters: one wake is ~127 MB).
			 *
			 * Every store gets its turn: the one tried longest ago comes first, a store that can't be read waits FAILED_MS, and one
			 * without a word in it is done once it was looked at.
			 */
			const walk = async (ctx): Promise<boolean> => {
				const marks = new Map(
					((await store.walked.all.page({}, ROWS_MAX, ctx)).items as readonly WalkedRow[]).map((row) => [row.store, row]),
				);
				const now = Date.now();
				const all = await Promise.all(
					(await storesOf(dataDir)).map(async (session) => {
						const file = join(dataDir, "workers", session, "store.sqlite");
						// Taken BEFORE the read: what a chat writes meanwhile changes it, and the store is read again.
						return { session, file, stamp: await stampOf(file) };
					}),
				);
				const due = all
					.filter((one) => isDue(tried.get(one.file), one.stamp, now))
					.sort((one, other) => (tried.get(one.file)?.at ?? 0) - (tried.get(other.file)?.at ?? 0));
				let more = false;
				let at = 0;
				for (; at < due.length && (at === 0 || Date.now() - now < PASS_MS); at += 1) {
					const { session, file, stamp } = due[at] as (typeof due)[number];
					const mark = marks.get(session);
					const gone = readStore(file, { after: mark?.upTo ?? 0, who: mark?.who ?? "" });
					let state: Tried["state"] = gone === undefined ? "failed" : gone.more ? "more" : "read";
					if (gone !== undefined) {
						try {
							if (gone.upTo > (mark?.upTo ?? 0)) {
								await store.add({ session: session as SessionId, rows: gone.answers }, ctx);
								await store.walkedTo({ store: session, upTo: gone.upTo, who: gone.who }, ctx);
							}
							// A refresh leaves no entry, so these are looked at after every read to the end, not only after a new entry.
							if (gone.besides.length > 0) await store.addBesides({ session: session as SessionId, who: gone.who, rows: gone.besides }, ctx);
							if (gone.ledger !== undefined) {
								const dated = gone.besides.reduce((sum, { cost }) => sum + cost, 0);
								await store.restIs({ store: session, rest: await restIn(session as SessionId, gone.ledger, dated, ctx) }, ctx);
							}
						} catch {
							state = "failed";
						}
					}
					tried.set(file, { at: Date.now(), stamp, state });
					if (state === "more") more = true;
				}
				return !more && at >= due.length;
			};

			return {
				read: async ({ days, grain }, ctx) => {
					const now = Date.now();
					const from = windowStart(grain, days, now);
					const to = bucketAfter(grain, bucketOf(grain, now));
					// A named query read at call time: `page` (a `self.list` is the factory's own, declared while it builds).
					if (person === undefined) return { grain, from, to, buckets: [], rows: [], totals: { tokens: 0, cost: 0, chats: 0 }, problem: NOBODY };
					const rows = (await store.answers.between.page({ person, from, to }, ROWS_MAX, ctx)).items as readonly AnswerSeenRow[];
					const besides = (await store.besides.between.page({ person, from, to }, ROWS_MAX, ctx)).items as readonly BesideRow[];
					const walked = (await store.walked.all.page({}, ROWS_MAX, ctx)).items as readonly WalkedRow[];
					const rest = walked.reduce((sum, row) => (row.who === person ? sum + row.rest : sum), 0);
					return {
						grain,
						from,
						to,
						...rowsOf(rows, { from, to, grain }, besides),
						problem: rest < 0.005 ? LIMITS : `${LIMITS} ${undated(rest)}`,
					};
				},
				// Only whether it's finished: how many chats this Pi has, and whose, is not for everyone who may open the page.
				catchUp: async (_none: Record<string, never>, ctx) => ({ done: await walk(ctx) }),
			};
		},
		{ admit: () => constant(ANY) },
	);
}
