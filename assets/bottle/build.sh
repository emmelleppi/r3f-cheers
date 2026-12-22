#!/bin/sh
# Rebuilds bottle.blend and public/bottle.glb. Needs Baku (https://github.com/anomalyco/baku).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
ba="${BA:-$(command -v ba || echo "$HOME/.local/bin/ba")}"
run() { "$ba" --session liquid-bottle "$@"; }

run script "$here/build.ts" --root "$here" --module_paths "$here" --params "{\"out\":\"$here\"}"
run asset.export --path "$here/../../public/bottle.glb" --format GLB --objects '["Glass","Lettering","Cap"]'
chmod 644 "$here/../../public/bottle.glb"
[ "${KEEP:-}" ] || run session.shutdown
