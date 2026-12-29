#!/usr/bin/env bash
# Build the Pi Roam archive: pi-usage-<version>-roam.tar.gz and its .sha256.
#
# The archive's root (no top directory) is the folder Pi Roam loads as its plugin pc.usage: roam/ with its vendored lib/,
# a package.json and the LICENSE. Reproducible: sorted names, fixed owner, mode and mtime, gzip without a name or a time.
#
#   pack-roam.sh [outdir] [version]            the archive
#   pack-roam.sh --folder <folder> [version]   the same folder for npm's prepack (chord.plugins names it)
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
folder=""
if [[ "${1:-}" == --folder ]]; then folder=${2:?--folder needs a folder}; shift; fi
out=${1:-$root/dist-pc}
version=${2:-$(node -p "require('$root/package.json').version")}
node "$root/scripts/vendor-pc.mjs" --check
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -r "$root/roam/." "$root/LICENSE" "$stage/"
rm "$stage/package-version.js" # lib/ holds it already
node -e '
const fs = require("fs");
const [dir, v] = process.argv.slice(1);
const write = (name, value) => fs.writeFileSync(dir + "/" + name, JSON.stringify(value, null, 2) + "\n");
write("plugin.json", { ...JSON.parse(fs.readFileSync(dir + "/plugin.json", "utf8")), version: v });
write("package.json", {
  name: "pc-usage", version: v, private: true, type: "module",
  peerDependencies: { "@earendil-works/pi-roam": "^1.10.0" },
});' "$stage" "$version"
if [[ -n "$folder" ]]; then
  rm -rf "${root:?}/$folder"
  mkdir -p "$root/$folder"
  cp -R "$stage/." "$root/$folder/"
  exit 0
fi
mkdir -p "$out"
name="pi-usage-$version-roam.tar.gz"
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='@0' --mode='u=rwX,go=rX' -C "$stage" -cf - . | gzip -9 -n > "$out/$name"
(cd "$out" && sha256sum "$name" > "$name.sha256")
echo "$out/$name"
