import { defineAdapter, distM } from '../../core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';
import { vehiclePositions } from '../transit/_gtfs.ts';

/** Street speeds measured by the TTC surface fleet. Every bus and streetcar reports its position; the distance it covers
 *  between reports, red lights and stops included, is how fast that street is moving right now (layovers at the end of a line are left out). Averaged over 12 minutes per ~200 m of
 *  street and direction, against what a TTC vehicle does on a clear street (≈20 km/h bus, ≈16 km/h streetcar). */
const FEED = 'https://bustime.ttc.ca/gtfsrt/vehicles';
const WINDOW = 12 * 60e3, CELL = 0.0018; // ~200 m
type Seen = { lat: number; lon: number; t: number; still: number };
type Cell = { s: { d: number; dt: number; t: number }[]; path: [number, number][]; road: string; ref: number };
const last = new Map<string, Seen>(), cells = new Map<string, Cell>();
const hue = (r: number) => r < 0.4 ? '#b3261e' : r < 0.6 ? '#e4572e' : r < 0.8 ? '#f2b134' : '#4caf6d';
const status = (r: number) => r < 0.4 ? 'Heavy' : r < 0.6 ? 'Slow' : r < 0.8 ? 'Moderate' : 'Moving freely';

export default defineAdapter({
  id: 'transit-speed',
  intervalMs: 30e3,
  staleAfterMs: 5 * 60e3,
  async poll(ctx) {
    const { vehicles } = vehiclePositions(await ctx.buffer(FEED, { headers: { accept: 'application/x-protobuf' } })), now = Date.now();
    for (const v of vehicles) {
      if (!v.id || !inBounds(v.lat, v.lon)) continue;
      const t = v.t ?? now, p = last.get(v.id);
      if (!p || t - p.t < 20e3 || t - p.t > 150e3) { if (!p || t !== p.t) last.set(v.id, { lat: v.lat, lon: v.lon, t, still: 0 }); continue; }
      const d = distM(p.lat, p.lon, v.lat, v.lon), dt = (t - p.t) / 1000; if (d / dt > 25) { last.set(v.id, { lat: v.lat, lon: v.lon, t, still: 0 }); continue; } // GPS jump
      const still = d < 8 ? p.still + dt : 0; last.set(v.id, { lat: v.lat, lon: v.lon, t, still });
      const mLat = (p.lat + v.lat) / 2, mLon = (p.lon + v.lon) / 2, brg = (Math.atan2(v.lon - p.lon, v.lat - p.lat) * 180 / Math.PI + 360) % 360;
      if (d < 8) { // standing: a red light or a stop counts as delay; past 2 min it is a layover at the end of the line and is ignored
        if (still > 120) continue;
        for (const k of [0, 1, 2, 3]) { const c = cells.get(`${Math.round(mLat / CELL)}:${Math.round(mLon / CELL)}:${k}`); if (c) c.s.push({ d: 0, dt, t }); }
        continue;
      }
      const key = `${Math.round(mLat / CELL)}:${Math.round(mLon / CELL)}:${Math.round(brg / 90) % 4}`, n = Number.parseInt(v.route ?? '', 10), streetcar = n >= 500 && n < 600;
      const c = cells.get(key) ?? { s: [], path: [], road: '', ref: streetcar ? 4.4 : 5.6 };
      c.s.push({ d, dt, t }); if (d > 60) c.path = [[+p.lat.toFixed(5), +p.lon.toFixed(5)], [+v.lat.toFixed(5), +v.lon.toFixed(5)]]; c.road = `Route ${v.route ?? ''}`.trim(); cells.set(key, c);
    }
    for (const [id, s] of last) if (now - s.t > 10 * 60e3) last.delete(id);
    const out: Entity[] = [];
    for (const [k, c] of cells) {
      c.s = c.s.filter((x) => now - x.t < WINDOW); if (!c.s.length) { cells.delete(k); continue; }
      if (c.s.length < 3 || c.path.length < 2) continue;
      const v = c.s.reduce((a, x) => a + x.d, 0) / Math.max(1, c.s.reduce((a, x) => a + x.dt, 0)),   // distance over time, so long waits weigh fully
        ratio = Math.round(Math.min(1, v / c.ref) * 100) / 100, [a, b] = c.path;
      out.push({ id: 'transit-speed:' + k, kind: 'roadsegment', source: 'transit-speed', basis: 'observed', label: `${status(ratio)} · ${Math.round(v * 3.6)} km/h`,
        lat: (a[0] + b[0]) / 2, lon: (a[1] + b[1]) / 2, t: Math.max(...c.s.map((x) => x.t)), expires: now + WINDOW,
        props: { path: c.path, ratio, color: hue(ratio), status: status(ratio), kmh: Math.round(v * 3.6), samples: c.s.length, via: c.road } });
    }
    if (!vehicles.length) throw new Error('no TTC vehicles');
    ctx.setEntities(out);
  },
});
