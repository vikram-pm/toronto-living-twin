import { defineAdapter, plain } from '../../core/adapter.ts';
import { inBounds, type CityEvent } from '../../../../shared/model.ts';

/** City of Toronto road restrictions (RoDARS permits and RESCU incidents): live closures, lane closures and work zones on City roads.
 *  open.toronto.ca/dataset/road-restrictions · Open Government Licence – Toronto. Submitted by applicants, not field-verified. */
const FEED = 'https://secure.toronto.ca/opendata/cart/road_restrictions/v3?format=json';
const RANK: Record<string, number> = { Low: 0, Medium: 1, High: 2, Severe: 3 };
const title = (s: string) => s.toLowerCase().replace(/(^|[\s/-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

export default defineAdapter({
  id: 'toronto-road-restrictions',
  intervalMs: 3 * 60e3,
  staleAfterMs: 20 * 60e3,
  async poll(ctx) {
    const d = await ctx.json(FEED, { timeoutMs: 40e3, maxBytes: 20e6 }), now = Date.now(), out: CityEvent[] = [];
    const list: any[] = d?.Closure ?? [];
    if (!Array.isArray(list) || !list.length) throw new Error('road restrictions: empty feed');
    for (const x of list) {
      const start = Number(x.startTime) || undefined, end = Number(x.endTime) || undefined;
      if (x.expired || (start && start > now) || (end && end < now)) continue;
      const lat = Number(x.latitude), lon = Number(x.longitude); if (!inBounds(lat, lon)) continue;
      const path = String(x.geoPolyline ?? '').match(/-?\d+\.\d+,-?\d+\.\d+/g)?.map((p) => { const [lo, la] = p.split(',').map(Number); return [la, lo] as [number, number]; }) ?? [];
      const closed = x.type === 'ROAD_CLOSED', hazard = x.type === 'HAZARD' || !x.planned, impact = String(x.currImpact ?? x.maxImpact ?? 'Low');
      const what = closed ? (x.directionsAffected === 'ONE_DIRECTION' ? 'One direction closed' : 'Road closed') : hazard ? 'Incident' : 'Lane restriction';
      out.push({
        id: 'toronto-road-restrictions:' + x.id, kind: closed ? 'road-closure' : hazard ? 'traffic' : 'construction', source: 'toronto-road-restrictions', basis: hazard ? 'observed' : 'scheduled',
        title: plain(`${what}: ${title(String(x.road ?? ''))}`, 110), detail: plain([x.name, x.workEventType || x.permitType, x.description].filter(Boolean).join('. '), 300) || undefined,
        lat, lon, place: plain(x.name, 120) || undefined, t: Number(x.lastUpdated) || now, start, end,
        severity: Math.min(3, (RANK[impact] ?? 0) + (closed ? 1 : 0) + (hazard ? 1 : 0)) as CityEvent['severity'], expires: end ?? now + 6 * 3600e3,
        url: 'https://www.toronto.ca/services-payments/streets-parking-transportation/road-restrictions-closures/',
        props: { path: path.length > 1 ? path.slice(0, 60) : undefined, closed, impact, directions: x.directionsAffected, type: x.type },
      });
    }
    ctx.setEvents(out.sort((a, b) => b.severity - a.severity).slice(0, 1500));
  },
});
