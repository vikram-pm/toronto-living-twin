import { defineAdapter, ts } from '../../core/adapter.ts';
import type { Entity } from '../../../../shared/model.ts';
import { readings } from './_readings.ts';

/** Lake Ontario at Toronto Harbour (CHS station 13320) and the Don River at Todmorden (ECCC 02HC024).
 *  The renderer's water plane follows env('tide').levelMsl, so the lake level drives it here: the lake
 *  rises and falls (slowly, by season and with wind set-up), it does not tide. Checked live 2026-12-03. */
const IWLS = 'https://api-iwls.dfo-mpo.gc.ca/api/v1/stations/5cebf1e43d0f4a073c4bc3e5';
/** Chart datum for Lake Ontario is 74.20 m IGLD 1985 (station metadata). */
const CHART_DATUM_IGLD = 74.2;
/** Long-term mean level, about 74.75 m IGLD 1985, i.e. 0.55 m above chart datum. */
const MEAN_ABOVE_CD = 0.55;
/** Record high at Toronto: 1.84 m above chart datum (May 2019, station metadata). The 2017 and 2019 highs flooded the Islands. */
const RECORD_ABOVE_CD = 1.84;
const r = (v: number, n = 3) => Math.round(v * 10 ** n) / 10 ** n;

const lake = defineAdapter({
  id: 'lake-ontario-toronto',
  intervalMs: 5 * 60e3,
  staleAfterMs: 60 * 60e3,
  async poll(ctx) {
    const to = new Date(), from = new Date(to.getTime() - 48 * 3600e3), iso = (d: Date) => d.toISOString().slice(0, 19) + 'Z';
    const d = await ctx.json<any[]>(`${IWLS}/data?time-series-code=wlo&from=${iso(from)}&to=${iso(to)}`);
    const rows = (d ?? []).filter((x) => Number.isFinite(x?.value)).map((x) => ({ t: ts(x.eventDate)!, m: +x.value })).filter((x) => x.t);
    const last = rows.at(-1); if (!last) throw new Error('no recent Toronto lake level');
    const day = rows.find((x) => x.t >= last.t - 24 * 3600e3), change24h = day ? last.m - day.m : undefined;
    const curve = rows.filter((_, i) => i % 10 === 0).map((x) => ({ t: x.t, m: r(x.m) }));
    const value = {
      levelM: r(last.m), levelIgld: r(last.m + CHART_DATUM_IGLD, 2), levelMsl: r(last.m - MEAN_ABOVE_CD), change24hM: change24h === undefined ? undefined : r(change24h),
      trend: change24h === undefined ? undefined : change24h > 0.01 ? 'rising' : change24h < -0.01 ? 'falling' : 'steady',
      recordHighM: RECORD_ABOVE_CD, belowRecordM: r(RECORD_ABOVE_CD - last.m), curve, datum: 'Chart datum (74.20 m IGLD 1985)', station: 'CHS 13320 Toronto',
    };
    ctx.env('tide', JSON.parse(JSON.stringify(value)), last.t);
    const e: Entity = {
      id: 'lake-ontario-toronto:13320', kind: 'gauge', source: 'lake-ontario-toronto', basis: 'observed', label: 'Toronto Harbour water level', lat: 43.639771, lon: -79.380286, t: last.t,
      props: { readings: readings([['Lake level', last.m + CHART_DATUM_IGLD, 'm IGLD 1985'], ['Above chart datum', last.m, 'm'], ['Below 2019 record', RECORD_ABOVE_CD - last.m, 'm']]), status: value.trend, url: 'https://www.tides.gc.ca/en/stations/13320' },
    };
    ctx.setEntities([e]);
  },
});

const don = defineAdapter({
  id: 'don-river',
  intervalMs: 10 * 60e3,
  staleAfterMs: 2 * 3600e3,
  async poll(ctx) {
    const d = await ctx.json<any>('https://api.weather.gc.ca/collections/hydrometric-realtime/items?STATION_NUMBER=02HC024&f=json&limit=1&sortby=-DATETIME');
    const f = d.features?.[0], p = f?.properties, t = ts(p?.DATETIME);
    if (!p || !t) throw new Error('no Don River reading');
    const gauges = [{ id: '02HC024', name: 'Don River at Todmorden', lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], stageM: p.LEVEL, flowM3s: p.DISCHARGE, t }];
    ctx.env('rivers', JSON.parse(JSON.stringify({ gauges })), t);
    ctx.setEntities([{
      id: 'don-river:02HC024', kind: 'gauge', source: 'don-river', basis: 'observed', label: 'Don River at Todmorden', lat: gauges[0].lat, lon: gauges[0].lon, t,
      props: { readings: readings([['Water level', p.LEVEL, 'm'], ['Flow', p.DISCHARGE, 'm³/s']]), url: 'https://wateroffice.ec.gc.ca/report/real_time_e.html?stn=02HC024' },
    }]);
  },
});

export default [lake, don];
