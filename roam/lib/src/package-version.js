// Stands in for src/package-version.js in roam/lib/: Pi Roam refuses import.meta in a plugin script, and this half asks
// no provider itself (the relay does), so it sends no User-Agent that would need the version.
export function packageVersion() {
  return undefined;
}
