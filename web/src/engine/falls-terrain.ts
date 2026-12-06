/** Niagara Falls ground and water levels. The baked terrain fills rivers from the nearest shore, which flattens the falls away:
 *  the upper river and the gorge came out at one level. This rebuilds the step from the mapped crests and gorge rims:
 *  the upper river runs down its rapids to the crest, the gorge is cut with near-vertical rims and a talus foot, and the
 *  lower river lies at its own level. Pure functions, no three.js, so they can be tested.
 *
 *  Levels are metres above Lake Ontario, the city's zero, set against the baked rims (Goat Island and Table Rock sit
 *  at about 81 to 94 m in the terrain): the crest at 82 m, the Chippawa pool above the rapids at about 89 m, the
 *  river below the falls at 22 m. That keeps the 57 to 60 m drop of the Horseshoe Falls. */
import { crestH, crestA, crestB, caRim, usRim, goat } from './falls-data.ts';

type P = [number, number];
export const LEVEL = { crest: 82, crestA: 85.5, pool: 89, gorge: 22, talus: 29 } as const;
/** where the falls change anything, for a quick reject */
export const FALLS_BOX = { x0: 21800, x1: 27600, z0: 61900, z1: 67700 } as const;
/** the shallow ramp where the rebuilt gorge meets the baked lower river, 43.089 N */
const CLOSE: [P, P] = [caRim[caRim.length - 1] as P, usRim[usRim.length - 1] as P];

/** Edge kinds of the gorge outline: 0 rim, 1 Horseshoe crest, 2 American / Bridal Veil crest */
interface Seg { a: P; b: P; k: number }
const segs: Seg[] = [];
const ring: P[] = [];
const push = (pts: P[], k: number) => { for (let i = 0; i < pts.length; i++) { if (ring.length) segs.push({ a: ring[ring.length - 1], b: pts[i], k: i === 0 ? 0 : k }); ring.push(pts[i]); } };
// gorge polygon: Table Rock, the Horseshoe crest to Terrapin Point, the Goat Island cliff, the Bridal Veil and American crests to
// Prospect Point, the US rim north, across the river, the Canadian rim back south to Table Rock
push(crestH as P[], 1); push((goat as P[]).slice(1), 0); push((crestB as P[]).slice().reverse(), 2); push(crestA as P[], 2); push(usRim as P[], 0);
push((caRim as P[]).slice().reverse(), 0); segs.push({ a: ring[ring.length - 1], b: ring[0], k: 0 });
const closeIdx = segs.findIndex((s) => s.a === CLOSE[1] && s.b === CLOSE[0]); if (closeIdx >= 0) segs[closeIdx].k = 3;
export const GORGE: P[] = ring;
/** the upper river: everything upstream of the crests (only water and low ground in it are changed) */
export const UPPER: P[] = [...(crestH as P[]), crestB[0] as P, ...(crestA as P[]), [25600, 62700], [27500, 63500], [27500, 67700], [21800, 67700], [21800, 64000], [24300, 63400]];
export const CRESTS: { pts: P[]; kind: 'horseshoe' | 'american' | 'bridal' }[] = [{ pts: crestH as P[], kind: 'horseshoe' }, { pts: crestA as P[], kind: 'american' }, { pts: crestB as P[], kind: 'bridal' }];
const allCrest: P[] = [...(crestH as P[]), ...(crestA as P[]), ...(crestB as P[])];

export function inside(poly: P[], x: number, z: number) {
  let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; }
  return c;
}
function segDist(x: number, z: number, a: P, b: P) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz, t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l)) : 0, px = a[0] + dx * t, pz = a[1] + dz * t;
  return { d: Math.hypot(x - px, z - pz), px, pz };
}
/** nearest gorge edge (not counting the open northern end) */
export function nearestEdge(x: number, z: number) {
  let best = { d: 1e9, px: 0, pz: 0, k: 0 };
  for (const s of segs) { if (s.k === 3) continue; const r = segDist(x, z, s.a, s.b); if (r.d < best.d) best = { ...r, k: s.k }; }
  return best;
}
export function crestDist(x: number, z: number) { let d = 1e9; for (let i = 0; i + 1 < allCrest.length; i++) { if (i === crestH.length - 1 || i === crestH.length + crestA.length - 1) continue; d = Math.min(d, segDist(x, z, allCrest[i], allCrest[i + 1]).d); } return d; }
/** surface of the upper river: level at the crest, rising through the rapids to the pool */
export function riverLevel(x: number, z: number) { const t = Math.min(1, crestDist(x, z) / 2200); return LEVEL.crest + (LEVEL.pool - LEVEL.crest) * t * t * (3 - 2 * t); }
const sstep = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** 0 at the open northern end of the rebuilt gorge, 1 from 300 m inside it */
function northBlend(x: number, z: number) { return sstep(0, 300, segDist(x, z, CLOSE[0], CLOSE[1]).d); }
const hash = (x: number, z: number) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); };

export interface Warp { ground(x: number, z: number, y: number): number; water(x: number, z: number, y: number): number; any(x0: number, z0: number, x1: number, z1: number): boolean }
/** `orig` samples the baked terrain, for the height of the land behind each rim. */
export function makeWarp(orig: (x: number, z: number) => number): Warp {
  const carve = (x: number, z: number) => {
    const e = nearestEdge(x, z), L = LEVEL.gorge;
    if (e.k === 1) return LEVEL.crest - (LEVEL.crest - (L - 12)) * sstep(0, 20, e.d); // the Horseshoe plunges straight into its pool
    if (e.k === 2) { // the American and Bridal Veil falls land on a talus of fallen rock
      if (e.d < 6) return LEVEL.crestA - (LEVEL.crestA - LEVEL.talus) * (e.d / 6);
      return L - 5 + (LEVEL.talus - (L - 5)) * (1 - sstep(8, 40, e.d)) + (hash(Math.floor(x / 9), Math.floor(z / 9)) - 0.5) * 4 * (1 - sstep(10, 40, e.d));
    }
    // rim: the land behind the cliff, a near-vertical face, then the talus slope into the river
    const nx = e.px - x, nz = e.pz - z, n = Math.hypot(nx, nz) || 1, rim = Math.max(L + 30, orig(e.px + (nx / n) * 35, e.pz + (nz / n) * 35));
    const t = Math.min(1, e.d / 48); return rim - (rim - (L - 6)) * (1 - Math.pow(1 - t, 2.6));
  };
  const inBox = (x: number, z: number) => x > FALLS_BOX.x0 && x < FALLS_BOX.x1 && z > FALLS_BOX.z0 && z < FALLS_BOX.z1;
  return {
    any: (x0, z0, x1, z1) => x1 > FALLS_BOX.x0 && x0 < FALLS_BOX.x1 && z1 > FALLS_BOX.z0 && z0 < FALLS_BOX.z1,
    ground(x, z, y) {
      if (!inBox(x, z)) return y;
      if (inside(GORGE, x, z)) { const w = northBlend(x, z); return y + (carve(x, z) - y) * w; }
      if (y < 70 && inside(UPPER, x, z)) return riverLevel(x, z) - 4 - 6 * (1 - sstep(20, 80, crestDist(x, z)));
      return y;
    },
    water(x, z, y) {
      if (!inBox(x, z)) return y;
      if (inside(GORGE, x, z)) { const w = northBlend(x, z); return y + (LEVEL.gorge - y) * w; }
      if (y < 70 && inside(UPPER, x, z)) return riverLevel(x, z);
      return y;
    },
  };
}
