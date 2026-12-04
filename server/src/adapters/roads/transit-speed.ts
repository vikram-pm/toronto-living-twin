import { defineAdapter, distM } from '../../core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';
import { vehiclePositions } from '../transit/_gtfs.ts';

/** Street speeds measured by the TTC surface fleet. Every bus and streetcar reports its position; how far it got over its last
 *  ~2 minutes, red lights and stops included, is how fast that street is moving right now. Parked vehicles (layovers) are left out.
 *  Averaged over 12 minutes per ~200 m of street and direction, against a typical TTC trip speed (18 km/h bus, 14 km/h streetcar). */
const FEED = 'https://bustime.ttc.ca/gtfsrt/vehicles';
const WINDOW = 12 * 60e3, CELL = 0.0018, SPAN = 110e3; // ~200 m cells; each speed is a vehicle's last ~2 min of travel
type Fix = { lat: number; lon: number; t: number };
type Cell = { s: { v: number; t: number }[]; path: [number, number][]; road: string; ref: number };
const track = new Map<string, Fix[]>(), cells = new Map<string, Cell>();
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
      const t = v.t ?? now, tr = track.get(v.id) ?? [];
      if (tr.length && t <= tr[tr.length - 1].t) continue;
      tr.push({ lat: v.lat, lon: v.lon, t }); while (tr.length > 2 && t - tr[1].t >= SPAN) tr.shift(); track.set(v.id, tr);
      if (tr.length < 3 || t - tr[0].t < SPAN * 0.8 || t - tr[0].t > SPAN * 2) continue;
      let d = 0; for (let i = 1; i < tr.length; i++) d += distM(tr[i - 1].lat, tr[i - 1].lon, tr[i].lat, tr[i].lon);
      const dt = (t - tr[0].t) / 1000, sp = d / dt; if (sp > 25) { track.set(v.id, [tr[tr.length - 1]]); continue; }   // GPS jump
      if (d < 40) continue;   // parked: a layover at the end of the line, not traffic
      const p = tr[tr.length - 2], o = tr[0], mLat = (p.lat + v.lat) / 2, mLon = (p.lon + v.lon) / 2, brg = (Math.atan2(v.lon - o.lon, v.lat - o.lat) * 180 / Math.PI + 360) % 360;
      const key = `${Math.round(mLat / CELL)}:${Math.round(mLon / CELL)}:${Math.round(brg / 90) % 4}`, n = Number.parseInt(v.route ?? '', 10), streetcar = n >= 500 && n < 600;
      const c = cells.get(key) ?? { s: [], path: [], road: '', ref: streetcar ? 4.0 : 5.0 };
      c.s.push({ v: sp, t });
      const q = tr.length >= 3 ? tr[tr.length - 3] : p; if (distM(q.lat, q.lon, v.lat, v.lon) > 60) c.path = [[+q.lat.toFixed(5), +q.lon.toFixed(5)], [+p.lat.toFixed(5), +p.lon.toFixed(5)], [+v.lat.toFixed(5), +v.lon.toFixed(5)]];
      c.road = `Route ${v.route ?? ''}`.trim(); cells.set(key, c);
    }
    for (const [id, tr] of track) if (now - tr[tr.length - 1].t > 10 * 60e3) track.delete(id);
    const out: Entity[] = [];
    for (const [k, c] of cells) {
      c.s = c.s.filter((x) => now - x.t < WINDOW); if (!c.s.length) { cells.delete(k); continue; }
      if (c.s.length < 3 || c.path.length < 2) continue;
      const v = c.s.reduce((a, x) => a + x.v, 0) / c.s.length, ratio = Math.round(Math.min(1, v / c.ref) * 100) / 100, a = c.path[0], b = c.path[c.path.length - 1];
      out.push({ id: 'transit-speed:' + k, kind: 'roadsegment', source: 'transit-speed', basis: 'observed', label: `${status(ratio)} · ${Math.round(v * 3.6)} km/h`,
        lat: (a[0] + b[0]) / 2, lon: (a[1] + b[1]) / 2, t: Math.max(...c.s.map((x) => x.t)), expires: now + WINDOW,
        props: { path: c.path, ratio, color: hue(ratio), status: status(ratio), kmh: Math.round(v * 3.6), samples: c.s.length, via: c.road } });
    }
    if (!vehicles.length) throw new Error('no TTC vehicles');
    ctx.setEntities(out);
  },
});
