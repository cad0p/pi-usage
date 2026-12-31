// THE PAST, ONCE: what was already answered before this page could hear answers, read out of the session stores the
// server already owns.
//
// WHY A FILE, NOT A CONTRACT: a session's conversations are listed in its worker (`SessionSettings.known.conversations`)
// and no contract exports that list, so the plugin API can reach a chat's MAIN conversation only — a sub-agent's answers
// from before today are unreachable through it. Durable's own store has them all: one SQLite file per session at
// `<dataDir>/workers/<session>/store.sqlite` (src/migrate/migrate.ts:160 in Pi Roam), the entries in
// `pi.harness.durable:entries`, each `record` the entry as JSON.
//
// THREE RULES, because this is somebody's data: (1) READ ONLY — the file is opened read-only and `query_only` is set, so
// nothing here can write, ever; a store a chat is writing right now answers at once and is left for the next pass (a
// short busy timeout, never a wait a chat pays for). (2) NO TEXT LEAVES: only an answer's usage, provider, model and time
// are read out of the record; the message, the tool calls and the data are never touched. (3) WHO IT BELONGS TO: the
// person who sent the last input before the answer (`data.author`), never whoever opens the page; "" when no person has
// spoken in that chat.
import { DatabaseSync } from "node:sqlite";
import { personOfInput, type AnswerData } from "./history-answers.ts";

/** Some of one store's answers, the newest entry id that was read out of it, and whether entries after it are left. */
export type StoreRead = {
	readonly answers: readonly AnswerData[];
	readonly upTo: number;
	readonly who: string;
	readonly more: boolean;
	/** What the store's chats spent without an answer, by day; read with the last piece only. */
	readonly besides: BesideData[];
	/** What the store's ledgers come to in all; undefined before the last piece, or when there is none to read. */
	readonly ledger?: number;
};

/** What one conversation spent on one UTC day without an answer to show for it, for one reason: so far, never since last time. */
export type BesideData = {
	readonly conversation: string;
	/** The day's midnight, as an epoch. */
	readonly day: number;
	/** Why: "warming", "compaction", "tools" or a word a later Pi Roam uses. */
	readonly what: string;
	/** "provider/model", or a tool's name for "tools". */
	readonly model: string;
	readonly tokens: number;
	readonly cost: number;
};

/** The ledger of a conversation, and the document beside it that says on which day what no answer shows was spent (Pi Roam's patch 0179). */
const LEDGER = "pi.usage";
const BESIDE = "pc.usage.beside";

/** The entries table of a Durable store, as its schema names it. */
const ENTRIES = "pi.harness.durable:entries";

/** How long a locked store is waited for, in milliseconds: the wait holds up the whole server, and a later pass tries again. */
const BUSY_MS = 50;

/** The most entries one read takes: the read is synchronous, so a chat with years of entries is read in pieces. */
const ENTRIES_MAX = 500;

/**
 * NOTHING HERE WAKES A CHAT. This file opens the store's SQLite file and reads rows: no conversation view, no worker, no
 * session object. That is the whole reason the history is read from the files: asking a chat's `AgentConversation` for its
 * entries STARTS that chat's worker (~127 MB each, measured on pier 16:29Z), so a page that counted the past through the
 * conversation door would start a person's old chats one after another, and the counting itself would fill the memory of
 * the piercloud. A read-only file read has none of that.
 */

/** One stored entry as the walk reads it: its id, its conversation, its record's JSON. */
type Row = { readonly id: number; readonly conversation_id: number; readonly record: string };

/** What `record` holds that this file reads — and nothing else. */
type Record = {
	readonly kind?: string;
	readonly data?: unknown;
	readonly model?: readonly { readonly provider?: string; readonly model?: string; readonly timestamp?: number; readonly usage?: unknown }[];
};

type Sums = Readonly<globalThis.Record<string, { readonly tokens?: number; readonly totalTokens?: number; readonly cost?: number | { readonly total?: number } }>>;

