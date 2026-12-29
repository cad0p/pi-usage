#!/usr/bin/env node
// Copy the modules the piercloud bb and Pi Roam halves need into bb/lib/ and roam/lib/, byte for byte
// (but for the one in `own` below).
//
// bb installs a path plugin by copying its directory and bundling it, so bb/
// cannot import ../src: the copy would not carry it. This script walks the
// relative imports of the halves' entries and copies every module they reach
// into <half>/lib/<same path>, so the slice's panels run the very parsers the
// laptop's /usage runs. `--check` fails when a copy differs from src/ (run it
// before a release; the release workflow runs it too).
//
// `--plain <lib> <version>` writes the modules of the npm package's own Pi Roam plugin (roam/plain) there instead: the
// engine that reads this machine's credentials is among them, and no slice gets it.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const plain = process.argv[2] === "--plain" ? process.argv.slice(3) : undefined;
const entries = plain
  ? ["src/plain-usage.js", "src/pc/relay-usage.js", "src/pc/home-line.js", "src/providers/mistral.js", "src/render/theme.js"]
  : ["src/pc/relay-usage.js", "src/pc/relay-read.js", "src/pc/gate-usage.js", "src/pc/home-line.js", "src/model.js", "src/render/theme.js"];
// The one module a half brings itself, because its host refuses the shared one's bytes.
const own = { roam: { "src/package-version.js": "roam/package-version.js" } };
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

if (plain) {
  const [lib, version] = plain;
  for (const file of seen) {
    const rel = relative(root, file);
    const dest = join(lib, rel);
    mkdirSync(dirname(dest), { recursive: true });
    // Its own words for the version, as in `own`; this plugin asks the providers itself, so they are told it.
    const said = `export const packageVersion = () => ${JSON.stringify(version)};\n`;
    writeFileSync(dest, rel === "src/package-version.js" ? said : readFileSync(file));
  }
  process.exit(0);
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
}

let drift = 0;
for (const half of ["bb", "roam"]) {
  const lib = join(root, half, "lib");
  const wanted = new Set();
  for (const file of [...seen].sort()) {
    const rel = relative(root, file);
    const dest = join(lib, rel);
    wanted.add(dest);
    const source = own[half]?.[rel] ?? rel;
    const bytes = readFileSync(join(root, source));
    if (check) {
      if (!existsSync(dest) || !readFileSync(dest).equals(bytes)) {
        console.error("drift: " + half + "/lib/" + rel + " differs from " + source);
        drift++;
      }
      continue;
    }
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
  for (const extra of walk(lib)) {
    if (wanted.has(extra)) continue;
    if (check) {
      console.error("drift: " + half + "/lib/" + relative(lib, extra) + " is not reached from the entries");
      drift++;
    } else {
      rmSync(extra);
    }
  }
}

if (check && drift > 0) process.exit(1);
console.log((check ? "checked " : "vendored ") + seen.size + " modules into bb/lib and roam/lib");
