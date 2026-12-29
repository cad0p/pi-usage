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
 * How far one chat's answers have been read out of its main conversation, in entry ids: the pass reads only what is
 * newer, so a chat with a thousand answers is paid for once.
 */
// `upTo` is the newest entry id read out of that conversation (where the next read starts); `at` is the chat's own last
// activity when it was read (epoch milliseconds), which is what says whether the chat has moved since. Two units on
// purpose: an entry id is not a time, and comparing the two made every chat look unfinished for ever (a table version 2
// adds `at` to rows written at version 1, which start at 0 and are read once more).
const Read = usagePlugin.table("answer-read", {
	version: 1,
	columns: { session: SessionId, conversation: str(), upTo: num() },
	key: ["session", "conversation"],
});

const ReadNow = evolveTable(Read, (table) => table.add("at", num({ default: 0 })));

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

/** How far one store's past has been read, as a reader gets it. */
export const WalkedLine = obj({ store: str(), upTo: num() });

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
export type WalkedRow = { store: string; upTo: number };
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
		answers: queries(AnswerLine, { between: Between }),
		/** How far every chat has been read so far. */
		reads: queries(ReadLine, { all: obj({}) }),
		/** Which session stores the past pass has read whole. */
		walked: queries(WalkedLine, { all: obj({}) }),
		/** Stores answers that came out of a session's own store: each under its own person and its own conversation, no mark. */
		add: method(obj({ session: SessionId, rows: arr(AnswerSpentOn) }), obj({ added: num() })),
		/** Marks session `store` as read whole up to `upTo`. */
		walkedTo: method(obj({ store: str(), upTo: num() }), obj({})),
		/**
		 * Books the answers of chat (`session`, `conversation`) that are not stored yet — each under ITS OWN person, never
		 * the reader's — and moves the chat's read mark to `upTo` in the same transaction. Answers already stored under that
		 * key are left as they are, so the live half and the pass over what was already stored can both reach one answer and
		 * it stays one row, however many people read the page.
		 */
		book: method(
			obj({ session: SessionId, conversation: str(), upTo: num(), at: num(), rows: arr(AnswerSpent) }),
			obj({ added: num() }),
		),
	},
});

/** Serves the store on `host`: its two tables' queries, its booking. */
export function serveHistoryStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(HistoryStore, (_params, self) => {
		const answers = self.table(Answer);
		const reads = self.table(ReadNow);
		const walked = self.table(Walked);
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
				},
			),
			reads: self.queries(reads, { reads: ["session", "conversation", "upTo", "at"] }, {
				all: (_none: Record<string, never>) => query(ReadNow),
			}),
			walked: self.queries(walked, { reads: ["store", "upTo"] }, { all: (_none: Record<string, never>) => query(Walked) }),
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
			walkedTo: async ({ store, upTo }: { store: string; upTo: number }, ctx: Context) => {
				await self.tx(async (tx) => {
					const held = await tx.get(walked, { store });
					if (held === undefined) tx.put(walked, { store, upTo });
					else if (upTo > held.upTo) tx.update(walked, { store }, { upTo });
				}, ctx);
				return {};
			},
			book: async (
				{
					session,
					conversation,
					upTo,
					at,
					rows,
				}: { session: SessionId; conversation: string; upTo: number; at: number; rows: readonly AnswerSpentRow[] },
				ctx: Context,
			) => {
				let added = 0;
				await self.tx(async (tx) => {
					for (const row of rows) {
						// Answers of this chat's main conversation: the ones the live half wrote into it, plus its own.
						const key = { person: row.person, session, conversation, entry: row.entry };
						if ((await tx.get(answers, key)) !== undefined) continue;
						tx.put(answers, { ...row, ...key });
						added += 1;
					}
					const held = await tx.get(reads, { session, conversation });
					if (held === undefined) tx.put(reads, { session, conversation, upTo, at });
					else tx.update(reads, { session, conversation }, { upTo: Math.max(upTo, held.upTo), at: Math.max(at, held.at) });
				}, ctx);
				return { added };
			},
		};
	});
}
