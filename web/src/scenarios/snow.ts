import { MU, obcRoofDesignKPa, roofLoadKPa, snowDensity, stoppingDistance, surface, type Surface } from './physics.ts';

/** Snowstorm model for Toronto's roads, roofs and transit, hour by hour.
 *  Roads follow the City's published winter service standards: when salting and plowing start, and how long one round takes,
 *  per road class (toronto.ca, Levels of snow clearing service). Surfaces set tyre friction and stopping distance; the snowpack's
 *  weight (density settling with age) is compared with the Ontario Building Code design roof load for Toronto. */

export interface SnowStorm { id: string; name: string; year: string; blurb: string; bursts: [startH: number, hours: number, cm: number][]; tempC: number; after: number; src: string }
export const SNOWSTORMS: SnowStorm[] = [
  { id: 'jan1999a', name: 'Jan 2, 1999 blizzard', year: '1999', bursts: [[0, 24, 40]], tempC: -6, after: 48,
    blurb: 'The storm that opened January 1999: about 40 cm in a day, with wind.', src: 'The Weather Network, This Day in Weather History' },
  { id: 'jan1999', name: 'January 1999, two weeks', year: '1999', bursts: [[0, 24, 40], [140, 12, 15], [215, 18, 25], [290, 24, 38]], tempC: -8, after: 72,
    blurb: 'About 118 cm in the first half of January 1999; the mayor called in the army. Storm timing here is approximate; the total matches the record.', src: 'Global News; CP24; Canadian Encyclopedia (Maclean’s, 1999)' },
  { id: 'heavy', name: 'Heavy overnight storm', year: 'typical', bursts: [[0, 10, 25]], tempC: -4, after: 30,
    blurb: 'A 25 cm overnight storm, the kind Toronto sees about once every two or three years (City storm type 3: 15–25 cm).', src: 'City of Toronto winter maintenance reports' },
];

type Cls = 'expressway' | 'arterial' | 'collector' | 'local';
/** City of Toronto service levels: plowing starts at this depth (cm) and one round takes this long (h); salting round (h). */
const STD: Record<Cls, { plowAt: number; plowH: number; saltH: number; left: number; kmh: number; afterStops?: boolean }> = {
  expressway: { plowAt: 2.5, plowH: 2, saltH: 2, left: 0, kmh: 90 },
  arterial: { plowAt: 5, plowH: 6, saltH: 4, left: 0, kmh: 50 },
  collector: { plowAt: 8, plowH: 8, saltH: 4, left: 1, kmh: 50 },
  local: { plowAt: 8, plowH: 14, saltH: 8, left: 2.5, kmh: 40, afterStops: true },
};
export const CLASSES = Object.keys(STD) as Cls[];

export interface SnowMeasures { brine: boolean; extraPlows: boolean; parkingBan: boolean; roofs: boolean; transit: boolean; warming: boolean }
export const SNOW_MEASURES: { id: keyof SnowMeasures; name: string; what: string; on: boolean }[] = [
  { id: 'brine', name: 'Pre-treat every road with brine', what: 'Anti-icing before the first flake on all road classes, not just expressways, hills and bridges: snow stays slushy instead of packing to ice.', on: false },
  { id: 'extraPlows', name: 'Call in extra plows (as in 1999)', what: 'Contractor fleets and the army add equipment: each plowing round finishes about 40 % sooner.', on: false },
  { id: 'parkingBan', name: 'Snow-route parking ban', what: 'Clear parked cars off major snow routes so plows can reach the curb: arterial and collector rounds about 15 % faster, no lanes lost to parked cars.', on: false },
  { id: 'roofs', name: 'Clear large flat roofs', what: 'Owners of warehouses, arenas and malls are ordered to remove roof snow once it passes 60 % of the design load.', on: false },
  { id: 'transit', name: 'TTC winter plan', what: 'Subway first, streetcar switch heaters on, buses moved to plowed routes: halves the transit slowdown.', on: false },
  { id: 'warming', name: 'Warming centres and wellness checks', what: 'Open warming centres and check on seniors living alone.', on: false },
];

export interface SnowHour { t: number; rate: number; pack: number; roofKPa: number; cls: Record<Cls, { cover: number; surf: Surface; mu: number; stop: number; speed: number }> }
export interface SnowSummary { peakPack: number; peakRoof: number; roofsOver: boolean; impassableH: Record<Cls, number>; worstStop: number; worstRisk: number; transitSlow: number; collisionRisk: number }

