/** Citywide exposure grid baked with the city (tools/bake/bake.py → exposure_grid): per 50 m square, what stands there.
 *  Lets every scenario count buildings, floor area and people without loading building tiles. */
export interface Exposure { x0: number; n0: number; cell: number; w: number; h: number; buildings: Float32Array; floor: Float32Array; resFloor: Float32Array; flatRoofs: Float32Array; tall: Float32Array; footprint: Float32Array }

let pending: Promise<Exposure | null> | null = null;
export function loadExposure(version: string): Promise<Exposure | null> {
  return (pending ??= (async () => {
    try {
      const m = await (await fetch('/city/exposure.json?v=' + version)).json(), b = await (await fetch('/city/exposure.bin?v=' + version)).arrayBuffer(), n = m.w * m.h;
      const plane = (i: number) => new Float32Array(b, i * n * 4, n);
      return { x0: m.x0, n0: m.n0, cell: m.cell, w: m.w, h: m.h, buildings: plane(0), floor: plane(1), resFloor: plane(2), flatRoofs: plane(3), tall: plane(4), footprint: m.planes.length > 5 ? plane(5) : plane(1) };
    } catch { pending = null; return null; }
  })());
}
/** Local x (east) and z (south) of a cell centre. */
export const cellXZ = (e: Exposure, i: number) => [e.x0 + ((i % e.w) + 0.5) * e.cell, -(e.n0 + (Math.floor(i / e.w) + 0.5) * e.cell)] as const;
/** People living in a residential floor area: Toronto averages roughly 40 m² of dwelling per resident (Census 2021 household size × typical unit size). */
export const RESIDENT_M2 = 40;
/** Daytime workers in non-residential floor area: roughly 25 m² per office or retail worker (planning rule of thumb). */
export const WORKER_M2 = 25;
