import type { City } from '../engine/tiles.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { depthDamage, manningDepth, rationalQ, scsRunoff, urbanCN, wetCN } from './physics.ts';
import { cellXZ, RESIDENT_M2, type Exposure } from './exposure.ts';

/** Flood model for Toronto: three kinds of water, each from physics on the real terrain.
 *  - Rain where it falls (pluvial): SCS runoff from every 40 m cell, minus what storm sewers carry away, collects in the
 *    terrain's depressions (pits found by priority-flood) up to their spill level.
 *  - Rivers (fluvial): Don and Humber peak flow by the rational method, depth by Manning's equation, laid along the
 *    valley floor found from the terrain. Hydrograph peaks one time-of-concentration after the rain's centre.
 *  - The lake: Lake Ontario's level plus wave run-up against the shore terrain.
 *  Simplified on purpose (no 2D shallow-water solver, no sewer network), so treat depths as screening estimates. */

export interface Storm { id: string; name: string; year: string; blurb: string; rainMm: number; hours: number; peakShare: number; saturated: boolean; lake: number; wave: number; basinShare: number; after: number; src: string }
export const STORMS: Storm[] = [
  { id: 'hazel', name: 'Hurricane Hazel', year: '1954', rainMm: 210, hours: 41, peakShare: 0.6, saturated: true, lake: 0.3, wave: 0.6, basinShare: 1, after: 36,
    blurb: 'About 210 mm fell on the Don and Humber watersheds from Oct 14 to midnight Oct 15, 1954, on ground already soaked; about 90 % ran off. 81 people died, most along the Humber.', src: 'Environment and Climate Change Canada, Flooding events in Canada: Ontario' },
  { id: 'jul2013', name: 'July 8, 2013 storm', year: '2013', rainMm: 126, hours: 2, peakShare: 1, saturated: false, lake: 0.4, wave: 0.3, basinShare: 0.75, after: 14,
    blurb: '126 mm at Pearson, mostly between 4:30 and 6:30 pm; 97 mm downtown. The DVP and a GO train at Pottery Road flooded; about $850 million in insured damage.', src: 'Environment Canada via U of T News; Insurance Bureau of Canada' },
  { id: 'lake2019', name: 'Record lake + storm', year: '2019', rainMm: 45, hours: 6, peakShare: 0.7, saturated: true, lake: 1.29, wave: 0.8, basinShare: 1, after: 18,
    blurb: 'Lake Ontario at its 2017/2019 record high, about 1.3 m above its long-term mean, with an onshore storm and moderate rain: the Islands and waterfront flood.', src: 'Fisheries and Oceans Canada water levels; TRCA' },
];

export interface FloodMeasures { portLands: boolean; sewers: boolean; green: boolean; closeRoads: boolean; evacuate: boolean; pumps: boolean }
export const FLOOD_MEASURES: { id: keyof FloodMeasures; name: string; what: string; on: boolean }[] = [
  { id: 'portLands', name: 'Port Lands flood protection', what: 'Built 2025: the new Don River mouth protects 174 ha of the Port Lands and eastern waterfront. Turn off to see the city before it.', on: true },
  { id: 'sewers', name: 'Bigger storm sewers', what: 'Basement Flooding Protection Program: sewers sized for a 100-year storm instead of the older 2-year standard (here 20 → 45 mm/h).', on: false },
  { id: 'green', name: 'Green roofs and permeable paving', what: 'Sponge-city retrofits: 15 % less hard surface in every block, so more rain soaks in.', on: false },
  { id: 'closeRoads', name: 'Close the DVP and underpasses early', what: 'On a TRCA flood watch, close the DVP, Bayview and flood-prone underpasses before water arrives, so no one drives into it.', on: false },
  { id: 'evacuate', name: 'Evacuate river floodplains', what: 'Order residents out of the Don and Humber floodplains ahead of the peak — the lesson of Raymore Drive in 1954.', on: false },
  { id: 'pumps', name: 'Portable pumps at hot spots', what: 'Pumps at Union Station, underpasses and the DVP lower standing water there by about half a metre.', on: false },
];

