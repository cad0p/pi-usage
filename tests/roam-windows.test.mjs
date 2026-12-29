import test from "node:test";
import assert from "node:assert/strict";
import { rowsOf, usedUpOf, waitsFor } from "../roam/windows.ts";

const window = (name, percent, renewsIn) => ({ id: name || "own", name, label: name, note: "", left: { percent, tone: "ok" }, ...(renewsIn === undefined ? {} : { renewsIn }) });
const account = (...windows) => ({ windows });

test("an account with something left in every window waits for nothing", () => {
  assert.equal(waitsFor(account(window("5h", 40, 60), window("week", 70, 900))), undefined);
  assert.equal(waitsFor(account()), undefined);
});

test("used-up 5 hours don't end the week", () => {
  const one = account(window("5h", 0, 60), window("week", 70, 900));
  assert.equal(waitsFor(one), undefined);
  assert.equal(rowsOf(one).length, 2);
});

test("a used-up week is what the account waits for, and the 5 hours beside it get no row", () => {
  const one = account(window("5h", 100, 60), window("week", 0, 900), window("month", 50, 9000));
  assert.equal(waitsFor(one).name, "week");
  assert.deepEqual(rowsOf(one).map(({ name }) => name), ["week", "month"]);
});

test("of a used-up week and month, the longer one counts", () => {
  assert.equal(usedUpOf(account(window("week", 0, 900), window("month", 0, 9000))).name, "month");
});

test("with every window empty and none of them a known length, it waits for the first to renew", () => {
  const late = { ...window("", 0, 900), id: "late" };
  const soon = { ...window("", 0, 60), id: "soon" };
  const unknown = { ...window("", 0), id: "unknown" };
  assert.equal(waitsFor(account(unknown, late, soon)).id, "soon");
});

test("a window without a percentage isn't an empty one", () => {
  const { left, ...silent } = window("", 0, 60);
  assert.equal(waitsFor(account(silent)), undefined);
});
