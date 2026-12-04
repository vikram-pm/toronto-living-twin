#!/bin/sh
# Rebuild the Toronto city from public sources. Needs: uv (or python3.12 + pip), curl, osmium-tool, ~3 GB disk, ~10 GB RAM.
# Runs in GitHub Actions (.github/workflows/bake-city.yml), or locally on a machine with internet access.
set -e
cd "$(dirname "$0")/.."; ROOT=$(pwd); G=$ROOT/.geo; OUT=$ROOT/web/public/city
mkdir -p "$G/osm" "$G/overture" "$G/hag" "$G/ras" "$G/misc" "$OUT" "$ROOT/data"
[ -x "$G/venv/bin/python" ] || { uv venv -q --python 3.12 "$G/venv"; uv pip install -q --python "$G/venv/bin/python" -r tools/bake/requirements.txt; }
PY=$G/venv/bin/python
get() { [ -s "$2" ] || curl -fsSL --retry 6 --retry-all-errors --retry-delay 20 --retry-max-time 900 -o "$2.part" "$1" && mv "$2.part" "$2"; }   # retries outages (refused connections too)
# OpenStreetMap: Ontario extract, cut to the city bounds (tools/bake/geo.py) so the parse stays small.
get https://download.geofabrik.de/north-america/canada/ontario-latest.osm.pbf "$G/osm/ontario.osm.pbf"
[ -s "$G/osm/city.osm.pbf" ] || osmium extract --overwrite -b -79.96,43.42,-79.16,43.87 --strategy smart "$G/osm/ontario.osm.pbf" -o "$G/osm/city.osm.pbf"
# Overture buildings (heights from OSM and ML) and water, including Lake Ontario.
[ -s "$G/overture/water.parquet" ] || "$PY" tools/bake/fetch_overture.py "$G/overture"
# City of Toronto 3D Massing (annual; LiDAR heights, tower and podium as separate parts) replaces Overture inside the City.
get https://ckan0.cf.opendata.inter.prod-toronto.ca/dataset/387b2e3b-2a76-4199-8b3b-0b7d22e2ec10/resource/667237d6-4d3c-4cf3-8cb7-e91c48d59375/download/3dmassingshapefile_2025_wgs84.zip "$G/misc/massing.zip"
[ -s "$G/misc/toronto_massing.parquet" ] || "$PY" tools/bake/fetch_massing.py "$G/misc/massing.zip" "$G/misc"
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