const RIV = [
  { name: 'Don', area: 360, tc: 8, B: 50, S: 0.0015, n: 0.045, base: 4,
    line: [[43.7040, -79.3575], [43.6950, -79.3605], [43.6860, -79.3622], [43.6780, -79.3632], [43.6700, -79.3610], [43.6640, -79.3592], [43.6590, -79.3566], [43.6540, -79.3556], [43.6500, -79.3560], [43.6470, -79.3562], [43.6468, -79.3470]] },
  { name: 'Humber', area: 903, tc: 12, B: 60, S: 0.002, n: 0.05, base: 6,
    line: [[43.7005, -79.5135], [43.6900, -79.5085], [43.6780, -79.5035], [43.6690, -79.5010], [43.6600, -79.4990], [43.6495, -79.4950], [43.6430, -79.4862], [43.6370, -79.4792], [43.6310, -79.4732], [43.6262, -79.4722]] },
] as const;
/** Places that flooded in past storms or sit low: their water depth is reported by name. Approximate positions. */
export const HOTSPOTS = [
  { name: 'DVP at Pottery Rd / Bayview', lat: 43.6838, lon: -79.3626, road: true },
  { name: 'GO Richmond Hill line, Pottery Rd', lat: 43.6832, lon: -79.3645, road: true },
  { name: 'Union Station', lat: 43.6453, lon: -79.3806, road: false },
  { name: 'Lake Shore Blvd at the Humber', lat: 43.6290, lon: -79.4730, road: true },
  { name: 'Raymore Drive (Humber)', lat: 43.7005, lon: -79.5135, road: false },
  { name: 'Port Lands / Lower Don', lat: 43.6460, lon: -79.3500, road: false },
  { name: 'Toronto Islands', lat: 43.6205, lon: -79.3760, road: false },
];
const PORT_LANDS = { s: 43.6380, n: 43.6560, w: -79.3640, e: -79.3300 };

const C = 40, X0 = toX(-79.56), X1 = toX(-79.25), Z0 = toZ(43.765), Z1 = toZ(43.6), NX = Math.ceil((X1 - X0) / C), NZ = Math.ceil((Z1 - Z0) / C), A = C * C;
const SEWER_OLD = 20, SEWER_NEW = 45, DT = 0.25;

export interface FloodState { t: number; depth: Float32Array; kind: Uint8Array /* 1 rain 2 river 3 lake */; vel: Float32Array /* m/s */; dx: Float32Array; dz: Float32Array /* unit flow direction */ }
export interface FloodImpact { areaKm2: number; buildings: number; residents: number; lifeRisk: number; damage: number; hot: { name: string; depth: number; road: boolean }[]; trapped: number }

export class FloodModel {
  readonly nx = NX; readonly nz = NZ; readonly x0 = X0; readonly z0 = Z0; readonly cell = C;
  private dem = new Float32Array(NX * NZ); private lake = new Uint8Array(NX * NZ); private imp = new Float32Array(NX * NZ);
  private pit = new Int32Array(NX * NZ); private pits = new Map<number, { spill: number; cls: Float32Array; dep: Float32Array; cells: Int32Array }>();
  private riverCell = new Int32Array(NX * NZ).fill(-1); private station: { r: number; bed: number; lat: number; dx: number; dz: number }[] = [];
  ready = false;
  constructor(private city: City, private ex: Exposure | null) {}

