import test from "node:test";
import assert from "node:assert/strict";
import { evenOf, firstOf, rowsOf, usedUpOf, waitsFor } from "../roam/windows.ts";

const window = (name, percent, renewsIn) => ({ id: name || "own", name, label: name, note: "", used: { percent, tone: "ok" }, ...(renewsIn === undefined ? {} : { renewsIn }) });
const account = (...windows) => ({ windows });

test("an account with no window used up waits for nothing", () => {
  assert.equal(waitsFor(account(window("5h", 60, 60), window("week", 30, 900))), undefined);
  assert.equal(waitsFor(account()), undefined);
});

test("used-up 5 hours don't end the week", () => {
  const one = account(window("5h", 100, 60), window("week", 30, 900));
  assert.equal(waitsFor(one), undefined);
  assert.equal(rowsOf(one).length, 2);
});

test("a used-up week is what the account waits for, and the 5 hours beside it get no row", () => {
  const one = account(window("5h", 0, 60), window("week", 100, 900), window("month", 50, 9000));
  assert.equal(waitsFor(one).name, "week");
  assert.deepEqual(rowsOf(one).map(({ name }) => name), ["week", "month"]);
});

test("of a used-up week and month, the longer one counts", () => {
  assert.equal(usedUpOf(account(window("week", 100, 900), window("month", 100, 9000))).name, "month");
});

test("with every window used up and none of them a known length, it waits for the first to renew", () => {
  const late = { ...window("", 100, 900), id: "late" };
  const soon = { ...window("", 100, 60), id: "soon" };
  const unknown = { ...window("", 100), id: "unknown" };
  assert.equal(waitsFor(account(unknown, late, soon)).id, "soon");
});

test("a window without a percentage isn't a used-up one", () => {
  const { used, ...silent } = window("", 100, 60);
  assert.equal(waitsFor(account(silent)), undefined);
});

const HOUR = 3600;
const week = (percent, hoursLeft, more = {}) => ({ ...window("week", percent, hoursLeft * HOUR), lasts: 168 * HOUR, lapses: true, ...more });
const fiveHours = (percent, hoursLeft) => ({ ...window("5h", percent, hoursLeft * HOUR), lasts: 5 * HOUR, lapses: false });
const named = (id, ...windows) => ({ id, windows });
const first = (...accounts) => firstOf(accounts, 0)?.account.id;

test("use first: 52% used with 91% of the week gone, not 30% used with 6% gone", () => {
  const two = named("two", fiveHours(90, 0.5), week(52, 15.4));
  const three = named("three", fiveHours(59, 3), week(30, 157.2));
  assert.equal(evenOf(two.windows[1], 0), 91);
  assert.equal(evenOf(three.windows[1], 0), 6);
  assert.equal(first(three, two), "two");
  assert.equal(first(three), undefined);
});

test("a window whose length or end isn't known has no line and is never first", () => {
  const { lasts, ...endless } = week(10, 10);
  const { renewsIn, ...unknown } = week(10, 10);
  for (const one of [endless, unknown]) {
    assert.equal(evenOf(one, 0), undefined);
    assert.equal(first(named("one", one)), undefined);
  }
});

test("use first: 25 points behind even use, the most of them, and the clock counts", () => {
  assert.equal(first(named("one", week(25, 84))), "one");
  assert.equal(first(named("one", week(26, 84))), undefined);
  assert.equal(first(named("one", week(25, 84)), named("two", week(10, 84))), "two");
  assert.equal(firstOf([named("one", week(26, 84))], 4 * HOUR)?.account.id, "one");
});

test("use first: never hours, money or a key, nor what another used-up window blocks to its end", () => {
  assert.equal(first(named("one", fiveHours(0, 1))), undefined);
  assert.equal(first(named("one", week(10, 10, { lapses: false }))), undefined);
  assert.equal(first(named("one", week(10, 10), { ...window("month", 100, 100 * HOUR) })), undefined);
  assert.equal(first(named("one", fiveHours(100, 2), week(10, 10))), "one");
});
