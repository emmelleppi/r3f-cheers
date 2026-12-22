#!/bin/sh
# Rebuilds bottle.blend and public/bottle.glb. Needs Baku (https://github.com/anomalyco/baku).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
ba="${BA:-$(command -v ba || echo "$HOME/.local/bin/ba")}"
run() { "$ba" --session liquid-bottle "$@"; }

run script "$here/build.ts" --root "$here" --module_paths "$here" --params "{\"out\":\"$here\"}"
run asset.export --path "$here/bottle.glb" --format GLB --objects '["Glass","Lettering","Cap"]'
"$here/../../node_modules/.bin/gltfpack" -i "$here/bottle.glb" -o "$here/../../public/bottle.glb" -cc -kn -vpf
rm "$here/bottle.glb"
[ "${KEEP:-}" ] || run session.shutdown