export function snowRun(st: SnowStorm, m: SnowMeasures): SnowHour[] {
  const end = Math.max(...st.bursts.map(([s, h]) => s + h)) + st.after, out: SnowHour[] = [];
  const rate = (t: number) => st.bursts.reduce((a, [s, h, cm]) => a + (t >= s && t < s + h ? cm / h : 0), 0);
  const fallen: number[] = []; let roofSWE = 0;   // kg/m²
  const road = Object.fromEntries(CLASSES.map((c) => [c, { cover: 0, plowEnd: -1, saltEnd: -1, salted: false }])) as Record<Cls, { cover: number; plowEnd: number; saltEnd: number; salted: boolean }>;
  for (let t = 0; t <= end; t++) {
    const r = rate(t); fallen.push(r);
    // undisturbed pack: every hour's snow settles from ~100 toward ~300 kg/m³ with age
    let pack = 0, swe = 0; for (let i = 0; i < fallen.length; i++) { const rho = snowDensity(t - i); pack += (fallen[i] / 100) * (100 / rho) * 100; swe += (fallen[i] / 100) * 100; }
    roofSWE += (r / 100) * 100; if (m.roofs && roofLoadKPa(1, roofSWE) > 0.6 * obcRoofDesignKPa) roofSWE *= 0.3;
    const cls = {} as SnowHour['cls'];
    for (const c of CLASSES) {
      const s = STD[c], q = road[c], k = (m.extraPlows ? 0.6 : 1) * (m.parkingBan && (c === 'arterial' || c === 'collector') ? 0.85 : 1);
      const brined = m.brine || c === 'expressway';
      if (r > 0 && q.saltEnd < 0) q.saltEnd = t + s.saltH;   // salting starts when snow first accumulates
      if (q.saltEnd >= 0 && t >= q.saltEnd) q.salted = true;
      q.cover += r * (q.salted || brined ? 0.65 : 1);       // salt melts part of what lands
      if (q.plowEnd < 0 && q.cover >= s.plowAt && (!s.afterStops || r < 0.2)) q.plowEnd = t + s.plowH * k;
      if (q.plowEnd >= 0 && t >= q.plowEnd) { q.cover = Math.min(q.cover, s.left + r); q.plowEnd = -1; }
      if (r === 0 && q.salted) q.cover = Math.max(0, q.cover - 0.15);   // salt keeps working once it stops
      const surf = surface(q.cover, q.salted || brined, st.tempC), mu = MU[surf], stop = stoppingDistance(s.kmh, mu);
      const speed = Math.max(0.2, Math.min(1, 1 - 0.03 * q.cover) * (surf === 'wet' ? 0.92 : surf === 'slush' ? 0.75 : surf === 'packed' ? 0.6 : 0.45) * (r > 1.5 ? 0.85 : 1));
      cls[c] = { cover: q.cover, surf, mu, stop, speed };
    }
    out.push({ t, rate: r, pack, roofKPa: roofLoadKPa(1, roofSWE), cls });
  }
  return out;
}
export function snowSummary(h: SnowHour[], m: SnowMeasures): SnowSummary {
  const impassableH = Object.fromEntries(CLASSES.map((c) => [c, h.filter((x) => x.cls[c].cover >= 15).length])) as Record<Cls, number>;
  const worst = h.reduce((a, x) => (x.cls.arterial.stop > a.cls.arterial.stop ? x : a), h[0]);
  const dry = stoppingDistance(STD.arterial.kmh, MU.dry), minSpeed = Math.min(...h.map((x) => x.cls.arterial.speed));
  const peakRoof = Math.max(...h.map((x) => x.roofKPa));
  // collision risk grows with stopping distance: relative to dry pavement, ^1.2 (model estimate, not a fitted statistic)
  const risk = (x: SnowHour) => Math.min(5, (x.cls.arterial.stop / dry) ** 1.2);
  return { peakPack: Math.max(...h.map((x) => x.pack)), peakRoof, roofsOver: peakRoof > obcRoofDesignKPa, impassableH, worstStop: worst.cls.arterial.stop, worstRisk: risk(worst),
    transitSlow: (1 - minSpeed) * (m.transit ? 0.5 : 1), collisionRisk: h.reduce((a, x) => a + risk(x), 0) / h.length };
}
export const DRY_STOP_50 = stoppingDistance(50, MU.dry);
