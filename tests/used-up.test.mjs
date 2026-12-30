import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { accountIdsOf } from "../src/note-report.js";
import { noteUsedUp, USED_UP_FILE, usedUpUntil } from "../src/pc/used-up.js";

const NOW = Date.parse("2027-01-10T10:00:00Z");
const HOUR = 3_600_000;
const window = (id, usedPercent, hours) => ({ id, label: id, usedPercent, remainingPercent: usedPercent === null ? null : 100 - usedPercent, resetsAt: new Date(NOW + hours * HOUR).toISOString() });
const quota = (family, ...windows) => ({ family, ok: true, windows });

test("an account is used up until the last of its used-up windows renews", () => {
  assert.equal(usedUpUntil("anthropic", quota("claude", window("5h", 99.6, 2), window("weekly", 60, 50)), NOW), null);
  assert.equal(usedUpUntil("anthropic", quota("claude", window("5h", 100, 2), window("weekly", 60, 50)), NOW), NOW + 2 * HOUR);
  assert.equal(usedUpUntil("anthropic", quota("claude", window("5h", 100, 2), window("weekly", 100, 50)), NOW), NOW + 50 * HOUR);
  assert.equal(usedUpUntil("anthropic", quota("claude", window("5h", 100, -1)), NOW), null, "its time is over");
});

test("a window that isn't the whole account's says nothing about it", () => {
  assert.equal(usedUpUntil("mistral-2-api", quota("mistral", window("vibe", 100, 9), window("api", 10, 9)), NOW), null);
  assert.equal(usedUpUntil("mistral-2", quota("mistral", window("vibe", 100, 9), window("api", 10, 9)), NOW), NOW + 9 * HOUR);
  assert.equal(usedUpUntil("github-copilot", quota("copilot", window("premium", 100, 9)), NOW), null);
  assert.equal(usedUpUntil("openai-codex", quota("codex", window("5h", 100, 2), window("credits", null, 2)), NOW), null, "credits go on");
});

test("a read writes its own accounts anew and leaves the others", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-usage-used-up-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, USED_UP_FILE);
  const held = () => JSON.parse(readFileSync(file, "utf-8"));

  noteUsedUp(dir, [{ id: "a", quota: quota("claude", window("5h", 10, 2)) }], NOW);
  assert.throws(held, "nothing to say, so no file");
  const spent = quota("claude", window("5h", 100, 2));
  noteUsedUp(dir, [{ id: "a", quota: spent }, { id: "b", quota: spent }], NOW);
  assert.deepEqual(held(), { a: { until: NOW + 2 * HOUR, at: NOW }, b: { until: NOW + 2 * HOUR, at: NOW } });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  // "a" works again before its time; "b" got no numbers this time.
  noteUsedUp(dir, [{ id: "a", quota: quota("claude", window("5h", 3, 5)) }, { id: "b", quota: { ...spent, ok: false } }], NOW + HOUR);
  assert.deepEqual(Object.keys(held()), ["b"]);
  noteUsedUp(dir, [], NOW + 3 * HOUR);
  assert.deepEqual(held(), {});
  writeFileSync(file, "{ broken");
  noteUsedUp(dir, [{ id: "a", quota: spent }], NOW);
  assert.deepEqual(Object.keys(held()), ["a"]);
});

test("a result is named as in auth.json, and Claude Code's own sign-in isn't there", () => {
  assert.deepEqual(accountIdsOf({ family: "claude", slot: null }), ["anthropic"]);
  assert.deepEqual(accountIdsOf({ family: "claude", slot: "2" }), ["anthropic-2"]);
  assert.deepEqual(accountIdsOf({ family: "claude", slot: null, sourceKind: "claude-code" }), []);
  assert.deepEqual(accountIdsOf({ family: "mistral", slot: null, sharedSlots: [null, "2-work"] }), ["mistral", "mistral-2-work"]);
});
