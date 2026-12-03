# Living Toronto — a live 3D twin of downtown Toronto

A real-time, three-dimensional miniature of downtown Toronto in the browser. TTC streetcars and buses, aircraft and ships move where
they really are; the sun, weather and Lake Ontario's level follow the real ones.

A portfolio project by Vikram Seenivasan, adapted from [Living Boston](https://github.com/RealMithrandir/living-boston)
(MIT, © its author). The renderer, server and adapter framework are theirs; the Toronto city bake, data adapters and flood/collateral
layer are this project's. The original README is in [docs/UPSTREAM_README.md](docs/UPSTREAM_README.md).

## Live sources (Phase 1)

| Layer | Source | Adapter |
|---|---|---|
| TTC buses & streetcars | TTC BusTime GTFS-realtime | `transit/ttc-vehicles.ts` |
| Bike Share Toronto docks | GBFS v2 | `transit/bikeshare-toronto.ts` |
| Lake Ontario level | Canadian Hydrographic Service, station 13320 | `env/lake-ontario.ts` |
| Don River level & flow | ECCC hydrometric 02HC024 | `env/lake-ontario.ts` |
| Weather, rain, snow, wind | Billy Bishop METAR + Open-Meteo | `env/weather.ts` |
| Radar | US NEXRAD composite (Buffalo reaches Toronto) | `env/weather.ts` |
| Aircraft | adsb.fi / adsb.lol | `air/aircraft.ts` |
| Ships | AISStream (free key: `AISSTREAM_API_KEY`) | `sea/ais.ts` |

Cars and pedestrians have no live position feeds; when added they will be simulated from City of Toronto counts and labelled so.
Boston-only adapters are kept for reference in `server/archive-boston/` and are not loaded.

## Run it

```sh
npm install
sh tools/get-city.sh      # downloads the baked city from this repo's "city" release
npm run build && npm start   # http://localhost:8787
```

**Bake the city** (once, or when the map changes): run the **Bake Toronto city** workflow in GitHub Actions. It pulls OpenStreetMap,
Overture Maps buildings and terrain tiles, bakes the tiles, publishes them to the `city` release and pins the checksum in `deploy/city.env`.
Locally: `npm run bake` (needs uv, osmium-tool, ~10 GB RAM).

Heights are relative to Lake Ontario's long-term mean (74.75 m IGLD 1985), so the lake is the renderer's "sea" and its water plane follows the live level.

## Open it in Blender (OpenUSD)

The bake also exports the city as OpenUSD. From the repo's **Releases → city**, download `toronto-usd-downtown.zip` (2.5 km around King & Bay;
start here) or `toronto-usd-full.zip`, unzip, then in Blender: **File → Import → Universal Scene Description**, pick `toronto.usda`.

`toronto.usda` is a root stage that sublayers `buildings.usdc`, `water.usdc` and `terrain.usdc` under `/Toronto` (Y-up, metres, x east,
z south, origin King & Bay). Vertex colours (`displayColor`) carry surface and facade types. Converter: `tools/bake/to_usd.py`.

## Roadmap

- **Phase 2:** streetcar track shapes from TTC static GTFS, Billy Bishop runways, street trees (City of Toronto tree inventory), neighbourhood boundaries.
- **Phase 3:** OpenUSD pipeline — bake to a USD stage (layers per source, `floodScenario` variant set, loan attributes on building prims) and export the web tiles from it.
- **Phase 4:** flood scenarios and mortgage-collateral exposure layer; simulated cars and pedestrians from traffic counts.

## Licences

Code: MIT (see `LICENSE`, upstream copyright retained). Data: each provider's own licence — OpenStreetMap (ODbL), Overture Maps,
TTC (Open Government Licence – Toronto), Government of Canada (OGL – Canada), Open-Meteo (CC BY 4.0), adsb.fi / adsb.lol (ODbL).
Not affiliated with or endorsed by the TTC, the City of Toronto or any data provider. Not for navigation or safety decisions.
