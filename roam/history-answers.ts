// The one row this history keeps: a finished model answer, written down when it happens. This file is pure (no
// framework, no store, no facet), so a try runs THIS file.
//
// WHY AN ANSWER AND NOT A CHAT: a conversation's own ledger (`pi.usage`) carries no date, so a chat's spend can only be
// booked to the day it was last seen, and a chat's ledger holds one conversation's spend — never its sub-agents'. An
// answer carries its own time, its own model and its own price, in the entry Durable already stores
// (packages/durable/src/entries.ts: `AssistantEntry` = "pi.assistant", whose `model` is the pi-ai AssistantMessage with
// `usage`) and it is the same commit for a chat's main agent and for every agent below it.
//
// NOTHING OF A CHAT'S TEXT IS EVER READ HERE: a row holds who, when, which chat, which conversation, which model, the
// four token counts, the total and its cost.

/** The kind of the bookkeeping entry the worker appends to a chat's main conversation: one per answer.
 *
 * It draws nothing (an entry with no `model` and no renderer is no row, plugins/transcript/rows/entry-row.tsx:47) and
 * it never reaches a model (an entry with no `model` is no context), so a chat looks and answers exactly as before.
 */
export const ANSWER_ENTRY = "pc.usage.answer";

/** What one answer spent, as the worker writes it into the chat's main conversation: no person (a worker does not know
 * the chat's person; the server books it under the person the chat belongs to) and no text. */
export type AnswerData = {
	/**
	 * The person this answer belongs to: the person who sent the input it answered, as the input's own `author` says; "" when
	 * no person has spoken in the chat (then the row is nobody's and is shown to nobody). NEVER the person who opens the
	 * page: two people reading one shared chat must not both be charged for it.
	 */
	readonly person: string;
	/** The conversation that answered: the main chat's own, or a sub-agent's. */
	readonly conversation: string;
	/** The answer's entry id inside that conversation: the key that makes one answer one row. */
	readonly entry: number;
	/** When the request started, in epoch milliseconds (pi-ai's `AssistantMessage.timestamp`): the answer's own day. */
	readonly at: number;
	readonly provider: string;
	readonly model: string;
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly tokens: number;
	readonly cost: number;
};

/** A row as this plugin's own table keeps it: the answer, and the chat it belongs to. */
export type AnswerRow = AnswerData & { readonly session: string };

/**
 * The person an input entry says sent it, or "" when this entry is no input or its sender is not a person (an agent
 * below, a plugin, a chat message another conversation drew). Read from `data.author`, the one field every input the
 * harness places carries (`InputData.author`), and from nothing else: no text of a chat is looked at.
 */
export function personOfInput(entry: { readonly data?: unknown } | undefined): string {
	const data = entry?.data as { readonly author?: { readonly kind?: string; readonly person?: unknown } } | undefined;
	const author = data?.author;
	return author?.kind === "person" && typeof author.person === "string" ? author.person : "";
}

/** A spend of `usage` as one row's counts, or none when the message carries no usage at all. */
type Usage = {
	readonly input?: number;
	readonly output?: number;
	readonly cacheRead?: number;
	readonly cacheWrite?: number;
	readonly totalTokens?: number;
	readonly cost?: { readonly total?: number };
};

/** A provider's answer as Durable stores it: the parts of pi-ai's `AssistantMessage` this row reads. */
export type Answered = {
	readonly provider?: string;
	readonly model?: string;
	readonly timestamp?: number;
	readonly usage?: Usage;
};

/** A count that may be missing or negative in a stored message, as a number no sum breaks on. */
function count(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The row of one stored answer, or none when the message says nothing about what it spent (an entry that is no provider
 * answer, or a reply a provider answered without a usage block): a row of zeros is not an answer, it is noise in a sum.
 *
 * `conversation` and `entry` are the answer's own place; `fallbackAt` is used when a message carries no timestamp (a
 * stored message of an older shape), so a row always has a day.
 */
export function answerOf(
	message: Answered | undefined,
	place: { readonly person: string; readonly conversation: string; readonly entry: number; readonly fallbackAt: number },
): AnswerData | undefined {
	if (message === undefined || message.usage === undefined) return undefined;
	const usage = message.usage;
	const input = count(usage.input);
	const output = count(usage.output);
	const cacheRead = count(usage.cacheRead);
	const cacheWrite = count(usage.cacheWrite);
	const tokens = count(usage.totalTokens) || input + output + cacheRead + cacheWrite;
	const cost = count(usage.cost?.total);
	// An answer that spent no token at all is no spend (a refused request, an empty stop): it would only add rows.
	if (tokens === 0) return undefined;
	const at = count(message.timestamp) || place.fallbackAt;
	return {
		person: place.person,
		conversation: place.conversation,
		entry: place.entry,
		at,
		provider: message.provider ?? "",
		model: message.model ?? "",
		input,
		output,
		cacheRead,
		cacheWrite,
		tokens,
		cost,
	};
}

/**
 * The key of one answer: the same key for the live half and for the pass over what was already stored, so an answer the
 * two both reach is still one row (the table's key, and the request id of the entry that carries it).
 */
export function answerKeyOf(answer: { readonly session: string; readonly conversation: string; readonly entry: number }): string {
	return `${answer.session}|${answer.conversation}|${answer.entry}`;
}
