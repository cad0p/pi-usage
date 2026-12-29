/** Usage on a person's own machine: the rows and clocks of src/plain-usage.js, and the Pi Roam plugin npm carries. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { localUsage } from "../src/plain-usage.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const START = Date.parse("2026-12-29T10:00:00Z");
const HOUR = 3_600_000;

const iso = (at) => new Date(at).toISOString();
const good = (family, at, more = {}) => ({
  family, label: family, account: "person@example.com", plan: null, ok: true, error: null, updatedAt: iso(at),
  windows: [{ id: "5h", label: "5h window", usedPercent: 40, remainingPercent: 60, resetsAt: iso(START + HOUR), resetsInSec: 3600, note: null }],
  ...more,
});
const bad = (family, at, error, more = {}) => ({ ...good(family, at), ok: false, error, windows: [], ...more });

/** A reader over answers by family; `asked` has the families of each read. */
function reader(answers) {
  const clock = { at: START };
  const asked = [];
  const collect = async ({ families, now }) => {
    asked.push(families);
    const byFamily = Object.fromEntries(families.map((family) => [family, answers[family]?.(now) ?? [bad(family, now, "none", { notConfigured: true })]]));
    return { generatedAt: iso(now), warnings: [], providers: Object.values(byFamily).flat(), byFamily };
  };
  return { clock, asked, read: localUsage({ collect, now: () => clock.at, env: {} }) };
}

test("Claude is asked every five minutes and the others every minute, also by a page that asks more often", async () => {
  const { clock, asked, read } = reader({ claude: (at) => [good("claude", at)], codex: (at) => [good("codex", at)] });
  await Promise.all([read(), read()]);
  assert.equal(asked.length, 1);
  clock.at = START + 10_000;
  await read(true);
  assert.equal(asked.length, 1);
  clock.at = START + 61_000;
  assert.deepEqual((await read()).map(({ id }) => id), ["claude", "codex"]);
  assert.equal(asked[1].includes("claude"), false);
  await read(true);
  assert.deepEqual(asked[2], ["claude"]);
});

test("each account is a row with its own name, and a provider nobody signed in to is none", async () => {
  const { read } = reader({
    claude: (at) => [good("claude", at, { slot: null }), good("claude", at, { slot: "2-work" })],
    mistral: (at) => [good("mistral", at, { slot: null, sharedSlots: [null, "2"] })],
    devin: (at) => [good("devin", at, { slot: null })],
  });
  const rows = await read();
  assert.deepEqual(rows.map(({ id, title }) => [id, title]), [
    ["claude", "claude · 1"],
    ["claude-2-work", "claude · work"],
    ["mistral", "mistral · 1 · 2"],
    ["devin", "devin"],
  ]);
});

test("a provider that fails for a moment keeps its last numbers, and an ended sign-in says so", async () => {
  let fails = false;
  const { clock, read } = reader({
    codex: (at) => [fails ? bad("codex", at, "rate limited (HTTP 429); retry in 60s") : good("codex", at)],
    mistral: (at) => [bad("mistral", at, "request timed out")],
    devin: (at) => [bad("devin", at, "HTTP 401: token rejected")],
  });
  const shown = async () => (await read()).map(({ id, reason, fetchedAt, quota }) => [id, reason, quota?.windows.length, id === "codex" ? fetchedAt : quota?.error]);
  const rest = [["mistral", "unanswered", undefined, undefined], ["devin", "", 0, "HTTP 401: token rejected"]];
  assert.deepEqual(await shown(), [["codex", "", 1, iso(START)], ...rest]);
  fails = true;
  clock.at = START + 120_000;
  assert.deepEqual(await shown(), [["codex", "unanswered", 1, iso(START)], ...rest]);
  // Its window began again meanwhile: the old percentage is not this window's.
  clock.at = START + HOUR + 1000;
  assert.equal((await read())[0].quota, null);
});

test("the Pi Roam plugin in the npm package stands alone and sends no e-mail address; a piercloud's has no engine", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "pi-usage-plain-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const folder = join(home, "usage");
  execFileSync("bash", [join(ROOT, "scripts/pack-roam.sh"), "--folder", folder, "1.2.3"], { stdio: "pipe" });

  const scripts = readdirSync(folder, { recursive: true }).map(String).filter((name) => /\.(js|tsx?)$/.test(name));
  for (const name of scripts) {
    const text = readFileSync(join(folder, name), "utf-8");
    // Pi Roam refuses to load a plugin with it.
    assert.doesNotMatch(text.replace(/^\s*(\/\/|\*).*$/gm, ""), /import\.meta/, name);
    for (const [, path] of text.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+["'](\.[^"']+)["']/gm)) {
      assert.ok(existsSync(join(folder, name, "..", path)), `${name} imports ${path}`);
    }
  }
  const { answerOfRows } = await import(pathToFileURL(join(folder, "answer.ts")).href);
  const { read } = reader({ codex: (at) => [good("codex", at)] });
  const answer = answerOfRows(await read());
  assert.equal(answer.accounts[0].top.percent, 60);
  assert.doesNotMatch(JSON.stringify(answer), /person@example/);

  const script = `const { read } = await import(${JSON.stringify(pathToFileURL(join(folder, "reading.ts")).href)}); console.log(JSON.stringify(await read({ fresh: false })));`;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { PATH: process.env.PATH, HOME: home }, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
  assert.match(JSON.parse(out).problem, /^No account is signed in on this machine yet\./);

  assert.equal(existsSync(join(ROOT, "roam/lib/src/engine.js")), false);
  assert.equal(existsSync(join(ROOT, "bb/lib/src/engine.js")), false);
});
