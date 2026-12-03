import { defineAdapter, ts } from '../../core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';

/** Bike Share Toronto docks (GBFS v2, PBSC). Autodiscovery checked 2026-12-03. */
const BASE = 'https://toronto.publicbikesystem.net/customer/gbfs/v2/en';
type Info = [id: string, name: string, lat: number, lon: number, capacity: number];
let info: Info[] | undefined, infoAt = 0;

export default defineAdapter({
  id: 'bikeshare-toronto',
  intervalMs: 60e3,
  async poll(ctx) {
    if (!info || Date.now() - infoAt > 6 * 3600e3) {
      const d = await ctx.json<any>(`${BASE}/station_information`);
      info = d.data.stations.map((s: any): Info => [String(s.station_id), s.name, s.lat, s.lon, s.capacity]); infoAt = Date.now();
    }
    const s = await ctx.json<any>(`${BASE}/station_status`), by = new Map<string, any>(s.data.stations.map((x: any) => [String(x.station_id), x])), feed = ts(s.last_updated)!;
    const out: Entity[] = [];
    for (const [id, name, lat, lon, capacity] of info!) {
      const x = by.get(id); if (!x || x.is_installed === 0 || x.is_installed === false || !lat || !inBounds(lat, lon)) continue;
      const renting = x.is_renting === 1 || x.is_renting === true, returning = x.is_returning === 1 || x.is_returning === true;
      const ebikes = x.num_ebikes_available ?? x.num_bikes_available_types?.ebike ?? 0, t = x.last_reported > 1e9 ? ts(x.last_reported)! : feed;
      out.push({
        id: 'bikeshare-toronto:' + id, kind: 'bikeshare', source: 'bikeshare-toronto', label: name, lat, lon, t, basis: 'observed', expires: Date.now() + 15 * 60e3,
        props: { bikes: x.num_bikes_available, ebikes, docks: x.num_docks_available, capacity, status: !renting && !returning ? 'Out of service' : !renting ? 'Returns only' : !returning ? 'Rentals only' : undefined, url: 'https://bikesharetoronto.com/' },
      });
    }
    if (!out.length) throw new Error('no Bike Share Toronto stations in feed');
    ctx.setEntities(out);
  },
});
