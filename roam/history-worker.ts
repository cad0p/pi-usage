// THE HALF BESIDE A SESSION'S AGENTS: one row per finished model answer, written when it happens.
//
// It sees every answer as Durable stores it, whichever conversation of the session it belongs to — the main chat's own
// and every sub-agent's (the same hook pc-cache-miss uses, plugins/pc-cache-miss/worker.ts:93-142 in pc-tenant) — and
// appends one entry of kind `pc.usage.answer` carrying its row to the chat's MAIN conversation: one place per chat that
// the server's History reads, so a sub-agent's spend can never be missed again.
//
// NO TEXT, EVER: a row is who-and-when-and-what-it-cost (history-answers.ts), read from the answer's `usage`.
//
// ONE ANSWER ONE ROW: the entry's request id is the answer's own place in its conversation (`answerKeyOf`), and Durable
// admits a request id once in a conversation, also after a restart — so a replayed commit, a restart or two workers in a
// row cannot write the same answer twice.
//
// A WORKER CANNOT REACH THE SERVER (docs/base.md: the route lets the server in, never a worker), so this half writes into
// Durable and the server half (history-server.ts) reads it through the chat's conversation view: the door the History
// page already goes through.
import { contribute, defineFacet, reportError } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	AssistantEntry,
	type CommitPublication,
	type Conversation,
	type ConversationId,
	type EntryRecord,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { ANSWER_ENTRY, answerKeyOf, answerOf, type Answered, personOfInput } from "./history-answers.ts";
import { usagePlugin } from "./plugin.ts";

/** A worker facet's own call context (Durable's, as pc-cache-miss names it). */
type Context = Parameters<Conversation["entries"]>[3];

export default defineFacet((host) => {
	contribute(host, usagePlugin.id("answers"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const runtime = self.registry(WorkerRuntime);
		const busy = self.writable(0);
		// What keeps this worker alive while a row is being written: the same count pc-cache-miss keeps.
		self.contribute(WorkerBusy, busy);

		/**
		 * Who the chat belongs to as far as this worker can tell: the person who last sent it an input (`personOfInput`).
		 * A sub-agent's own answer is handed down from the person whose message started the run, and a chat no person has
		 * written in keeps "" — nobody's, never the reader's.
		 */
		let who = "";

		/** The chat's main conversation: the one Durable's root names when a report has not landed yet. */
		const mainOf = (): ConversationId | undefined => {
			const known = settings.value?.known === true ? settings.value : undefined;
			return known === undefined ? undefined : conversationId(known.main);
		};

		/**
		 * Writes answer `entry`'s row into the chat's main conversation. An answer that spent nothing, or a session whose
		 * main conversation is not known yet, writes nothing: the next pass in the server's half counts what a chat's own
		 * ledger shows, and nothing is invented here.
		 */
		const keep = async (open: OpenHarness, entry: EntryRecord, ctx: Context) => {
			const main = mainOf();
			if (main === undefined) return;
			const session = String(runtime.value.session);
			const conversation = String(entry.conversationId);
			const number = Number(entry.id);
			const row = answerOf(entry.model?.[0] as Answered | undefined, {
				person: who,
				conversation,
				entry: number,
				fallbackAt: Date.now(),
			});
			if (row === undefined) return;
			const chat = await open.durable.conversation(main, ctx);
			if (chat === undefined) return;
			await chat.submit(
				{
					type: "write",
					requestId: "usage-answer:" + answerKeyOf({ session, conversation, entry: number }),
					entry: { kind: ANSWER_ENTRY, data: row },
				},
				ctx,
			);
		};

		self.onLive(async (ctx) => {
			let seen: { detach(): void } | undefined;
			let line = Promise.resolve();
			let waiting = 0;
			/** One answer after the other, so two rows never race on the same request id. */
			const next = (open: OpenHarness, work: () => Promise<void>) => {
				busy.set(++waiting);
				line = line
					.then(work)
					.catch((error) => {
						if (!ctx.abortSignal?.aborted && !open.closing) reportError("usage: an answer was not written down", error, ctx);
					})
					.finally(() => {
						waiting--;
						if (!ctx.abortSignal?.aborted) busy.set(waiting);
					});
			};
			const attach = async () => {
				seen?.detach();
				seen = undefined;
				const open = harness.value;
				if (open === undefined || open.closing) return;
				seen = open.durable.observeCommits({
					advance: ({ changes }: CommitPublication) => {
						for (const change of changes) {
							if (change.type !== "entry") continue;
							const entry = change.value;
							// An input says who spoke here: every answer after it belongs to that person (history-answers.ts).
							const said = personOfInput(entry);
							if (said !== "") who = said;
							if (!AssistantEntry.is(entry)) continue;
							next(open, () => keep(open, entry, ctx));
						}
					},
					end: () => undefined,
				});
			};
			const opened = await harness.watch(ctx);
			opened.start(attach);
			try {
				await attach();
				await new Promise<void>((resolve) => ctx.abortSignal?.addEventListener("abort", () => resolve(), { once: true }));
			} finally {
				seen?.detach();
				await opened.stop();
			}
		});
	});
});
