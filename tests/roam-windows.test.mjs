import test from "node:test";
import assert from "node:assert/strict";
import { evenOf, firstOf, rowsOf, usedUpOf, waitsFor } from "../roam/windows.ts";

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

const HOUR = 3600;
const week = (percent, hoursLeft, more = {}) => ({ ...window("week", percent, hoursLeft * HOUR), lasts: 168 * HOUR, lapses: true, ...more });
const fiveHours = (percent, hoursLeft) => ({ ...window("5h", percent, hoursLeft * HOUR), lasts: 5 * HOUR, lapses: false });
const named = (id, ...windows) => ({ id, windows });
const first = (...accounts) => firstOf(accounts, 0)?.account.id;

test("use first: 48% left with 9% of the week to go, not 70% left with 94% to go", () => {
  const two = named("two", fiveHours(10, 0.5), week(48, 15.4));
  const three = named("three", fiveHours(41, 3), week(70, 157.2));
  assert.equal(evenOf(two.windows[1], 0), 9);
  assert.equal(evenOf(three.windows[1], 0), 94);
  assert.equal(first(three, two), "two");
  assert.equal(first(three), undefined);
});

test("a window whose length or end isn't known has no line and is never first", () => {
  const { lasts, ...endless } = week(90, 10);
  const { renewsIn, ...unknown } = week(90, 10);
  for (const one of [endless, unknown]) {
    assert.equal(evenOf(one, 0), undefined);
    assert.equal(first(named("one", one)), undefined);
  }
});

test("use first: 25 points over even use, the most of them, and the clock counts", () => {
  assert.equal(first(named("one", week(75, 84))), "one");
  assert.equal(first(named("one", week(74, 84))), undefined);
  assert.equal(first(named("one", week(75, 84)), named("two", week(90, 84))), "two");
  assert.equal(firstOf([named("one", week(74, 84))], 4 * HOUR)?.account.id, "one");
});

test("use first: never hours, money or a key, nor what another empty window blocks to its end", () => {
  assert.equal(first(named("one", fiveHours(100, 1))), undefined);
  assert.equal(first(named("one", week(90, 10, { lapses: false }))), undefined);
  assert.equal(first(named("one", week(90, 10), { ...window("month", 0, 100 * HOUR) })), undefined);
  assert.equal(first(named("one", fiveHours(0, 2), week(90, 10))), "one");
});
