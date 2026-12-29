// The history on the server: the History remote the page calls, and the reading that fills the store's table.
//
// WHERE EACH FACT COMES FROM, and nothing else:
// - the reader's chats: the sessions plugin's own list, held as the caller (`SelectionList` over `Chats`), so Roam's own
//   answer decides what a person sees (a member sees their own chats and no one else's);
// - a chat's last activity and its main conversation: the World's row facts (`Things.factsOf`), which cost no worker;
// - every answer of that chat: the entries the worker half wrote into the chat's MAIN conversation (history-worker.ts,
//   kind `pc.usage.answer`), read FORWARD from the chat's read mark — so a chat is paid for once, and an answer made by any
//   agent below it is in the same place as the chat's own.
//
// A row is booked under the person who reads them (`person`), which is what makes one person's page show one person's
// chats and no one else's.
//
// The tables and the booking are the store's (history-store.ts): persisted data belongs to a `local` with empty params.
import {
	allow,
	constant,
	type FacetHost,
	type PiRoamPrincipal,
	PI_WORKSPACE,
	SelectionList,
	SessionId,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { serveSelections, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { History } from "./contract.ts";
import { ANSWER_ENTRY, type AnswerData } from "./history-answers.ts";
import { type AnswerSeenRow, rowsOf } from "./history.ts";
import { readStore } from "./history-pass.ts";
import { type AnswerSpentRow, type ReadRow, type WalkedRow, HistoryStore, serveHistoryStore } from "./history-store.ts";
import { bucketAfter, bucketOf, windowStart } from "./lib/src/pc/history-rows.js";
import { usagePlugin } from "./plugin.ts";

/** Every session, in id order: what this plugin walks, held as the caller, so Roam's own answer filters it. */
const Chats = usagePlugin.selection("chats", { kinds: [SessionWorkspace], depth: "everything", sort: [] });

/** This page's own window on that list (a list has a window only while someone holds it). */
const SCREEN = usagePlugin.id("history");

/** How many chats one pass counts when the page names none. */
const PASS = 8;

/** How many sessions one pass walks at most in the list, and how many windows: a cap that says so when it is hit. */
const WALKED = 4000;
const WINDOWS = 200;

/** How many entries are read at a time (the most the conversation view answers), and how many pages one chat may take. */
const PAGE = 100;
const PAGES = 8;

/** How many session stores one pass reads: a few at a time, so a page opened on a Pi with hundreds of chats answers at once. */
const STORES_PER_PASS = 4;

/** The most rows a window reads out of one table (a bucket's chats are counted from them, so a huge one is short). */
const ROWS_MAX = 20_000;

/** Everyone signed in reads their own history: the chats decide what it holds, never this. */
const ANY = allow({});

/** What this page says of itself under the rows: always, in plain words, so a short sum never looks like a whole one. */
const LIMITS = "Every answer counts on its own day, sub-agents included. A chat that answered before this page arrived is counted once, by the pass over its own store.";

/** A chat a pass may count: its own session, its last activity, its main conversation. */
type Chat = { readonly session: SessionId; readonly at: number; readonly conversation: string };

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

/** An entry as the conversation view answers it: Durable's, narrowed to what a row is read from. */
type Stored = { readonly id: unknown; readonly kind: string; readonly data?: unknown };

/** One chat's key in the read marks: a chat is one session, and its answers live in its main conversation. */
const markOf = (chat: { readonly session: string; readonly conversation: string }) => chat.session + "|" + chat.conversation;

/** Serves the history's selection, its store and the `History` remote. */
export function serveHistory(host: FacetHost<PiRoamPrincipal>): void {
	serveSelections(host, [Chats]);
	serveHistoryStore(host);
	host.serve(
		History,
		(_params, principal, _admitted, self) => {
			const store = self.get(HistoryStore, {});
			const things = self.get(Things, {});
			// Where this Pi keeps its chats' own stores: Pi Roam's data directory, the one its server was started with.
			const dataDir = self.registry(ServerRuntime).value.dataDir;
			// Whose rows these are: the person signed in (a page of their own), never a row of someone else's.
			const person = principal.kind === "person" ? String(principal.person) : "";

			/**
			 * The chats this caller may read, with their last activity and main conversation: no worker is asked here. Every
			 * window of the list, so a person's older chats are counted too; `capped` when the walk stopped at its cap, so
			 * the page can say so instead of answering a sum that is quietly short.
			 */
			const chatsOf = async (ctx): Promise<{ chats: Chat[]; walked: number; capped: boolean }> => {
				const held = await ctx.get(SelectionList, { screen: SCREEN, selection: Chats.name, workspace: PI_WORKSPACE });
				const list = await held.list.watch(ctx);
				const sessions: WorkspaceId[] = [];
				let capped = false;
				try {
					for (let windows = 0; ; windows += 1) {
						for (const { row } of list.value.rows) sessions.push(row as WorkspaceId);
						if (!list.value.moreAfter) break;
						if (sessions.length >= WALKED || windows >= WINDOWS) {
							capped = true;
							break;
						}
						await held.more(ctx);
					}
				} finally {
					await list.stop();
				}
				const ids = sessions.map((row) => sessionOf(row));
				if (ids.length === 0) return { chats: [], walked: 0, capped: false };
				const facts = await things.factsOf({ rows: ids }, ctx);
				const known = new Map(facts.map((one) => [String(one.row), one]));
				// A session whose row summary names no main conversation is read at Durable's root ("1", where a session's main
				// starts): a chat with answers must not vanish from the sum because a report has not landed since a restart.
				const chats = ids.flatMap((session) => {
					const fact = known.get(String(session));
					const main = (fact?.summary as { main?: string } | null | undefined)?.main ?? ROOT_MAIN;
					const at = fact?.touchedAt ?? 0;
					return [{ session, at, conversation: main }];
				});
				return { chats, walked: chats.length, capped };
			};

			/**
			 * Books the answers of chat `chat` that are not stored yet: the `pc.usage.answer` entries of its main conversation
			 * after the chat's read mark, oldest first, at most `PAGES` pages of `PAGE`. The mark moves past every entry read,
			 * also the ones that are no answer, so the second pass starts where the first stopped. A chat whose view has not
			 * arrived is left for the next pass: nothing is booked that was not read.
			 */
			const book = async (chat: Chat, mark: number, ctx): Promise<{ answers: number; nameless: number }> => {
				const held = await ctx.get(AgentConversation, { session: chat.session, conversation: chat.conversation });
				const rows: AnswerSpentRow[] = [];
				let nameless = 0;
				let upTo = mark;
				for (let page = 0; page < PAGES; page += 1) {
					const answered = await held.entries(
						{ ...(upTo <= 0 ? {} : { minEntry: upTo as never }), order: "ascending", limit: PAGE },
						ctx,
					);
					const items = answered.items as readonly Stored[];
					for (const item of items) {
						upTo = Math.max(upTo, Number(item.id));
						if (item.kind !== ANSWER_ENTRY) continue;
						const data = item.data as AnswerData | undefined;
						if (data === undefined) continue;
						// The row's own person, as the worker wrote it down: never the person reading this page.
						if (data.person === "" || data.person === undefined) nameless += 1;
						rows.push({ ...data, person: data.person ?? "" } as AnswerSpentRow);
					}
					if (!answered.more) break;
				}
				await store.book({ session: chat.session, conversation: chat.conversation, upTo, at: chat.at, rows }, ctx);
				return { answers: rows.length, nameless };
			};

			return {
				read: async ({ days, grain }, ctx) => {
					const now = Date.now();
					const from = windowStart(grain, days, now);
					const to = bucketAfter(grain, bucketOf(grain, now));
					// A named query read at call time: `page` (a `self.list` is the factory's own, declared while it builds).
					const rows = (await store.answers.between.page({ person, from, to }, ROWS_MAX, ctx)).items as readonly AnswerSeenRow[];
					return { grain, from, to, ...rowsOf(rows, { from, to, grain }), problem: LIMITS };
				},
				catchUp: async ({ limit }, ctx) => {
					const { chats, walked, capped } = await chatsOf(ctx);
					// THE PAST, ONCE (history-pass.ts): a few session stores per call, each read read-only, each marked when it is
					// read whole, so a page opened on a Pi with years of chats answers at once and the sum fills itself in.
					const passed = new Map(
						((await store.walked.all.page({}, ROWS_MAX, ctx)).items as readonly WalkedRow[]).map((row) => [row.store, row.upTo]),
					);
					const stores = (await storesOf(dataDir)).filter((one) => !passed.has(one));
					let walkedNow = 0;
					let pastNameless = 0;
					for (const session of stores.slice(0, STORES_PER_PASS)) {
						const read = readStore(join(dataDir, "workers", session, "store.sqlite"));
						// A store a chat is writing right now answers nothing: it is left for the next pass, unmarked.
						if (read === undefined) continue;
						try {
							await store.add({ session: session as SessionId, rows: read.answers }, ctx);
							await store.walkedTo({ store: session, upTo: read.upTo }, ctx);
						} catch {
							continue;
						}
						walkedNow += 1;
						if (read.answers.some((one) => one.person === "")) pastNameless += 1;
					}
					const marks = new Map(
						((await store.reads.all.page({}, ROWS_MAX, ctx)).items as readonly ReadRow[]).map((row) => [markOf(row), row]),
					);
					// The chats that moved since they were last read, the newest first: a page opened on a fresh piercloud
					// counts what was used lately before what was used a year ago. A chat's mark carries its own last activity
					// (milliseconds), never its entry id, so the two are compared as the same kind of thing.
					const due = chats
						.filter(({ session, conversation, at }) => (marks.get(markOf({ session: String(session), conversation }))?.at ?? 0) < at)
						.sort((a, b) => b.at - a.at)
						.slice(0, limit ?? PASS);
					let nameless = 0;
					for (const chat of due) {
						const mark = marks.get(markOf({ session: String(chat.session), conversation: chat.conversation }));
						// A chat whose worker does not answer now is left unmarked for the next pass: nothing is booked that was not read.
						try {
							const booked = await book(chat, mark?.upTo ?? 0, ctx);
							nameless += booked.nameless > 0 ? 1 : 0;
						} catch {
							continue;
						}
					}
					// How far it got, read from the marks as they are now: a chat counts when its mark has reached its activity.
					const after = new Map(
						((await store.reads.all.page({}, ROWS_MAX, ctx)).items as readonly ReadRow[]).map((row) => [markOf(row), row]),
					);
					const left = chats.filter(
						({ session, conversation, at }) => (after.get(markOf({ session: String(session), conversation }))?.at ?? 0) < at,
					).length;
					// One line for chats whose answers belong to nobody readable: they are in no person's rows, and a sum that
					// silently left them out would be a lie (brief 2b).
					const lines = [capped ? `Counting your ${walked} most recently active chats.` : ""];
					const passLine =
						stores.length === 0
							? ""
							: `Reading the chats' own stores: ${passed.size + walkedNow} of ${passed.size + stores.length}.`;
					lines.push(passLine);
					if (pastNameless > 0 || nameless > 0) {
						lines.push(`${pastNameless + nameless} of these chats were written in by nobody a page can name: their answers are in no one's rows.`);
					}
					return {
						counted: chats.length - left,
						chats: chats.length,
						done: left === 0 && stores.length === 0,
						problem: lines.filter((line) => line !== "").join(" "),
					};
				},
			};
		},
		{ admit: () => constant(ANY) },
	);
}
