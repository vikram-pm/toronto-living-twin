/** Which baked area this page shows. Areas share one frame (metres from King & Bay), so live positions line up;
 *  each has its own tiles, bounds and opening view. ?area=niagara switches to the Niagara Falls area. */
export type AreaId = 'toronto' | 'niagara';
interface Area { id: AreaId; name: string; base: string; bounds: [number, number, number, number]; opening: { x: number; z: number; dist: number; az: number; tilt: number }; risk: boolean }
const AREAS: Record<AreaId, Area> = {
  toronto: { id: 'toronto', name: 'Toronto', base: '/city', bounds: [-40000, 12000, -18000, 18000], opening: { x: 260, z: -400, dist: 4300, az: 58, tilt: 24 }, risk: true },
  // Niagara Falls (both sides of the river) to Niagara-on-the-Lake; opening view looks south up the gorge at the Falls
  niagara: { id: 'niagara', name: 'Niagara Falls', base: '/city-niagara', bounds: [19500, 31600, 41500, 67600], opening: { x: 24900, z: 62200, dist: 3200, az: 200, tilt: 30 }, risk: false },
};
const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('area');
export const AREA: Area = AREAS[q === 'niagara' ? 'niagara' : 'toronto'];
export const CITY = AREA.base;
/** Link to the other area, keeping everything else in the address. */
export const areaHref = (id: AreaId) => { const u = new URL(location.href); if (id === 'toronto') u.searchParams.delete('area'); else u.searchParams.set('area', id); u.hash = ''; return u.toString(); };
