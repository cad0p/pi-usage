// The history on the server: the History remote the page calls, and the reading that fills the store's table. `read`
// answers from the store's table (so the sheet opens at once, however many chats there are); `catchUp` books the chats
// the reader may read, a few at a time, and never reads one twice without new activity.
//
// WHERE EACH FACT COMES FROM, and nothing else:
// - the reader's chats: the sessions plugin's own list, held as the caller (`SelectionList` over `Chats`), so Roam's own
//   answer decides what a person sees (a member sees their own chats and no one else's);
// - a chat's last activity and its main conversation: the World's row facts (`Things.factsOf`), which cost no worker;
// - the spend: the conversation's own `pi.usage` document, through the sessions plugin's conversation view — the one
//   wake a chat costs, and only when it moved since the last booking.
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
import { serveSelections, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { History } from "./contract.ts";
import { type ChatRow, modelsOf, rowsOf, type SpendRow } from "./history.ts";
import { type BookedRow, HistoryStore, serveHistoryStore } from "./history-store.ts";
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

/** How long a chat's conversation view is waited for, in milliseconds: a worker that is starting answers within it. */
const VIEW_MS = 8_000;

/** The most rows a window reads out of one table (a bucket's chats are counted from them, so a huge one is short). */
const ROWS_MAX = 20_000;

/** Everyone signed in reads their own history: the chats decide what it holds, never this. */
const ANY = allow({});

/** A conversation view as it comes over the wire: Durable's documents by kind. */
type View = { readonly docs?: Readonly<Record<string, unknown>> };

/** A chat a pass may count: its own session, its last activity, its main conversation. */
type Chat = { readonly session: SessionId; readonly at: number; readonly conversation: string };

/** The view's first value, or `undefined` when none arrived before `ms`: a worker that is not up answers nothing. */
function firstView(watch: { readonly value: unknown; start: (one: (call: any) => void) => void }, ms: number): Promise<unknown> {
	if (watch.value !== null && watch.value !== undefined) return Promise.resolve(watch.value);
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(undefined), ms);
		watch.start((call) => {
			if (call.kind !== "value" || call.value === null) return;
			clearTimeout(timer);
			resolve(call.value);
		});
	});
}

/** Serves the history's selection, its store and the `History` remote. */
export function serveHistory(host: FacetHost<PiRoamPrincipal>): void {
	serveSelections(host, [Chats]);
	serveHistoryStore(host);
	host.serve(
		History,
		(_params, _principal, _admitted, self) => {
			const store = self.get(HistoryStore, {});
			const things = self.get(Things, {});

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
			 * Books chat `chat`'s spend: its conversation's `pi.usage`, less what was booked last time, into the day
			 * `bookingOf` names (the store's own transaction). A chat whose view has not arrived in `VIEW_MS` is left for
			 * the next pass: nothing is booked that was not read.
			 */
			const book = async (chat: Chat, ctx): Promise<void> => {
				const held = await ctx.get(AgentConversation, { session: chat.session, conversation: chat.conversation });
				const watch = await held.view.watch(ctx);
				let view: View | undefined;
				try {
					view = (await firstView(watch, VIEW_MS)) as View | undefined;
				} finally {
					await watch.stop();
				}
				if (view === undefined) return;
				const models = modelsOf(view.docs?.["pi.usage"] as { models?: Record<string, unknown> } | undefined);
				await store.book({ session: chat.session, at: chat.at, models, now: Date.now() }, ctx);
			};

			return {
				read: async ({ days, grain }, ctx) => {
					const now = Date.now();
					const from = windowStart(grain, days, now);
					const to = bucketAfter(grain, bucketOf(grain, now));
					// A named query read at call time: `page` (a `self.list` is the factory's own, declared while it builds).
					const spendRows = (await store.spend.between.page({ from, to }, ROWS_MAX, ctx)).items as readonly SpendRow[];
					const seenRows = (await store.seen.between.page({ from, to }, ROWS_MAX, ctx)).items as readonly ChatRow[];
					const window = rowsOf(spendRows, seenRows, { from, to, grain });
					// The two limits of this page, in plain words, always: a short sum that says why beats one that does not.
					return {
						grain,
						from,
						to,
						...window,
						problem: "Each chat is counted on the day it last ran, and sub-agents' own spend is not counted yet.",
					};
				},
				catchUp: async ({ limit }, ctx) => {
					const { chats, walked, capped } = await chatsOf(ctx);
					const bookedRows = (await store.booked.all.page({}, ROWS_MAX, ctx)).items as readonly BookedRow[];
					const waitings = new Map(bookedRows.map((row) => [row.session, row.at]));
					// The chats that moved since they were last booked, the newest first: a page opened on a fresh
					// piercloud counts what was used lately before what was used a year ago.
					const due = chats
						.filter(({ session, at }) => (waitings.get(session) ?? 0) < at)
						.sort((a, b) => b.at - a.at)
						.slice(0, limit ?? PASS);
					for (const chat of due) await book(chat, ctx);
					const counted = chats.filter(({ session, at }) => (waitings.get(session) ?? 0) >= at).length + due.length;
					return {
						counted,
						chats: chats.length,
						done: counted >= chats.length,
						problem: capped ? `Counting your ${walked} most recently active chats.` : "",
					};
				},
			};
		},
		{ admit: () => constant(ANY) },
	);
}
