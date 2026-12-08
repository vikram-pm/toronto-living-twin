import { CITY } from '../area.ts';
import { cityFetch } from '../net.ts';
/** Citywide exposure grid baked with the city (tools/bake/bake.py → exposure_grid): per 50 m square, what stands there.
 *  Lets every scenario count buildings, floor area and people without loading building tiles. */
export interface Exposure { x0: number; n0: number; cell: number; w: number; h: number; buildings: Float32Array; floor: Float32Array; resFloor: Float32Array; flatRoofs: Float32Array; tall: Float32Array; footprint: Float32Array }

let pending: Promise<Exposure | null> | null = null;
export function loadExposure(version: string): Promise<Exposure | null> {
  return (pending ??= (async () => {
    try {
      const m = await (await cityFetch(CITY + '/exposure.json?v=' + version)).json(), b = await (await cityFetch(CITY + '/exposure.bin?v=' + version)).arrayBuffer(), n = m.w * m.h;
      const plane = (i: number) => new Float32Array(b, i * n * 4, n);
      return { x0: m.x0, n0: m.n0, cell: m.cell, w: m.w, h: m.h, buildings: plane(0), floor: plane(1), resFloor: plane(2), flatRoofs: plane(3), tall: plane(4), footprint: m.planes.length > 5 ? plane(5) : plane(1) };
    } catch { pending = null; return null; }
  })());
}
/** Local x (east) and z (south) of a cell centre. */
export const cellXZ = (e: Exposure, i: number) => [e.x0 + ((i % e.w) + 0.5) * e.cell, -(e.n0 + (Math.floor(i / e.w) + 0.5) * e.cell)] as const;
/** Residential floor area per resident, calibrated: the grid's 266 km² of homes (sheds and garages included) over the roughly
 *  4.5 million people living in the mapped area (2021 Census: Toronto 2.79 M, Mississauga 0.72 M, most of Brampton's 0.66 M, edges). */
export const RESIDENT_M2 = 58;
/** Daytime workers in a cell's non-residential floor area: towers hold more workers per m² than low-rise commercial and
 *  industrial space (warehouses, plants, parking). Scaled so the mapped area totals about 2.6 million jobs (Toronto ~1.6 M,
 *  Mississauga ~0.5 M, plus Brampton and the edges). Untagged condo towers count partly as work space: a screening estimate. */
export const workersIn = (e: Exposure, i: number) => (e.floor[i] - e.resFloor[i]) / (e.tall[i] > 0 ? 48 : 240);