  /** One-off terrain analysis: elevations, lake, hard-surface share, depressions and their catchments, river beds. */
  build() {
    const { city, dem, lake } = this; let k = 0;
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++, k++) { const x = X0 + (i + 0.5) * C, z = Z0 + (j + 0.5) * C; dem[k] = city.height(x, z); lake[k] = city.isLake(x, z) ? 1 : 0; this.imp[k] = this.hard(x, z); }
    // priority-flood (Barnes 2014): spill level of every cell, outlets at the edge and the lake
    const F = new Float32Array(dem), seen = new Uint8Array(NX * NZ), heap = new Heap();
    for (let i = 0; i < NX * NZ; i++) { const x = i % NX, z = (i / NX) | 0; if (lake[i] || x === 0 || z === 0 || x === NX - 1 || z === NZ - 1) { seen[i] = 1; heap.push(i, F[i]); } }
    while (heap.size) { const c = heap.pop(), cx = c % NX, cz = (c / NX) | 0; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const x = cx + dx, z = cz + dz; if ((!dx && !dz) || x < 0 || z < 0 || x >= NX || z >= NZ) continue; const n = z * NX + x; if (seen[n]) continue; seen[n] = 1; F[n] = Math.max(dem[n], F[c]); heap.push(n, F[n]); } }
    // D8 on the raw terrain: every cell drains to the pit at the end of its steepest-descent path
    const rec = new Int32Array(NX * NZ);
    for (let c = 0; c < NX * NZ; c++) { const cx = c % NX, cz = (c / NX) | 0; let best = -1, bs = 0; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const x = cx + dx, z = cz + dz; if ((!dx && !dz) || x < 0 || z < 0 || x >= NX || z >= NZ) continue; const n = z * NX + x, s = (dem[c] - dem[n]) / Math.hypot(dx, dz); if (s > bs) { bs = s; best = n; } } rec[c] = best; }
    this.pit.fill(-2); const path: number[] = [];
    for (let c = 0; c < NX * NZ; c++) { if (this.pit[c] !== -2) continue; let p = c; path.length = 0; while (this.pit[p] === -2 && rec[p] >= 0) { path.push(p); p = rec[p]; } const end = this.pit[p] !== -2 ? this.pit[p] : (F[p] - dem[p] > 0.3 && !lake[p] ? p : -1); this.pit[p] = end; for (const q of path) this.pit[q] = end; }
    // each real depression: hard-surface classes of its catchment, and its floor elevations below the spill level
    const groups = new Map<number, { cls: number[]; dep: number[]; cells: number[] }>();
    for (let c = 0; c < NX * NZ; c++) { const p = this.pit[c]; if (p < 0 || lake[c]) continue; let g = groups.get(p); if (!g) groups.set(p, (g = { cls: [0, 0, 0, 0, 0], dep: [], cells: [] })); g.cls[Math.min(4, Math.floor(this.imp[c] * 5))]++; if (dem[c] < F[p] - 0.05) { g.dep.push(dem[c]); g.cells.push(c); } }
    for (const [p, g] of groups) if (g.cells.length >= 2) { const o = g.dep.map((_, i) => i).sort((a, b) => g.dep[a] - g.dep[b]); this.pits.set(p, { spill: F[p], cls: Float32Array.from(g.cls), dep: Float32Array.from(o.map((i) => g.dep[i])), cells: Int32Array.from(o.map((i) => g.cells[i])) }); }
    // rivers: stations every 40 m along each course, bed = lowest ground within 120 m, never rising downstream
    RIV.forEach((r, ri) => {
      const pts: [number, number, number][] = [];
      for (let s = 0; s + 1 < r.line.length; s++) { const [la, lo] = r.line[s], [lb, lp] = r.line[s + 1], ax = toX(lo), az = toZ(la), bx = toX(lp), bz = toZ(lb), n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 40)); for (let q = 0; q < n; q++) pts.push([ax + (bx - ax) * q / n, az + (bz - az) * q / n, la + (lb - la) * q / n]); }
      let prev = Infinity; const base = this.station.length;
      pts.forEach(([x, z, lat], q) => { let bed = Infinity; for (let dz = -120; dz <= 120; dz += 20) for (let dx = -120; dx <= 120; dx += 20) if (dx * dx + dz * dz <= 14400) bed = Math.min(bed, city.height(x + dx, z + dz)); bed = Math.min(bed, prev); prev = bed; const n = pts[Math.min(pts.length - 1, q + 1)], p0 = pts[Math.max(0, q - (q + 1 < pts.length ? 0 : 1))], ddx = n[0] - p0[0], ddz = n[1] - p0[1], l = Math.hypot(ddx, ddz) || 1; this.station.push({ r: ri, bed, lat, dx: ddx / l, dz: ddz / l }); });
      // cells within 650 m of the course take the nearest station (only the river's own bounding box is scanned)
      const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]), i0 = Math.max(0, Math.floor((Math.min(...xs) - 650 - X0) / C)), i1 = Math.min(NX - 1, Math.ceil((Math.max(...xs) + 650 - X0) / C)), j0 = Math.max(0, Math.floor((Math.min(...zs) - 650 - Z0) / C)), j1 = Math.min(NZ - 1, Math.ceil((Math.max(...zs) + 650 - Z0) / C));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = X0 + (i + 0.5) * C, z = Z0 + (j + 0.5) * C; let bd = 650 * 650, bi = -1; for (let q = 0; q < pts.length; q++) { const d = (pts[q][0] - x) ** 2 + (pts[q][1] - z) ** 2; if (d < bd) { bd = d; bi = q; } } if (bi >= 0) this.riverCell[j * NX + i] = base + bi; }
    });
    this.ready = true;
  }
  /** Share of hard surface in a cell: roofs from the exposure grid plus roads and paving (about a quarter of a built block). */
  private hard(x: number, z: number) {
    const e = this.ex; if (!e) return 0.55; const ix = Math.floor((x - e.x0) / e.cell), iy = Math.floor((-z - e.n0) / e.cell); if (ix < 0 || iy < 0 || ix >= e.w || iy >= e.h) return 0.3;
    const fp = e.footprint[iy * e.w + ix] / (e.cell * e.cell); return fp > 0 ? Math.min(0.95, 0.25 + fp) : 0.15;
  }

  /** Water everywhere at hour t of a storm (t < 0 is before it starts). */
  state(st: Storm, m: FloodMeasures, t: number): FloodState {
    const depth = new Float32Array(NX * NZ), kind = new Uint8Array(NX * NZ), vel = new Float32Array(NX * NZ), dxa = new Float32Array(NX * NZ), dza = new Float32Array(NX * NZ), cap = m.sewers ? SEWER_NEW : SEWER_OLD;
    // rain still standing per unit area for each hard-surface class: runoff in, sewers out, integrated in 15-minute steps
    const stand = [0, 0, 0, 0, 0].map((_, cl) => {
      const f = Math.max(0, (cl + 0.5) / 5 - (m.green ? 0.15 : 0)), cn = st.saturated ? wetCN(urbanCN(f)) : urbanCN(f); let s = 0, prevR = 0;
      for (let h = DT; h <= Math.max(0, t) + 1e-6; h += DT) { const R = scsRunoff(this.rain(st, h), cn); s = Math.max(0, s + (R - prevR) - cap * DT); prevR = R; }
      return s / 1000; // m
    });
    for (const [, p] of this.pits) {
      const vol = (p.cls[0] * stand[0] + p.cls[1] * stand[1] + p.cls[2] * stand[2] + p.cls[3] * stand[3] + p.cls[4] * stand[4]) * A; if (vol <= 0) continue;
      let L = p.dep[0], acc = 0, i = 0; // fill from the bottom: level where stored volume equals inflow, capped at the spill level
      while (i < p.dep.length) { const next = i + 1 < p.dep.length ? p.dep[i + 1] : p.spill, add = (next - p.dep[i]) * (i + 1) * A; if (acc + add >= vol) { L = p.dep[i] + (vol - acc) / ((i + 1) * A); break; } acc += add; i++; L = next; }
      L = Math.min(L, p.spill); for (let q = 0; q < p.dep.length && p.dep[q] < L; q++) { const c = p.cells[q]; depth[c] = L - p.dep[q]; kind[c] = 1; }
    }
    // rivers
    const h = RIV.map((r) => this.riverDepth(st, r, t));
    for (let c = 0; c < NX * NZ; c++) {
      const s = this.riverCell[c]; if (s < 0 || this.lake[c]) continue; const stn = this.station[s], wse = stn.bed + h[stn.r];
      if (m.portLands && stn.r === 0) { const x = X0 + ((c % NX) + 0.5) * C, z = Z0 + (((c / NX) | 0) + 0.5) * C; if (inBox(x, z, PORT_LANDS)) continue; }
      const d = wse - this.dem[c]; if (d > depth[c]) { depth[c] = d; kind[c] = 2; const r = RIV[stn.r]; vel[c] = Math.min(6, (1 / r.n) * Math.pow(Math.max(0, d), 2 / 3) * Math.sqrt(r.S)); dxa[c] = stn.dx; dza[c] = stn.dz; }   // Manning velocity at the local depth
    }
    // the lake, rising through the storm
    const lk = st.lake + st.wave * bell(t, st.hours * 0.6, st.hours);
    for (let c = 0; c < NX * NZ; c++) { if (this.lake[c]) continue; const d = lk - this.dem[c]; if (d > depth[c] && d > 0) { depth[c] = d; kind[c] = 3; vel[c] = 0.3 * Math.min(1, st.wave); dxa[c] = 0; dza[c] = 1; } }   // wave run-up surges toward the shore
    if (m.pumps) for (const hs of HOTSPOTS) this.around(hs.lat, hs.lon, 80, (c) => { depth[c] = Math.max(0, depth[c] - 0.5); });
    // only water above normal conditions counts: the rivers at base flow and the lake at its mean are not a flood
    const nrm = this.normal(m); for (let c = 0; c < depth.length; c++) if (nrm[c] > 0) { depth[c] = Math.max(0, depth[c] - nrm[c]); if (depth[c] < 0.05) { kind[c] = 0; vel[c] = 0; } }
    return { t, depth, kind, vel, dx: dxa, dz: dza };
  }
  private nrm: Float32Array | null = null;
  private normal(m: FloodMeasures) {
    if (this.nrm) return this.nrm; this.nrm = new Float32Array(NX * NZ);   // set first so the call below does not recurse
    const calm: Storm = { ...STORMS[0], rainMm: 0, lake: 0, wave: 0 }, out = this.state(calm, { ...m, pumps: false }, 0); this.nrm = out.depth; return this.nrm;
  }
  /** Cumulative rain (mm) by hour t: most of it in the storm's final, heaviest stretch. */
  rain(st: Storm, t: number) {
    if (t <= 0) return 0; if (t >= st.hours) return st.rainMm; const k = t / st.hours, a = 1 - st.peakShare;
    if (st.peakShare >= 1) return st.rainMm * k;   // a short burst: steady through its duration
    return st.rainMm * (k < 0.6 ? (a * k) / 0.6 : a + st.peakShare * ((k - 0.6) / 0.4));
  }
  /** River depth above its bed (m) at hour t: rational-method peak at one time of concentration after the rain's heavy part. */
  riverDepth(st: Storm, r: (typeof RIV)[number], t: number) {
    const heavy = st.rainMm * st.peakShare * st.basinShare, dur = Math.max(st.hours * (st.peakShare < 1 ? 0.4 : 1), 1), i = heavy / Math.max(dur, r.tc), Cc = st.saturated ? 0.9 : 0.55;
    const Qp = rationalQ(Cc, i, r.area), peakT = st.hours - dur / 2 + r.tc, Q = r.base + (Qp - r.base) * bell(t, peakT, r.tc * 1.6);
    return manningDepth(Q, r.B, r.S, r.n);
  }
  riverAt(st: Storm, name: 'Don' | 'Humber', t: number) { return this.riverDepth(st, RIV.find((x) => x.name === name)!, t); }
  peakFlow(st: Storm, name: 'Don' | 'Humber') { const r = RIV.find((x) => x.name === name)!, heavy = st.rainMm * st.peakShare * st.basinShare, dur = Math.max(st.hours * (st.peakShare < 1 ? 0.4 : 1), 1); return rationalQ(st.saturated ? 0.9 : 0.55, heavy / Math.max(dur, r.tc), r.area); }
  /** Index of the 40 m cell at a point, or −1 outside the model. */
  idx(x: number, z: number) { const i = Math.floor((x - X0) / C), j = Math.floor((z - Z0) / C); return i < 0 || j < 0 || i >= NX || j >= NZ ? -1 : j * NX + i; }
  /** A state between two hourly states, for smooth playback. */
  static lerp(a: FloodState, b: FloodState, k: number): FloodState {
    const n = a.depth.length, o: FloodState = { t: a.t + (b.t - a.t) * k, depth: new Float32Array(n), kind: new Uint8Array(n), vel: new Float32Array(n), dx: b.dx, dz: b.dz };
    for (let c = 0; c < n; c++) { o.depth[c] = a.depth[c] + (b.depth[c] - a.depth[c]) * k; o.vel[c] = a.vel[c] + (b.vel[c] - a.vel[c]) * k; o.kind[c] = b.kind[c] || a.kind[c]; }
    return o;
  }
  at(s: FloodState, x: number, z: number) { const i = Math.floor((x - X0) / C), j = Math.floor((z - Z0) / C); return i < 0 || j < 0 || i >= NX || j >= NZ ? 0 : s.depth[j * NX + i]; }
  private around(lat: number, lon: number, r: number, f: (c: number) => void) { const x = toX(lon), z = toZ(lat); for (let dz = -r; dz <= r; dz += C) for (let dx = -r; dx <= r; dx += C) { const i = Math.floor((x + dx - X0) / C), j = Math.floor((z + dz - Z0) / C); if (i >= 0 && j >= 0 && i < NX && j < NZ) f(j * NX + i); } }

  /** What a flood state means for the people and buildings in it. */
  impact(s: FloodState, m: FloodMeasures): FloodImpact {
    let area = 0; for (let c = 0; c < s.depth.length; c++) if (s.depth[c] > 0.15) area++;
    let buildings = 0, residents = 0, lifeRisk = 0, damage = 0; const e = this.ex;
    if (e) for (let i = 0; i < e.w * e.h; i++) {
      if (!e.buildings[i]) continue; const [x, z] = cellXZ(e, i), d = this.at(s, x, z); if (d < 0.3) continue;
      buildings += e.buildings[i]; const res = e.resFloor[i] / RESIDENT_M2, floors = e.floor[i] / Math.max(1, e.footprint[i]);
      residents += res * Math.min(1, 1.5 / Math.max(1, floors));   // people on flooded floors: basement and ground floor
      // value at about $2,500 per m² of floor; only the floors the water reaches (plus a basement) take damage
      damage += e.footprint[i] * Math.min(floors, 1 + d / 3.3) * 2500 * depthDamage(d) * 1.4;
      const ii = Math.floor((x - X0) / C), jj = Math.floor((z - Z0) / C), kd = ii >= 0 && jj >= 0 && ii < NX && jj < NZ ? s.kind[jj * NX + ii] : 0;
      if (d > 1 && kd === 2 && !m.evacuate) lifeRisk += res * Math.min(1, 1.5 / Math.max(1, floors));   // fast river water above 1 m is life-threatening
    }
    const hot = HOTSPOTS.map((p) => { let d = 0; this.around(p.lat, p.lon, 60, (c) => { d = Math.max(d, s.depth[c]); }); return { name: p.name, depth: d, road: p.road }; });
    // vehicles caught on flooded road hot spots in rush hour: ~120 per site per 30 cm of water, unless closed in time
    const trapped = m.closeRoads ? 0 : hot.filter((h) => h.road && h.depth >= 0.3).reduce((a, h) => a + Math.round(120 * Math.min(3, h.depth / 0.3)), 0);
    return { areaKm2: (area * A) / 1e6, buildings: Math.round(buildings), residents: Math.round(residents), lifeRisk: Math.round(lifeRisk), damage, hot, trapped };
  }
}
/** Flood hazard rating (DEFRA/Environment Agency FD2320): HR = d (v + 0.5) + DF, debris factor 0.5 where water is over 25 cm.
 *  Below 0.75 low hazard; 0.75–1.25 danger for some (children, the elderly); 1.25–2 danger for most; above 2 danger for all. */
