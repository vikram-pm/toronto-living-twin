import { defineAdapter } from '../../core/adapter.ts';
import { inBounds, type Entity, type EntityKind } from '../../../../shared/model.ts';
import { vehiclePositions } from './_gtfs.ts';

/** TTC surface fleet (buses and streetcars), GTFS-realtime from the TTC's BusTime system.
 *  Licence: Open Government Licence – Toronto. The subway is not in this feed. */
const FEED = 'https://bustime.ttc.ca/gtfsrt/vehicles';
const TTC_RED = '#DA251D';

/** Streetcar routes are the 500s (and the 300-series night cars); everything else on this feed is a bus. */
export function ttcKind(route: string | undefined): EntityKind {
  const n = Number.parseInt(route ?? '', 10);
  return (n >= 500 && n < 600) || n === 301 || n === 304 || n === 305 || n === 306 || n === 310 ? 'lightrail' : 'bus';
}

export default defineAdapter({
  id: 'ttc-vehicles',
  intervalMs: 10e3,
  staleAfterMs: 90e3,
  async poll(ctx) {
    const { t: feedT, vehicles } = vehiclePositions(await ctx.buffer(FEED, { headers: { accept: 'application/x-protobuf' } }));
    const now = Date.now(), out: Entity[] = [];
    for (const v of vehicles) {
      const t = v.t ?? feedT ?? now;
      if (!inBounds(v.lat, v.lon, 0.05) || now - t > 15 * 60e3) continue;
      const kind = ttcKind(v.route), streetcar = kind === 'lightrail';
      out.push({
        id: 'ttc-vehicles:' + (v.id || v.label || `${v.route}-${v.lat}-${v.lon}`), kind, source: 'ttc-vehicles', basis: 'observed',
        label: `${streetcar ? 'Streetcar' : 'Route'} ${v.route ?? ''}`.trim(),
        lat: v.lat, lon: v.lon, heading: v.bearing, speed: v.speed, t, expires: now + 5 * 60e3,
        props: { route: v.route, color: TTC_RED, textColor: '#FFFFFF', vehicle: v.label ?? v.id, trip: v.trip, stop: v.stop, occupancy: v.occupancy, url: 'https://www.ttc.ca/' },
      });
    }
    if (!out.length) throw new Error('no TTC vehicles in bounds');
    ctx.setEntities(out);
  },
});
