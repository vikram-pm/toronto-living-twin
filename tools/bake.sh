#!/bin/sh
# Rebuild the Toronto city from public sources. Needs: uv (or python3.12 + pip), curl, osmium-tool, ~3 GB disk, ~10 GB RAM.
# Runs in GitHub Actions (.github/workflows/bake-city.yml), or locally on a machine with internet access.
set -e
cd "$(dirname "$0")/.."; ROOT=$(pwd); REGION=${REGION:-toronto}; export REGION
if [ "$REGION" = toronto ]; then G=$ROOT/.geo; OUT=$ROOT/web/public/city; else G=$ROOT/.geo-$REGION; OUT=$ROOT/web/public/city-$REGION; fi
mkdir -p "$G/osm" "$G/overture" "$G/hag" "$G/ras" "$G/misc" "$OUT" "$ROOT/data"
V=$ROOT/.geo/venv; [ -x "$V/bin/python" ] || { uv venv -q --python 3.12 "$V"; uv pip install -q --python "$V/bin/python" -r tools/bake/requirements.txt; }
PY=$V/bin/python
get() { [ -s "$2" ] || curl -fsSL --retry 6 --retry-all-errors --retry-delay 20 --retry-max-time 900 -o "$2.part" "$1" && mv "$2.part" "$2"; }   # retries outages (refused connections too)
# OSM extracts: Geofabrik first, the openstreetmap.fr mirror if Geofabrik refuses connections (it sometimes blocks CI runners).
osm() { [ -s "$3" ] || curl -fsSL --retry 2 --retry-all-errors --retry-delay 10 -o "$3.part" "https://download.geofabrik.de/north-america/$1-latest.osm.pbf" && mv "$3.part" "$3" || get "https://download.openstreetmap.fr/extracts/north-america/$2-latest.osm.pbf" "$3"; }
# OpenStreetMap: Ontario extract, cut to the city bounds (tools/bake/geo.py) so the parse stays small.
mkdir -p "$ROOT/.geo/osm"; osm canada/ontario canada/ontario "$ROOT/.geo/osm/ontario.osm.pbf"
BB=$(cd tools/bake && "$PY" -c "from geo import *; print(f'{W-0.1},{S-0.08},{E+0.1},{N+0.08}')")
if [ "$REGION" = niagara ]; then
  # The Falls sit on the border: add New York State for the US side of the river.
  osm us/new-york us/new_york "$ROOT/.geo/osm/new-york.osm.pbf"
  [ -s "$G/osm/city.osm.pbf" ] || { osmium extract --overwrite -b "$BB" --strategy smart "$ROOT/.geo/osm/ontario.osm.pbf" -o "$G/osm/on.osm.pbf"; osmium extract --overwrite -b "$BB" --strategy smart "$ROOT/.geo/osm/new-york.osm.pbf" -o "$G/osm/ny.osm.pbf"; osmium merge --overwrite "$G/osm/on.osm.pbf" "$G/osm/ny.osm.pbf" -o "$G/osm/city.osm.pbf"; }
else
  [ -s "$G/osm/city.osm.pbf" ] || osmium extract --overwrite -b "$BB" --strategy smart "$ROOT/.geo/osm/ontario.osm.pbf" -o "$G/osm/city.osm.pbf"
fi
# Overture buildings (heights from OSM and ML) and water, including Lake Ontario.
[ -s "$G/overture/water.parquet" ] || "$PY" tools/bake/fetch_overture.py "$G/overture"
# City of Toronto 3D Massing (annual; LiDAR heights, tower and podium as separate parts) replaces Overture inside the City.
[ "$REGION" != toronto ] || get https://ckan0.cf.opendata.inter.prod-toronto.ca/dataset/387b2e3b-2a76-4199-8b3b-0b7d22e2ec10/resource/667237d6-4d3c-4cf3-8cb7-e91c48d59375/download/3dmassingshapefile_2025_wgs84.zip "$G/misc/massing.zip"
[ "$REGION" != toronto ] || [ -s "$G/misc/toronto_massing.parquet" ] || "$PY" tools/bake/fetch_massing.py "$G/misc/massing.zip" "$G/misc"
# No USGS LiDAR in Canada: rasters.py writes an empty height-above-ground grid and an empty DTM,
# fill_dtm.py fills the DTM from Terrarium terrain tiles and re-bases heights on Lake Ontario (74.75 m IGLD 1985).
[ -s "$G/osm/layers.pkl" ] || "$PY" tools/bake/osm_extract.py "$G/osm/city.osm.pbf" "$G/osm/layers.pkl"
[ -s "$G/ras/dtm10f.npy" ] || { "$PY" tools/bake/rasters.py "$G/hag" "$G/ras"; DATUM_M=74.75 "$PY" tools/bake/fill_dtm.py "$G/ras"; }
"$PY" tools/bake/bake.py "$G" "$OUT"
"$PY" tools/bake/shore.py "$G" "$OUT"
# Transit line shapes (streetcar tracks) are Phase 2: TTC static GTFS -> data/transit-shapes.json -> shapes.py.
# Until then the client gets an empty set and vehicles move point to point between reports.
[ -s "$OUT/shapes.json" ] || echo '{"rail":{},"bus":{}}' > "$OUT/shapes.json"
"$PY" tools/bake/codec.py "$OUT"
echo "City baked into $OUT"
