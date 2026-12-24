import { readFileSync } from "node:fs";

/**
 * The version in this package's own package.json, or undefined where the file is not there (a vendored copy).
 *
 * On its own in this file because Pi Roam refuses a plugin that says import.meta: roam/lib/ gets
 * roam/package-version.js in its place (scripts/vendor-pc.mjs), and http.js stays the same bytes everywhere.
 *
 * @returns {string | undefined}
 */
export function packageVersion() {
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf-8")).version;
  } catch {
    return undefined;
  }
}
