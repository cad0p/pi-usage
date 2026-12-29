// The history on the server: this plugin's own table of spend, and the two methods the page calls. `read` answers from
// the table (so the page opens at once, however many chats there are); `catchUp` fills it from the chats the reader may
// read, a few at a time, and never reads one twice without new activity.
//
// WHERE EACH FACT COMES FROM, and nothing else:
// - the reader's chats: the sessions plugin's own list, held as the caller (`SelectionList` over `Chats`), so Roam's own
//   answer decides what a person sees (a member sees their own chats and no one else's);
// - a chat's last activity and its main conversation: the World's row facts (`Things.factsOf`), which cost no worker;
// - the spend: the conversation's own `pi.usage` document, through the sessions plugin's conversation view — the one
//   wake a chat costs, and only when it moved since the last booking.
//
// The ledger is cumulative and carries no date, so a chat's spend is booked where it is first seen: to the day it last
// moved, and after that to today (history.ts's `bookingOf`).
import {
	allow,
	and,
	constant,
	type FacetHost,
	gte,
	json,
	lt,
	num,
	type PiRoamPrincipal,
	PI_WORKSPACE,
	query,
	SelectionList,
	SessionId,
	sessionOf,
	str,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { serveSelections, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { History } from "./contract.ts";
import { bookingOf, type ChatRow, modelsOf, rowsOf, type SpendRow } from "./history.ts";
import { bucketAfter, bucketOf, windowStart } from "./lib/src/pc/history-rows.js";
import { usagePlugin } from "./plugin.ts";

/** One model's spend in one UTC day: the history's own table, and the only thing `read` draws. */
const SpendDay = usagePlugin.table("spend-day", {
	version: 1,
	columns: {
		at: num(),
		model: str(),
		input: num(),
		output: num(),
		cacheRead: num(),
		cacheWrite: num(),
		tokens: num(),
		cost: num(),
	},
	key: ["at", "model"],
});

/** That chat `session` spent on `model` that day: one row per chat and model and day, so a bucket counts a chat once. */
const ChatDay = usagePlugin.table("chat-day", {
	version: 1,
	columns: { at: num(), model: str(), session: SessionId },
	key: ["at", "model", "session"],
});

/** What was booked for one chat: the last activity seen, and its ledger as it was then. */
const BookedChat = usagePlugin.table("booked-chat", {
	version: 1,
	columns: { session: SessionId, at: num(), day: num(), ledger: json() },
	key: ["session"],
});

/** Every session, in id order: what this plugin walks, held as the caller, so Roam's own answer filters it. */
const Chats = usagePlugin.selection("chats", { kinds: [SessionWorkspace], depth: "everything", sort: [] });

/** This page's own window on that list (a list has a window only while someone holds it). */
const SCREEN = usagePlugin.id("history");

/** How many chats one pass counts when the page names none. */
const PASS = 8;

/** How many sessions one pass walks at most in the list (its first pages). */
const WALKED = 500;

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

/** Serves the history's selection, its tables and the `History` remote. */
export function serveHistory(host: FacetHost<PiRoamPrincipal>): void {
	serveSelections(host, [Chats]);
	host.serve(
		History,
		(_params, _principal, _admitted, self) => {
			const spend = self.table(SpendDay);
			const seen = self.table(ChatDay);
			const booked = self.table(BookedChat);
			const things = self.get(Things, {});
			const spendRows = self.queries(
				spend,
				{ map: (row) => row, reads: ["at", "model", "input", "output", "cacheRead", "cacheWrite", "tokens", "cost"] },
				{
					between: ({ from, to }) => query(SpendDay).where((row) => and(gte(row.at, from), lt(row.at, to))),
				},
			);
			const seenRows = self.queries(
				seen,
				{ map: (row) => row, reads: ["at", "model", "session"] },
				{
					between: ({ from, to }) => query(ChatDay).where((row) => and(gte(row.at, from), lt(row.at, to))),
				},
			);
			const bookedRows = self.queries(booked, { map: (row) => row, reads: ["session", "at", "day", "ledger"] }, {
				all: () => query(BookedChat),
			});

			/** The chats this caller may read, with their last activity and main conversation: no worker is asked here. */
			const chatsOf = async (ctx): Promise<Chat[]> => {
				const held = await ctx.get(SelectionList, { screen: SCREEN, selection: Chats.name, workspace: PI_WORKSPACE });
				const list = await held.list.watch(ctx);
				const sessions: WorkspaceId[] = [];
				try {
					for (let pages = 0; ; pages += 1) {
						for (const { row } of list.value.rows) sessions.push(row as WorkspaceId);
						if (!list.value.moreAfter || sessions.length >= WALKED || pages >= 4) break;
						await held.more(ctx);
					}
				} finally {
					await list.stop();
				}
				const ids = sessions.map((row) => sessionOf(row));
				if (ids.length === 0) return [];
				const facts = await things.factsOf({ rows: ids }, ctx);
				const known = new Map(facts.map((one) => [String(one.row), one]));
				return ids.flatMap((session) => {
					const fact = known.get(String(session));
					const main = (fact?.summary as { main?: string } | null | undefined)?.main;
					return fact === undefined || main === undefined ? [] : [{ session, at: fact.touchedAt, conversation: main }];
				});
			};

			/**
			 * Books chat `chat`'s spend: its conversation's `pi.usage`, less what was booked last time, into the day
			 * `bookingOf` names. A chat whose view has not arrived in `VIEW_MS` is left for the next pass: nothing is
			 * booked that was not read.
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
				const now = Date.now();
				await self.tx(async (tx) => {
					const last = await tx.get(BookedChat, { session: chat.session });
					const booking = bookingOf(models, last?.ledger as Record<string, unknown> | undefined, {
						now,
						touchedAt: chat.at,
					});
					for (const row of booking.rows) {
						const one = await tx.get(SpendDay, { at: row.at, model: row.model });
						if (one === undefined) tx.put(SpendDay, row);
						else {
							tx.update(SpendDay, { at: row.at, model: row.model }, {
								input: one.input + row.input,
								output: one.output + row.output,
								cacheRead: one.cacheRead + row.cacheRead,
								cacheWrite: one.cacheWrite + row.cacheWrite,
								tokens: one.tokens + row.tokens,
								cost: one.cost + row.cost,
							});
						}
						// One row per chat and model and day: a bucket counts a chat once however many passes it took.
						if ((await tx.get(ChatDay, { at: row.at, model: row.model, session: chat.session })) === undefined) {
							tx.put(ChatDay, { at: row.at, model: row.model, session: chat.session });
						}
					}
					if (last === undefined) tx.put(BookedChat, { session: chat.session, at: chat.at, day: booking.day, ledger: models });
					else tx.update(BookedChat, { session: chat.session }, { at: chat.at, day: booking.day, ledger: models });
				}, ctx);
			};

			return {
				read: async ({ days, grain }, ctx) => {
					const now = Date.now();
					const from = windowStart(grain, days, now);
					const to = bucketAfter(grain, bucketOf(grain, now));
					const spendPage = self.list("spend", [[spendRows.between, { from, to }]], { first: ROWS_MAX });
					const seenPage = self.list("seen", [[seenRows.between, { from, to }]], { first: ROWS_MAX });
					const window = rowsOf(spendPage.value as readonly SpendRow[], seenPage.value as readonly ChatRow[], {
						from,
						to,
						grain,
					});
					return { grain, from, to, ...window, problem: "" };
				},
				catchUp: async ({ limit }, ctx) => {
					const chats = await chatsOf(ctx);
					const waitings = new Map(
						(self.list("booked", [[bookedRows.all, {}]], { first: ROWS_MAX }).value as readonly {
							session: SessionId;
							at: number;
						}[]).map((row) => [row.session, row.at]),
					);
					// The chats that moved since they were last booked, the newest first: a page opened on a fresh
					// piercloud counts what was used lately before what was used a year ago.
					const due = chats
						.filter(({ session, at }) => (waitings.get(session) ?? 0) < at)
						.sort((a, b) => b.at - a.at)
						.slice(0, limit ?? PASS);
					for (const chat of due) await book(chat, ctx);
					const counted = chats.filter(({ session, at }) => (waitings.get(session) ?? 0) >= at).length + due.length;
					return { counted, chats: chats.length, done: counted >= chats.length };
				},
			};
		},
		{ admit: () => constant(ANY) },
	);
}
