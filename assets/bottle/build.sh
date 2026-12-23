#!/bin/sh
# Rebuild all bottles, or just the drinks named on the command line.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
ba="${BA:-$(command -v ba || echo "$HOME/.local/bin/ba")}"
run() { "$ba" --session "liquid-bottle-$$" "$@"; }

[ "$#" -gt 0 ] || set -- beer cola water wine grog slurm
for drink do
  objects='["Glass","Cap"]'
  file="bottle-$drink"
  case "$drink" in
    beer) objects='["Glass","Lettering","Cap"]'; file=bottle ;;
    cola|water|wine|grog|slurm) ;;
    *) exit 1 ;;
  esac
  run script "$here/build.ts" --root "$here" --module_paths "$here" --params "{\"out\":\"$here\",\"name\":\"$drink\"}"
  run asset.export --path "$here/$drink.glb" --format GLB --objects "$objects"
  "$here/../../node_modules/.bin/gltfpack" -i "$here/$drink.glb" -o "$here/../../public/$file.glb" -cc -kn -vpf
  rm "$here/$drink.glb"
done
[ "${KEEP:-}" ] || run session.shutdown
