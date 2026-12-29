// The history on the server: the History remote the page calls, and the reading that fills the store's table.
//
// WHERE EACH FACT COMES FROM, and nothing else:
// - the answers: each session's own store, on disk (`<dataDir>/workers/<session>/store.sqlite`), read READ-ONLY and FORWARD
//   from the store's mark — the past once, then every answer made since (history-pass.ts, which says why the files and
//   not a conversation: a conversation view starts that chat's worker, ~127 MB each, and counting must never wake a chat);
// - the person an answer belongs to: the input entry's own `author`, never whoever opens the page — two people in one
//   shared chat are not both charged, and a chat no person has written in belongs to nobody and shows to nobody;
// - the window: this person's rows, and only theirs.
//
// Nothing here asks the access decider, and nothing here asks a chat anything: the page opens at once however many chats a
// Pi has, and the counting behind it costs file reads.
import { allow, constant, type FacetHost, type PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { History } from "./contract.ts";
import { type AnswerSeenRow, rowsOf } from "./history.ts";
import { readStore } from "./history-pass.ts";
import { type WalkedRow, HistoryStore, serveHistoryStore } from "./history-store.ts";
import { bucketAfter, bucketOf, windowStart } from "./lib/src/pc/history-rows.js";

/** How many session stores one pass reads: a few at a time, so a page opened on a Pi with hundreds of chats answers at once. */
const STORES_PER_PASS = 4;

/** The most rows a window reads out of one table (a bucket's chats are counted from them, so a huge one is short). */
const ROWS_MAX = 20_000;

/** Everyone signed in reads their own history: the chats decide what it holds, never this. */
const ANY = allow({});

/** What this page says of itself under the rows: always, in plain words, so a short sum never looks like a whole one. */
const NOBODY = "This page shows a person their own chats: sign in as yourself to see them.";

/** What this page says of itself under the rows: always, in plain words, so a short sum never looks like a whole one. */
const LIMITS = "Every answer counts on its own day, sub-agents included.";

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

			/**
			 * Reads what is new in every session store, a few per call: the past once, and after that every answer made since
			 * the last call — through the FILES and never through a conversation, so no chat is ever woken by counting
			 * (history-pass.ts says why that matters: one wake is ~127 MB and a chat a person is not in must stay asleep).
			 *
			 * A store whose file is locked or unreadable now is left unmarked and tried again next call; one already marked is
			 * read from its mark on, so a chat with a thousand answers is paid for once and every later answer is one row more.
			 */
			const walk = async (ctx): Promise<{ stores: number; open: readonly string[]; nameless: number }> => {
				const stores = await storesOf(dataDir);
				const marks = new Map(
					((await store.walked.all.page({}, ROWS_MAX, ctx)).items as readonly WalkedRow[]).map((row) => [row.store, row]),
				);
				// The stores that are new come first (the past), then the ones that may have answered since: a page opened on a
				// Pi with years of chats shows something at once and fills the rest in behind it.
				const order = stores
					.filter((one) => !marks.has(one))
					.concat(stores.filter((one) => marks.has(one)));
				let read = 0;
				let nameless = 0;
				for (const session of order.slice(0, STORES_PER_PASS)) {
					const mark = marks.get(session);
					const gone = readStore(join(dataDir, "workers", session, "store.sqlite"), { after: mark?.upTo ?? 0, who: mark?.who ?? "" });
					// A store a chat is writing now, or one that has answered nothing since its mark: nothing to book, nothing marked.
					if (gone === undefined || (gone.answers.length === 0 && gone.upTo === (mark?.upTo ?? 0) && gone.who === (mark?.who ?? ""))) continue;
					try {
						await store.add({ session: session as SessionId, rows: gone.answers }, ctx);
						await store.walkedTo({ store: session, upTo: gone.upTo, who: gone.who }, ctx);
					} catch {
						continue;
					}
					read += 1;
					if (gone.answers.some((one) => one.person === "")) nameless += 1;
				}
				// `open`: the stores NOT read once yet, by their own names: a caller counts a set, never a difference of two
				// numbers (a mark left behind by a session that is gone would cancel an unread one).
				return { stores: stores.length, open: stores.filter((one) => !marks.has(one)), nameless };
			};

			return {
				read: async ({ days, grain }, ctx) => {
					const now = Date.now();
					const from = windowStart(grain, days, now);
					const to = bucketAfter(grain, bucketOf(grain, now));
					// A named query read at call time: `page` (a `self.list` is the factory's own, declared while it builds).
					if (person === undefined) return { grain, from, to, buckets: [], rows: [], totals: { tokens: 0, cost: 0, chats: 0 }, problem: NOBODY };
					const rows = (await store.answers.between.page({ person, from, to }, ROWS_MAX, ctx)).items as readonly AnswerSeenRow[];
					return { grain, from, to, ...rowsOf(rows, { from, to, grain }), problem: LIMITS };
				},
				catchUp: async (_none: Record<string, never>, ctx) => {
					const walked = await walk(ctx);
					const marks = (await store.walked.all.page({}, ROWS_MAX, ctx)).items as readonly WalkedRow[];
					// A SET, not a count: a mark left behind by a session that is gone must not cancel an unread store.
					const read = new Set(marks.map((row) => row.store));
					const left = walked.open.filter((one) => !read.has(one)).length;
					const lines = [left === 0 ? "" : `Reading the chats' own stores: ${walked.stores - left} of ${walked.stores}.`];
					if (walked.nameless > 0) {
						lines.push(`${walked.nameless} of these chats were written in by nobody a page can name: their answers are in no one's rows.`);
					}
					return {
						counted: walked.stores - left,
						chats: walked.stores,
						done: left === 0,
						problem: lines.filter((line) => line !== "").join(" "),
					};
				},
			};
		},
		{ admit: () => constant(ANY) },
	);
}
