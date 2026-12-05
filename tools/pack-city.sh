#!/bin/sh
# Package a baked area for a release or for copying to a server:  tools/pack-city.sh   (REGION=niagara for the Niagara area)
set -e
cd "$(dirname "$0")/.."
REGION=${REGION:-toronto}; if [ "$REGION" = toronto ]; then D=city; ENV=deploy/city.env; else D=city-$REGION; ENV=deploy/city-$REGION.env; fi
V=$(sed -n 's/.*"v":"\([0-9a-f]*\)".*/\1/p' web/public/$D/meta.json); [ -n "$V" ] || { echo "no baked $D; run REGION=$REGION sh tools/bake.sh"; exit 1; }
mkdir -p release; F=$REGION-city-$V.tar
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf "release/$F" -C web/public $D
S=$(sha256sum "release/$F" | cut -d' ' -f1)
printf 'CITY_FILE=%s\nCITY_SHA256=%s\n' "$F" "$S" > $ENV
ls -lh "release/$F"; echo "pinned in $ENV"