/** The newest state of every ledger and every document beside one, in one store. Both keep whole states, never a difference. */
function spentIn(db: DatabaseSync): { besides: BesideData[]; ledger?: number } {
	const besides: BesideData[] = [];
	let ledger: number | undefined;
	try {
		const rows = db
			.prepare(
				`SELECT d.kind AS kind, d.namespace AS namespace, (SELECT r.content FROM chord_revisions r WHERE r.document_id = d.id AND r.kind = 'base' ORDER BY r.seq DESC LIMIT 1) AS content
				FROM chord_documents d WHERE d.owner = 'pi.harness.durable' AND d.kind IN ('${LEDGER}', '${BESIDE}')`,
			)
			.all() as unknown as { kind: string; namespace: string; content: string | null }[];
		for (const { kind, namespace, content } of rows) {
			if (content === null) continue;
			const state = JSON.parse(content);
			if (kind === LEDGER) {
				for (const bucket of [state.models, state.tools] as Sums[])
					for (const one of Object.values(bucket ?? {})) ledger = (ledger ?? 0) + (typeof one.cost === "object" ? (one.cost.total ?? 0) : 0);
				continue;
			}
			const conversation = namespace.slice(namespace.indexOf(":") + 1);
			for (const [day, reasons] of Object.entries((state.days ?? {}) as globalThis.Record<string, globalThis.Record<string, Sums>>))
				for (const [what, models] of Object.entries(reasons))
					for (const [model, { tokens, cost }] of Object.entries(models))
						besides.push({ conversation, day: Number(day), what, model, tokens: tokens ?? 0, cost: typeof cost === "number" ? cost : 0 });
		}
	} catch {
		// Another Pi Roam's layout: the answers still count.
		return { besides: [] };
	}
	return ledger === undefined ? { besides } : { besides, ledger };
}

/** One line of this history, from one record: the same row the worker half writes (history-answers.ts). */
function rowOf(record: Record, conversation: string, entry: number, person: string): AnswerData | undefined {
	const message = record.model?.[0];
	if (message === undefined || message.usage === undefined) return undefined;
	const usage = message.usage as {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
		totalTokens?: number;
		cost?: { total?: number };
	};
	const n = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);
	const input = n(usage.input);
	const output = n(usage.output);
	const cacheRead = n(usage.cacheRead);
	const cacheWrite = n(usage.cacheWrite);
	const tokens = n(usage.totalTokens) || input + output + cacheRead + cacheWrite;
	if (tokens === 0) return undefined;
	return {
		person,
		conversation,
		entry,
		at: n(message.timestamp),
		provider: message.provider ?? "",
		model: message.model ?? "",
		input,
		output,
		cacheRead,
		cacheWrite,
		tokens,
		cost: n(usage.cost?.total),
	};
}

/**
 * Reads one session's store: the answers of its next ENTRIES_MAX entries, in entry order, each under the person whose input it answered, and the
 * newest entry id seen (the mark a later pass starts after). `undefined` when the store is locked or unreadable now, so
 * a pass over a chat that is working leaves it alone and tries next time.
 */
export function readStore(file: string, from: { readonly after?: number; readonly who?: string } = {}): StoreRead | undefined {
	const after = from.after ?? 0;
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(file, { readOnly: true });
		// Belt and braces: a readable handle that is told not to write, and not to wait on a chat that is writing.
		db.exec("PRAGMA query_only = 1");
		db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
		// One moment of the store for all that is read: a ledger never has an answer the entries below don't have yet.
		db.exec("BEGIN");
		// Only what is newer than the mark: an indexed range by entry id, so a chat with thousands of answers is paid for once.
		const rows = db
			.prepare(`SELECT id, conversation_id, record FROM "${ENTRIES}" WHERE id > ? ORDER BY id ASC LIMIT ${ENTRIES_MAX}`)
			.all(after) as unknown as Row[];
		const answers: AnswerData[] = [];
		// WHO: the person whose input this answer answered. The chat's last input before this range is outside it, so a pass
		// that starts mid-chat remembers the person it saw last time in the mark's own row (the server keeps `person` beside
		// `upTo`); an empty one here means no person has spoken in the part that was read.
		let who = from.who ?? "";
		let upTo = after;
		for (const row of rows) {
			upTo = Math.max(upTo, Number(row.id));
			let record: Record;
			try {
				record = JSON.parse(row.record) as Record;
			} catch {
				continue;
			}
			const said = personOfInput(record);
			if (said !== "") who = said;
			if (record.kind !== "pi.assistant") continue;
			const one = rowOf(record, String(row.conversation_id), Number(row.id), who);
			if (one !== undefined) answers.push(one);
		}
		const more = rows.length === ENTRIES_MAX;
		return { answers, upTo, who, more, ...(more ? { besides: [] } : spentIn(db)) };
	} catch {
		return undefined;
	} finally {
		db?.close();
	}
}
