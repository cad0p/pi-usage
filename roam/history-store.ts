// The history's own data: this plugin's tables and the one local that owns them. A table may only be declared and
// written by a `local` object with empty params (Chord's stable identity: persisted data outlives an object whose
// params named a caller), so the store is a local and every reader and writer — the History remote below — goes
// through it: the queries as list sources, the booking as its one method.
//
// THE ONE RULE of the numbers: they come from a conversation's own `pi.usage` (its models), booked where a chat is
// first seen — to the day it last moved — and after that to today. The delta is always against the ledger this store
// remembers for that chat, inside one transaction, so two passes at once cannot book the same tokens twice.
import {
	and,
	bool,
	type Context,
	type FacetHost,
	gte,
	int,
	json,
	lt,
	map,
	method,
	num,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { bookingOf } from "./history.ts";
import { usagePlugin } from "./plugin.ts";

/** One model's spend in one UTC day: the only thing `read` draws. */
const SpendDay = usagePlugin.table("spend-day", {
	version: 1,
	columns: { at: int(), model: str(), input: num(), output: num(), cacheRead: num(), cacheWrite: num(), tokens: num(), cost: num() },
	key: ["at", "model"],
});

/** That chat `session` spent on `model` that day: one row per chat and model and day, so a bucket counts a chat once. */
const ChatDay = usagePlugin.table("chat-day", {
	version: 1,
	columns: { at: int(), model: str(), session: SessionId },
	key: ["at", "model", "session"],
});

/** What was booked for one chat: the last activity seen, the day it was booked to, and its ledger as it was. */
const BookedChat = usagePlugin.table("booked-chat", {
	version: 1,
	columns: { session: SessionId, at: num(), day: num(), ledger: json(map(unknown()), { version: 1 }) },
	key: ["session"],
});

/** A window's arguments: two ends, both epoch milliseconds, the day's midnight at each end. */
const Between = obj({ from: int({ min: 0 }), to: int({ min: 0 }) });

/** One line of the spend table, as a reader gets it. */
export const SpentLine = obj({
	at: int(),
	model: str(),
	input: num(),
	output: num(),
	cacheRead: num(),
	cacheWrite: num(),
	tokens: num(),
	cost: num(),
});

/** One line of the chats' table, as a reader gets it. */
export const SeenLine = obj({ at: int(), model: str(), session: SessionId });

/** One chat's booked ledger, as a reader gets it. */
export const BookedLine = obj({ session: SessionId, at: num(), day: num(), ledger: map(unknown()) });

/** The tool name a reader of these lines goes by. */
export type SpentRow = { at: number; model: string; input: number; output: number; cacheRead: number; cacheWrite: number; tokens: number; cost: number };
export type SeenRow = { at: number; model: string; session: string };
export type BookedRow = { session: string; at: number; day: number; ledger: Record<string, unknown> };

/** The history's own store: the three tables' lines, and the one write (a chat's delta booked). */
export const HistoryStore = usagePlugin.local("history-store", {
	version: 1,
	params: {},
	members: {
		/** The spend of every day in [`from`, `to`), one line per model. */
		spend: queries(SpentLine, { between: Between }),
		/** The chats that spent anything in [`from`, `to`), one line per chat and model and day. */
		seen: queries(SeenLine, { between: Between }),
		/** Every chat booked so far, with the ledger each was booked at. */
		booked: queries(BookedLine, { all: obj({}) }),
		/**
		 * Books chat `session`'s ledger (`models`, its `pi.usage.models`) over what it was booked at before: the delta
		 * into the day `bookingOf` names, one chat line per model and day, and the ledger kept for the next pass.
		 * Answers whether it wrote anything.
		 */
		book: method(obj({ session: SessionId, at: num(), models: map(unknown()), now: num() }), obj({ booked: bool() })),
	},
});

/** Serves the store on `host`: its three tables' queries, its booking. */
export function serveHistoryStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(HistoryStore, (_params, self) => {
		const spend = self.table(SpendDay);
		const seen = self.table(ChatDay);
		const booked = self.table(BookedChat);
		return {
			spend: self.queries(
				spend,
				{ reads: ["at", "model", "input", "output", "cacheRead", "cacheWrite", "tokens", "cost"] },
				{ between: ({ from, to }) => query(SpendDay).where((row) => and(gte(row.at, from), lt(row.at, to))) },
			),
			seen: self.queries(
				seen,
				{ reads: ["at", "model", "session"] },
				{ between: ({ from, to }) => query(ChatDay).where((row) => and(gte(row.at, from), lt(row.at, to))) },
			),
			booked: self.queries(booked, { reads: ["session", "at", "day", "ledger"] }, {
				all: (_none: Record<string, never>) => query(BookedChat),
			}),
			book: async (
				{ session, at, models, now }: { session: SessionId; at: number; models: Record<string, unknown>; now: number },
				ctx: Context,
			) => {
				let wrote = false;
				await self.tx(async (tx) => {
					const last = await tx.get(BookedChat, { session });
					const booking = bookingOf(models, last?.ledger as Record<string, unknown> | undefined, { now, touchedAt: at });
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
						if ((await tx.get(ChatDay, { at: row.at, model: row.model, session })) === undefined) {
							tx.put(ChatDay, { at: row.at, model: row.model, session });
						}
						wrote = true;
					}
					if (last === undefined) tx.put(BookedChat, { session, at, day: booking.day, ledger: models });
					else tx.update(BookedChat, { session }, { at, day: booking.day, ledger: models });
				}, ctx);
				return { booked: wrote };
			},
		};
	});
}
