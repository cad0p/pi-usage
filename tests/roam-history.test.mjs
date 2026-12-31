import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { restOf, rowsOf } from "../roam/history.ts";
import { readStore } from "../roam/history-pass.ts";

const DAY = Date.UTC(2026, 11, 31);
const usage = (total) => ({ input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: total, cacheRead: 0, cacheWrite: 0, total } });

/** A chat's store as Pi Roam lays it: entries, and documents with every state they had. */
function storeOf(entries, documents) {
  const dir = mkdtempSync(join(tmpdir(), "pi-usage-history-"));
  const file = join(dir, "store.sqlite");
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE "pi.harness.durable:entries" (id INTEGER PRIMARY KEY, conversation_id INTEGER, record TEXT);
    CREATE TABLE chord_documents (id INTEGER PRIMARY KEY, owner TEXT, namespace TEXT, kind TEXT);
    CREATE TABLE chord_revisions (document_id INTEGER, seq INTEGER, kind TEXT, content TEXT, PRIMARY KEY (document_id, seq));`);
  for (const [id, conversation, record] of entries) db.prepare('INSERT INTO "pi.harness.durable:entries" VALUES (?, ?, ?)').run(id, conversation, JSON.stringify(record));
  documents.forEach(([conversation, kind, ...states], id) => {
    db.prepare("INSERT INTO chord_documents VALUES (?, 'pi.harness.durable', ?, ?)").run(id, `conversation:${conversation}`, kind);
    states.forEach((state, seq) => db.prepare("INSERT INTO chord_revisions VALUES (?, ?, 'base', ?)").run(id, seq, JSON.stringify(state)));
  });
  db.close();
  return { file, done: () => rmSync(dir, { recursive: true }) };
}

test("a store's last piece has what was spent without an answer, the newest state only, and the ledgers' sum", () => {
  const answer = { kind: "pi.assistant", model: [{ provider: "p", model: "m", timestamp: DAY + 5, usage: usage(1) }] };
  const { file, done } = storeOf(
    [[1, 1, answer], [2, 35, answer]],
    [
      [1, "pi.usage", { models: { "p/m": usage(1) }, tools: {} }, { models: { "p/m": usage(1.5) }, tools: { codemode: usage(0.25) } }],
      [35, "pi.usage", { models: { "p/m": usage(1) }, tools: {} }],
      [1, "pc.usage.beside", { days: { [DAY]: { warming: { "p/m": { tokens: 10, cost: 0.1 } } } } }, { days: { [DAY]: { warming: { "p/m": { tokens: 40, cost: 0.4 } }, tools: { codemode: { tokens: 2, cost: 0.25 } } } } }],
    ],
  );
  try {
    const read = readStore(file);
    assert.equal(read.answers.length, 2);
    assert.equal(read.ledger, 2.75);
    assert.deepEqual(read.besides, [
      { conversation: "1", day: DAY, what: "warming", model: "p/m", tokens: 40, cost: 0.4 },
      { conversation: "1", day: DAY, what: "tools", model: "codemode", tokens: 2, cost: 0.25 },
    ]);
    // Read again from the mark on, with no new entry: the same sums, for a refresh leaves no entry.
    assert.deepEqual(readStore(file, { after: read.upTo }).besides, read.besides);
    assert.ok(Math.abs(restOf(read.ledger, 2 + 0.65) - 0.1) < 1e-9);
  } finally {
    done();
  }
});

test("a store without such documents still gives its answers", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-usage-history-"));
  const file = join(dir, "store.sqlite");
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE "pi.harness.durable:entries" (id INTEGER PRIMARY KEY, conversation_id INTEGER, record TEXT)');
  db.close();
  assert.deepEqual(readStore(file), { answers: [], upTo: 0, who: "", more: false, besides: [] });
  rmSync(dir, { recursive: true });
});

test("what was spent without an answer has a line of its own, after the answers, and counts in the sums", () => {
  const answer = { person: "a", session: "s", conversation: "1", entry: 1, at: DAY + 5, provider: "p", model: "p/m", input: 1, output: 1, cacheRead: 0, cacheWrite: 0, tokens: 2, cost: 1 };
  const beside = { session: "s", day: DAY, what: "warming", model: "p/m", tokens: 40, cost: 0.5 };
  const found = rowsOf([answer], { from: DAY, to: DAY + 86_400_000, grain: "day" }, [beside, { ...beside, day: DAY - 86_400_000 }]);
  assert.deepEqual(found.rows, [
    { at: DAY, model: "p/m", tokens: 2, cost: 1, chats: 1 },
    { at: DAY, model: "p/m", what: "warming", tokens: 40, cost: 0.5, chats: 1 },
  ]);
  assert.deepEqual(found.totals, { tokens: 42, cost: 1.5, chats: 1 });
});

test("a rounding crumb is no money", () => {
  assert.equal(restOf(0.1 + 0.2, 0.3), 0);
  assert.equal(restOf(1, 2), 0);
});
