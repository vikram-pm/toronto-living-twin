"""City of Toronto 3D Massing (open.toronto.ca/dataset/3d-massing): every building part in the City, LiDAR or site-plan heights.
Writes <out>/toronto_massing.parquet with Web Mercator (EPSG:3857) WKB footprints and a height above ground (m)."""
import sys, duckdb
src, out = sys.argv[1], sys.argv[2]
c = duckdb.connect(); c.execute("install spatial; load spatial")
c.execute(f"""copy (
  select case when MAX_HEIGHT > 0 then (AVG_HEIGHT + MAX_HEIGHT) / 2 else AVG_HEIGHT end as h, HEIGHT_SRC as src,
         ST_AsWKB(ST_Force2D(geom)) as wkb
  from ST_Read('/vsizip/{src}') where AVG_HEIGHT > 0 or MAX_HEIGHT > 0
) to '{out}/toronto_massing.parquet' (format parquet)""")
print('massing parts', c.execute(f"select count(*) from '{out}/toronto_massing.parquet'").fetchone()[0])
