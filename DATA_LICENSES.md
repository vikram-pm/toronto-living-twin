# Data licenses and attribution

The MIT license covers the code in this repository. It does not cover data. Every source keeps its own terms; the full record for each
is in `registry/*.json` and summarized in [DATA_SOURCES.md](DATA_SOURCES.md).

## The baked city

The downloadable city tiles combine several datasets. Because they include OpenStreetMap and Overture data, **the tile package is
offered under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/)**. Keep this attribution with it:

- © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL): streets, rail, land use, water, places, buildings
- [Overture Maps Foundation](https://overturemaps.org/) (ODbL): building footprints and heights, coastline
- Terrain Tiles (Mapzen, AWS Open Data): terrain

## Live feeds with conditions

| Source | Condition |
|---|---|
| TTC (BusTime GTFS-realtime) | City of Toronto Open Data Licence; no use of TTC marks or implied endorsement |
| Bike Share Toronto (GBFS) | City of Toronto Open Data Licence |
| Canadian Hydrographic Service, ECCC hydrometric | Open Government Licence – Canada |
| adsb.fi (aircraft) | Personal, non-commercial use, with citation and link. `AIRCRAFT_PROVIDER=adsb.lol` switches to ODbL data. |
| Open-Meteo (weather model) | CC BY 4.0, free tier is non-commercial |
| AISStream (ships) | Free key; terms of the provider |

## Not used

Sources whose terms or access controls rule this use out are recorded as `restricted` in the registry and are not contacted. Adapters for
sources without clear permission stay off until their operator confirms it.

Digital Twin is an independent personal project, not affiliated with or endorsed by the TTC, the City of Toronto, Niagara Parks or any data provider.
Names and marks belong to their owners.
