# Data sources

Generated 2026-12-09 16:35 UTC by `npm run registry` from `registry/*.json`. Do not edit by hand; edit the registry.

**16 sources investigated.** 12 integrated with no credentials, 4 integrated but waiting for a key, 0 baked into the city, 0 verified but not integrated, 0 restricted by terms or access, 0 unavailable, 0 rejected.

Classes: *live*, *near-real-time*, *scheduled*, *historical*, *static*, *simulated*. "Age" is how old the newest observation was when we last heard from the source. Full fields (endpoints, limits, licenses, caveats) are in the registry files and in the app under data sources.

## Waiting for a key

| Source | What it adds | To activate |
|---|---|---|
| Ships on western Lake Ontario (AISStream, free key) | AIS position and static messages over websocket | AISSTREAM_API_KEY (free at aisstream.io) |
| Ships via AISHub (contributors only) | Latest vessel positions JSON | AISHUB_USERNAME (run and share an AIS receiver) |
| TomTom live road speeds (optional) | Vector flow tiles: speed relative to free flow | TOMTOM_API_KEY (free at developer.tomtom.com) |
| TomTom live incidents (optional) | JSON incidents with geometry and delay | TOMTOM_API_KEY (free at developer.tomtom.com) |

## Integrated (12)

| Source | Provider | Class | State | Age | Response | License | Known limitations |
|---|---|---|---|---|---|---|---|
| [Air quality (CAMS via Open-Meteo)](https://docs.airnowapi.org/) | EPA AirNow file + CAMS via Open-Meteo | near-real-time | – | – | 0.93 s (1.4 MB file), 0… | US Government work, public domain; CAMS via Open-Meteo CC B… | Official AQI is area-wide; concentrations are modelled. No open pollen source was found for Toronto; not yet re-tested. |
| [Aircraft within 60 nm of downtown Toronto](https://github.com/adsbfi/opendata) | adsb.fi / adsb.lol | live | – | – | ~0.2 s HTTP, position a… | adsb.fi: personal, non-commercial use, must cite and link a… | PIA, LADD, military, government, police, medical and unowned rotorcraft are withheld. Private aircraft carry a salted id and no registratio… |
| [City of Toronto road closures and restrictions](https://open.toronto.ca/dataset/road-restrictions/) | City of Toronto, Transportation Services | live | – | – | – | Open Government Licence – Toronto | City roads only. Submitted by permit applicants and not field-verified, so actual site conditions may differ. |
| [Street speeds measured by TTC buses and streetcars](https://open.toronto.ca/dataset/ttc-bustime-real-time-next-vehicle-arrival-nvas/) | Toronto Transit Commission (derived her… | live | – | – | – | Open Government Licence – Toronto | Only streets with TTC surface routes. Each speed is a vehicle's last ~2 minutes of travel, stops and red lights included, so it is compared… |
| [Bike Share Toronto docks](https://tor.publicbikesystem.net/customer/gbfs/v2/gbfs.json) | Bike Share Toronto (PBSC) | live | – | – | – | Bike Share Toronto open data licence | Docks only; bikes in use are not shown. |
| [TTC live buses and streetcars](https://open.toronto.ca/dataset/ttc-bustime-real-time-next-vehicle-arrival-nvas/) | Toronto Transit Commission | live | – | – | – | Open Government Licence – Toronto | Surface routes only; the subway is not in this feed. Streetcar vs bus is inferred from the route number. |
| [Open Waters AIS](https://openwaters.io/api/ais/) | Open Waters | live | – | – | median 40 s, 90% under … | Free personal use, beta, no SLA. Volunteer-receiver data CC… | Depends on volunteer receivers near the harbor; one station supplies most positions. Aids to navigation and base stations are dropped. Boat… |
| [Don River at Todmorden](https://api.weather.gc.ca/collections/hydrometric-realtime) | Environment and Climate Change Canada | live | – | – | – | Open Government Licence – Canada | Provisional real-time data. |
| [Lake Ontario level at Toronto Harbour](https://api-iwls.dfo-mpo.gc.ca/swagger-ui/index.html) | Fisheries and Oceans Canada, Canadian H… | live | – | – | – | CHS IWLS licence (free) | Non-tidal lake; the level moves slowly by season and with wind set-up. |
| [Current weather at Billy Bishop (CYTZ) + Open-Meteo](https://www.weather.gov/documentation/services-web-api) | NWS + aviationweather.gov + Open-Meteo | live | – | – | 0.12 s NWS, 0.45 s AWC,… | US Government work, public domain; Open-Meteo CC BY 4.0, no… | Newest of the two KBOS reports wins; Open-Meteo (HRRR and others) fills upper cloud, precipitation and snow depth. Ceilometer sees only the… |
| [Open-Meteo forecast for Toronto](https://open-meteo.com/en/docs) | Open-Meteo + RCC-ACIS | scheduled | – | – | 0.13 s; ACIS 0.20 s | Open-Meteo CC BY 4.0 non-commercial; ACIS public | Forecast values are model output. ACIS reports M until the day closes; model fills those. Retargeted to Toronto; not yet re-tested. |
| [US NEXRAD composite over Lake Ontario (IEM)](https://mesonet.agron.iastate.edu/ogc/) | Iowa Environmental Mesonet | live | – | – | 0.26 s; frame 2 min old | NOAA data public domain; IEM asks for credit (as commonly p… | Proxy WMS-T images for canvas use, or use the tiles. Retargeted to Toronto; not yet re-tested. |