export const hazardRating = (d: number, v: number) => (d <= 0.05 ? 0 : d * (v + 0.5) + (d > 0.25 ? 0.5 : 0));
export const HAZARD = [[0.75, 'Low', '#6fb0e0'], [1.25, 'Danger for some', '#f2b134'], [2, 'Danger for most', '#e4572e'], [99, 'Danger for all', '#9b1d20']] as const;
const bell = (t: number, peak: number, width: number) => { const u = (t - peak) / width; return t <= 0 ? 0 : Math.exp(-u * u * 2); };
const inBox = (x: number, z: number, b: { s: number; n: number; w: number; e: number }) => x > toX(b.w) && x < toX(b.e) && z < toZ(b.s) && z > toZ(b.n);

class Heap { // min-heap of cell ids by elevation
  private k: number[] = []; private v: number[] = []; get size() { return this.k.length; }
  push(id: number, val: number) { const k = this.k, v = this.v; let i = k.length; k.push(id); v.push(val); while (i) { const p = (i - 1) >> 1; if (v[p] <= val) break; k[i] = k[p]; v[i] = v[p]; i = p; } k[i] = id; v[i] = val; }
  pop() { const k = this.k, v = this.v, top = k[0], lk = k.pop()!, lv = v.pop()!; if (k.length) { let i = 0; const n = k.length; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && v[c + 1] < v[c]) c++; if (v[c] >= lv) break; k[i] = k[c]; v[i] = v[c]; i = c; } k[i] = lk; v[i] = lv; } return top; }
}
