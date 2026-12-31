// The history's own data: this plugin's tables and the one local that owns them. A table may only be declared and
// written by a `local` object with empty params (Chord's stable identity: persisted data outlives an object whose
// params named a caller), so the store is a local and every reader and writer — the History remote below — goes
// through it: the queries as list sources, the booking as its one method.
//
// THE ONE RULE of the numbers: ONE ROW PER FINISHED MODEL ANSWER, with the answer's own time (history-answers.ts), booked
// under the person the chat belongs to and the chat it belongs to. Nothing is rebuilt from a chat's totals any more: a
// chat's ledger (`pi.usage`) has no date and no sub-agent's spend, which is exactly what made the old page say "10 chats
// in 30 days" while more had answered. An answer the live half and the pass over what was already stored both reach is
// still one row: the key is [person, session, conversation, entry].
import {
	and,
	arr,
	bool,
	eq,
	evolveTable,
	type Context,
	type FacetHost,
	gte,
	int,
	lt,
	method,
	num,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { usagePlugin } from "./plugin.ts";

/** One finished model answer: the row this history is made of. */
const Answer = usagePlugin.table("answer", {
	version: 1,
	columns: {
		person: str(),
		session: SessionId,
		conversation: str(),
		entry: int(),
		at: num(),
		provider: str(),
		model: str(),
		input: num(),
		output: num(),
		cacheRead: num(),
		cacheWrite: num(),
		tokens: num(),
		cost: num(),
	},
	key: ["person", "session", "conversation", "entry"],
});

/**
 * A session store the past pass has read whole, by the session its folder is named after, and the newest entry id it
 * read out of it: one mark per finished database, so a pass that is stopped (a restart, a closed page) goes on where it
 * stopped instead of reading the same store again.
 */
const Walked = usagePlugin.table("answer-walked", {
	version: 1,
	columns: { store: str(), upTo: num() },
	key: ["store"],
});

// WHERE THE LIVE HALF LIVES NOW: the same mark, plus the person the store's last input named, read forward from it. A
// version 2 adds the person of the input that came last time: a pass that starts mid-chat would otherwise book a sub-agent's
// answer to nobody.
const WalkedNow = evolveTable(Walked, (table) => table.add("who", str({ default: "" })));

// Version 3 adds what the store's ledgers have over every answer and every dated spend beside them: money of which only the
// sum is known, not the day (spent before Pi Roam noted the day, or on one that doesn't).
const WalkedRest = evolveTable(WalkedNow, (table) => table.add("rest", num({ default: 0 })));

/**
 * What a chat spent on one UTC day without an answer (keeping the cache warm, a summary, a model a tool asked), for one
 * reason and one model: the sum so far, so reading it twice books it once. The person is the one who had last written
 * when it was first read.
 */
const Beside = usagePlugin.table("beside", {
	version: 1,
	columns: { session: SessionId, conversation: str(), day: int(), what: str(), model: str(), person: str(), tokens: num(), cost: num() },
	key: ["session", "conversation", "day", "what", "model"],
});

/** How far one store's past has been read, as a reader gets it. */
export const WalkedLine = obj({ store: str(), upTo: num(), who: str(), rest: num() });

/** A day's spend without an answer, as a reader gets it. */
const BesideLine = obj({ session: SessionId, conversation: str(), day: int(), what: str(), model: str(), person: str(), tokens: num(), cost: num() });

/** The same as the pass over a store books it. */
const BesideSpent = obj({ conversation: str(), day: int(), what: str(), model: str(), tokens: num(), cost: num() });

/** A window's arguments: the person it is read for, and two epoch milliseconds. */
const Between = obj({ person: str(), from: int({ min: 0 }), to: int({ min: 0 }) });

/** One answer as a reader gets it. */
export const AnswerLine = obj({
	person: str(),
	session: SessionId,
	conversation: str(),
	entry: num(),
	at: num(),
	provider: str(),
	model: str(),
	input: num(),
	output: num(),
	cacheRead: num(),
	cacheWrite: num(),
	tokens: num(),
	cost: num(),
});

/** How far one chat has been read, as a reader gets it. */
export const ReadLine = obj({ session: SessionId, conversation: str(), upTo: num(), at: num() });

/** One answer as the past pass books it: the same, plus the conversation that answered it (Durable's own id). */
const AnswerSpentOn = obj({
	person: str(),
	conversation: str(),
	entry: int(),
	at: num(),
	provider: str(),
	model: str(),
	input: num(),
	output: num(),
	cacheRead: num(),
	cacheWrite: num(),
	tokens: num(),
	cost: num(),
});

/** One answer as the booking takes it: its own person ("" when no person has spoken in that chat), its own counts. */
const AnswerSpent = obj({
	person: str(),
	entry: int(),
	at: num(),
	provider: str(),
	model: str(),
	input: num(),
	output: num(),
	cacheRead: num(),
	cacheWrite: num(),
	tokens: num(),
	cost: num(),
});

/** The tool name a reader of these lines goes by. */
export type AnswerSpentRow = {
	person: string;
	entry: number;
	at: number;
	provider: string;
	model: string;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	tokens: number;
	cost: number;
};
export type AnswerSeenRow = AnswerSpentRow & { person: string; session: string; conversation: string };
export type ReadRow = { session: string; conversation: string; upTo: number; at: number };
export type WalkedRow = { store: string; upTo: number; who: string; rest: number };
export type BesideSpentRow = { conversation: string; day: number; what: string; model: string; tokens: number; cost: number };
export type BesideRow = BesideSpentRow & { session: string; person: string };
/** One answer the past pass read out of a store: its counts, its conversation and (for the key) its own entry id. */
export type AnswerSpentOnRow = {
	person: string;
	conversation: string;
	at: number;
	provider: string;
	model: string;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	tokens: number;
	cost: number;
};

/** The history's own store: the answers' lines, how far each chat was read, and the one write (a chat's answers booked). */
export const HistoryStore = usagePlugin.local("history-store", {
	version: 1,
	params: {},
	members: {
		/** Every answer of person `person` in [`from`, `to`), the window's own rows. */
		answers: queries(AnswerLine, { between: Between, ofChat: obj({ session: SessionId }) }),
		/** The same person's spend without an answer, by day, in the same window. */
		besides: queries(BesideLine, { between: Between }),
		/** Which session stores have been read, and how far: the past once, then every answer since. */
		walked: queries(WalkedLine, { all: obj({}) }),
		/** Stores answers that came out of a session's own store: each under its own person and its own conversation, no mark. */
		add: method(obj({ session: SessionId, rows: arr(AnswerSpentOn) }), obj({ added: num() })),
		/** Books what a session's chats spent without an answer: each sum replaces the one before it. */
		addBesides: method(obj({ session: SessionId, who: str(), rows: arr(BesideSpent) }), obj({})),
		/** Notes what of store `store`'s ledgers no answer and no day accounts for. */
		restIs: method(obj({ store: str(), rest: num() }), obj({})),
		/** Moves store `store`'s mark to `upTo`, and the person its last input named to `who`. */
		walkedTo: method(obj({ store: str(), upTo: num(), who: str() }), obj({})),
	},
});

/** Serves the store on `host`: its two tables' queries, its booking. */
export function serveHistoryStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(HistoryStore, (_params, self) => {
		const answers = self.table(Answer);
		const walked = self.table(WalkedRest);
		const besides = self.table(Beside);
		return {
			answers: self.queries(
				answers,
				{
					reads: [
						"person",
						"session",
						"conversation",
						"entry",
						"at",
						"provider",
						"model",
						"input",
						"output",
						"cacheRead",
						"cacheWrite",
						"tokens",
						"cost",
					],
				},
				{
					between: ({ person, from, to }: { person: string; from: number; to: number }) =>
						query(Answer).where((row) => and(eq(row.person, person), gte(row.at, from), lt(row.at, to))),
					ofChat: ({ session }: { session: SessionId }) => query(Answer).where((row) => eq(row.session, session)),
				},
			),
			besides: self.queries(
				besides,
				{ reads: ["session", "conversation", "day", "what", "model", "person", "tokens", "cost"] },
				{
					between: ({ person, from, to }: { person: string; from: number; to: number }) =>
						query(Beside).where((row) => and(eq(row.person, person), gte(row.day, from), lt(row.day, to))),
				},
			),
			walked: self.queries(walked, { reads: ["store", "upTo", "who", "rest"] }, { all: (_none: Record<string, never>) => query(WalkedRest) }),
			add: async ({ session, rows }: { session: SessionId; rows: readonly AnswerSpentOnRow[] }, ctx: Context) => {
				let added = 0;
				await self.tx(async (tx) => {
					for (const row of rows) {
						// The row's OWN conversation and person: what a sub-agent answered stays its own entry, under its own chat.
						const key = { person: row.person, session, conversation: row.conversation, entry: row.entry };
						if ((await tx.get(answers, key)) !== undefined) continue;
						tx.put(answers, { ...row, ...key });
						added += 1;
					}
				}, ctx);
				return { added };
			},
			addBesides: async ({ session, who, rows }: { session: SessionId; who: string; rows: readonly BesideSpentRow[] }, ctx: Context) => {
				await self.tx(async (tx) => {
					for (const row of rows) {
						const key = { session, conversation: row.conversation, day: row.day, what: row.what, model: row.model };
						const held = await tx.get(besides, key);
						const person = held === undefined || held.person === "" ? who : held.person;
						if (held !== undefined && held.person === person && held.tokens === row.tokens && held.cost === row.cost) continue;
						if (held === undefined) tx.put(besides, { ...row, session, person });
						else tx.update(besides, key, { person, tokens: row.tokens, cost: row.cost });
					}
				}, ctx);
				return {};
			},
			restIs: async ({ store, rest }: { store: string; rest: number }, ctx: Context) => {
				await self.tx(async (tx) => {
					const held = await tx.get(walked, { store });
					if (held !== undefined && held.rest !== rest) tx.update(walked, { store }, { rest });
				}, ctx);
				return {};
			},
			walkedTo: async ({ store, upTo, who }: { store: string; upTo: number; who: string }, ctx: Context) => {
				await self.tx(async (tx) => {
					const held = await tx.get(walked, { store });
					if (held === undefined) tx.put(walked, { store, upTo, who, rest: 0 });
					else tx.update(walked, { store }, { upTo: Math.max(upTo, held.upTo), who: who === "" ? held.who : who });
				}, ctx);
				return {};
			},
		};
	});
}
