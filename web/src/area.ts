/** The baked areas. They share one frame (metres from King & Bay) and load together into one scene:
 *  Toronto, and the Niagara Falls area about 60 km south across the lake. ?area=niagara only changes the opening view. */
export type AreaId = 'toronto' | 'niagara';
export interface Area { id: AreaId; name: string; base: string; bounds: [number, number, number, number]; opening: { x: number; z: number; dist: number; az: number; tilt: number } }
export const AREAS: Area[] = [
  { id: 'toronto', name: 'Toronto', base: '/city', bounds: [-40000, 12000, -18000, 18000], opening: { x: 260, z: -400, dist: 4300, az: 58, tilt: 24 } },
  // Niagara Falls (both sides of the river) to Niagara-on-the-Lake; the opening looks south up the gorge at the Falls
  { id: 'niagara', name: 'Niagara Falls', base: '/city-niagara', bounds: [19500, 31600, 41500, 67600], opening: { x: 24900, z: 62200, dist: 3200, az: 200, tilt: 30 } },
];
const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('area');
/** The area the page opens on. */
export const AREA: Area = AREAS.find((a) => a.id === q) ?? AREAS[0];
/** Toronto's data folder: the climate-risk exposure grid and transit shapes are Toronto only. */
export const CITY = '/city';
/** The area a point is in, or the nearest one. */
export function areaAt(x: number, z: number): Area {
  let best = AREAS[0], bd = Infinity;
  for (const a of AREAS) { const [x0, x1, z0, z1] = a.bounds, dx = Math.max(x0 - x, 0, x - x1), dz = Math.max(z0 - z, 0, z - z1), d = dx * dx + dz * dz; if (d < bd) { bd = d; best = a; } }
  return best;
}
