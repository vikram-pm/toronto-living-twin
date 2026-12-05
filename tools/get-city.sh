#!/bin/sh
# Install the baked areas (Toronto about 200 MB, Niagara much smaller), from a release or a local file:
#   tools/get-city.sh                        download the versions pinned in deploy/city*.env
#   tools/get-city.sh path/to/city.tar       use a file you already have (Toronto)
set -e
cd "$(dirname "$0")/.."
BASE=${CITY_URL:-https://github.com/vikram-pm/toronto-living-twin/releases/download/city}
SUM=$(command -v sha256sum >/dev/null && echo "sha256sum" || echo "shasum -a 256")
install() {   # $1 env file, $2 folder under web/public, $3 optional local tar
  . "$1"; T=$3; if [ -z "$T" ]; then mkdir -p release; T=release/$CITY_FILE; [ -s "$T" ] || { echo "downloading $BASE/$CITY_FILE"; curl -fL --retry 3 -o "$T.part" "$BASE/$CITY_FILE"; mv "$T.part" "$T"; }; fi
  echo "$CITY_SHA256  $T" | $SUM -c - || { echo "checksum mismatch"; exit 1; }
  mkdir -p web/public; rm -rf web/public/$2.new; mkdir web/public/$2.new; tar -xf "$T" -C web/public/$2.new --strip-components=1
  rm -rf web/public/$2.old; [ -d web/public/$2 ] && mv web/public/$2 web/public/$2.old; mv web/public/$2.new web/public/$2; rm -rf web/public/$2.old
  chmod -R a+rX web/public/$2; echo "$2: $CITY_FILE installed"
}
install deploy/city.env city "${1:-}"
[ ! -f deploy/city-niagara.env ] || install deploy/city-niagara.env city-niagara
