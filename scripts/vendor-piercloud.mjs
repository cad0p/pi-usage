#!/usr/bin/env node
// Copy the modules the piercloud bb half needs into bb/lib/, byte for byte.
//
// bb installs a path plugin by copying its directory and bundling it, so bb/
// cannot import ../src: the copy would not carry it. This script walks the
// relative imports of the bb half's entries and copies every module they reach
// into bb/lib/<same path>, so the slice's panel runs the very parsers the
// laptop's /usage runs. `--check` fails when a copy differs from src/ (run it
// before a release; the release workflow runs it too).
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entries = ["src/piercloud/relay-usage.js", "src/model.js"];
const lib = join(root, "bb", "lib");
const check = process.argv.includes("--check");

const seen = new Set();
const queue = entries.map((e) => join(root, e));
while (queue.length > 0) {
  const file = queue.shift();
  if (seen.has(file)) continue;
  seen.add(file);
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+["'](\.[^"']+)["']/gm)) {
    queue.push(resolve(dirname(file), m[1]));
  }
}

let drift = 0;
const wanted = new Set();
for (const file of [...seen].sort()) {
  const rel = relative(root, file);
  const dest = join(lib, rel);
  wanted.add(dest);
  const bytes = readFileSync(file);
  if (check) {
    if (!existsSync(dest) || !readFileSync(dest).equals(bytes)) {
      console.error("drift: bb/lib/" + rel + " differs from " + rel);
      drift++;
    }
    continue;
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, bytes);
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
}
for (const extra of walk(lib)) {
  if (wanted.has(extra)) continue;
  if (check) {
    console.error("drift: bb/lib/" + relative(lib, extra) + " is not reached from the entries");
    drift++;
  } else {
    rmSync(extra);
  }
}

if (check && drift > 0) process.exit(1);
console.log((check ? "checked " : "vendored ") + seen.size + " modules into bb/lib");
