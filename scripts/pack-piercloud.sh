#!/usr/bin/env bash
# Build the piercloud slice archive: pi-usage-<version>.tar.gz and its .sha256.
#
# The archive's root (no top directory) is what a slice unpacks into
# /opt/pc-extensions/usage/: piercloud.json, durable/ (pc-agentd loads
# durable/index.js), bb/ (bb installs it as a path plugin) and src/ (the
# durable half imports pi-usage's parsers from it; bb/lib is the vendored copy
# bb needs). Both manifests are stamped with package.json's version, so the
# halves and the npm package never skew.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-$root/dist-piercloud}
# The release passes its own calver version (0.11.6-20261214.0); a local
# build stamps package.json's.
version=${2:-$(node -p "require('$root/package.json').version")}
node "$root/scripts/vendor-piercloud.mjs" --check
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -r "$root/piercloud.json" "$root/durable" "$root/bb" "$root/src" "$root/LICENSE" "$stage/"
cp "$root/package.json" "$stage/package.json"
node -e '
const fs = require("fs");
const [dir, v] = process.argv.slice(1);
for (const f of ["piercloud.json", "bb/package.json"]) {
  const p = JSON.parse(fs.readFileSync(dir + "/" + f, "utf8"));
  p.version = v;
  fs.writeFileSync(dir + "/" + f, JSON.stringify(p, null, 2) + "\n");
}' "$stage" "$version"
mkdir -p "$out"
name="pi-usage-$version.tar.gz"
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='@0' -C "$stage" -czf "$out/$name" .
(cd "$out" && sha256sum "$name" > "$name.sha256")
echo "$out/$name"
