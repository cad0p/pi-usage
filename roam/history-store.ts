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
const Read = usagePlugin.table("answer-read", {
	version: 1,
	columns: { session: SessionId, conversation: str(), upTo: num() },
	key: ["session", "conversation"],
});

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
export const ReadLine = obj({ session: SessionId, conversation: str(), upTo: num() });

/** One answer's counts, as the booking takes them (the person and the chat are the booking's own). */
const AnswerSpent = obj({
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
export type ReadRow = { session: string; conversation: string; upTo: number };

/** The history's own store: the answers' lines, how far each chat was read, and the one write (a chat's answers booked). */
export const HistoryStore = usagePlugin.local("history-store", {
	version: 1,
	params: {},
	members: {
		/** Every answer of person `person` in [`from`, `to`), the window's own rows. */
		answers: queries(AnswerLine, { between: Between }),
		/** How far every chat has been read so far. */
		reads: queries(ReadLine, { all: obj({}) }),
		/**
		 * Books the answers of chat (`session`, `conversation`) that is not stored yet, under `person`, and moves the
		 * chat's read mark to `upTo` in the same transaction. Answers already stored under that key are left as they are,
		 * so the live half and the pass over what was already stored can both reach one answer and it stays one row.
		 */
		book: method(
			obj({ person: str(), session: SessionId, conversation: str(), upTo: num(), rows: arr(AnswerSpent) }),
			obj({ added: num() }),
		),
	},
});

/** Serves the store on `host`: its two tables' queries, its booking. */
export function serveHistoryStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(HistoryStore, (_params, self) => {
		const answers = self.table(Answer);
		const reads = self.table(Read);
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
			reads: self.queries(reads, { reads: ["session", "conversation", "upTo"] }, { all: (_none: Record<string, never>) => query(Read) }),
			book: async (
				{
					person,
					session,
					conversation,
					upTo,
					rows,
				}: { person: string; session: SessionId; conversation: string; upTo: number; rows: readonly AnswerSpentRow[] },
				ctx: Context,
			) => {
				let added = 0;
				await self.tx(async (tx) => {
					for (const row of rows) {
						const key = { person, session, conversation, entry: row.entry };
						if ((await tx.get(answers, key)) !== undefined) continue;
						tx.put(answers, { ...key, ...row });
						added += 1;
					}
					const held = await tx.get(reads, { session, conversation });
					if (held === undefined) tx.put(reads, { session, conversation, upTo });
					else if (upTo > held.upTo) tx.update(reads, { session, conversation }, { upTo });
				}, ctx);
				return { added };
			},
		};
	});
}
