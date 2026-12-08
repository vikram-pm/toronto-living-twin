/** Niagara Falls ground and water levels. The baked terrain fills rivers from the nearest shore, which flattens the falls away:
 *  the upper river and the gorge came out at one level. This rebuilds the step from the mapped crests and gorge rims:
 *  the upper river runs down its rapids to the crest, the gorge is cut with near-vertical rims and a talus foot, and the
 *  lower river lies at its own level. Pure functions, no three.js, so they can be tested.
 *
 *  Levels are metres above Lake Ontario, the city's zero, set against the baked rims (Goat Island and Table Rock sit
 *  at about 81 to 94 m in the terrain): the crest at 82 m, the Chippawa pool above the rapids at about 89 m, the
 *  river below the falls at 22 m. That keeps the 57 to 60 m drop of the Horseshoe Falls. */
import { crestH, crestA, crestB, caRim, usRim, goat, river } from './falls-data.ts';

type P = [number, number];
export const LEVEL = { crest: 82, crestA: 85.5, pool: 89, gorge: 22, talus: 29 } as const;
/** where the falls change anything, for a quick reject */
export const FALLS_BOX = { x0: 21800, x1: 27800, z0: 54800, z1: 67700 } as const;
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
const GB = ring.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [1e9, 1e9, -1e9, -1e9]);
const inGorge = (x: number, z: number) => x > GB[0] && x < GB[2] && z > GB[1] && z < GB[3] && inside(GORGE, x, z);
/** the upper river: everything upstream of the crests (only water and low ground in it are changed) */
export const UPPER: P[] = [...(crestH as P[]), crestB[0] as P, ...(crestA as P[]), [25600, 62700], [27500, 63500], [27500, 67700], [21800, 67700], [21800, 64000], [24300, 63400]];
export const CRESTS: { pts: P[]; kind: 'horseshoe' | 'american' | 'bridal' }[] = [{ pts: crestH as P[], kind: 'horseshoe' }, { pts: crestA as P[], kind: 'american' }, { pts: crestB as P[], kind: 'bridal' }];
const allCrest: P[] = [...(crestH as P[]), ...(crestA as P[]), ...(crestB as P[])];

export function inside(poly: P[], x: number, z: number) {
  let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j], zi = a[1], zj = b[1]; if (zi > z !== zj > z && x < ((b[0] - a[0]) * (z - zi)) / (zj - zi) + a[0]) c = !c; }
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
const CB = allCrest.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [1e9, 1e9, -1e9, -1e9]);
export function crestDist(x: number, z: number) { const bx = Math.max(CB[0] - x, 0, x - CB[2]), bz = Math.max(CB[1] - z, 0, z - CB[3]), lb = Math.hypot(bx, bz); if (lb > 2300) return lb; let d = 1e9; for (let i = 0; i + 1 < allCrest.length; i++) { if (i === crestH.length - 1 || i === crestH.length + crestA.length - 1) continue; d = Math.min(d, segDist(x, z, allCrest[i], allCrest[i + 1]).d); } return d; }
/** surface of the upper river: level at the crest, rising through the rapids to the pool */
export function riverLevel(x: number, z: number) { const t = Math.min(1, crestDist(x, z) / 2200); return LEVEL.crest + (LEVEL.pool - LEVEL.crest) * t * t * (3 - 2 * t); }
const sstep = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The lower river below the rebuilt gorge, down its centreline (OpenStreetMap) past the Rainbow Bridge, the Whirlpool Rapids
 *  and the Whirlpool to Queenston: the bake left its water wherever the nearest shore was. Levels fall from the pool below the
 *  falls through the rapids (about 6 m) and on toward the lake. */
export const RIVER = river as P[];
const RIVER_LVL: [number, number][] = [[0, 22], [15, 20.5], [18, 19], [25, 13], [36, 11.5], [40, 9], [47, 6], [67, 3]];
export const riverLevelAt = (i: number) => lerpKeys(RIVER_LVL, i);
const lerpKeys = (k: [number, number][], i: number) => { for (let j = 1; j < k.length; j++) if (i <= k[j][0]) { const t = (i - k[j - 1][0]) / (k[j][0] - k[j - 1][0]); return k[j - 1][1] + (k[j][1] - k[j - 1][1]) * t; } return k[k.length - 1][1]; };
/** the Whirlpool basin (Wikipedia: 43.120783 N, 79.069891 W; about 520 by 365 m) */
export const WHIRL = { x: 25156.1, z: 58654.4, rx: 270, rz: 200 };
// segments near each 200 m cell, so each lookup tests a handful
const RC = 200, rgrid = new Map<number, number[]>();
for (let k = 2; k + 1 < RIVER.length; k++) { const a = RIVER[k], b = RIVER[k + 1], m = 500; for (let gx = Math.floor((Math.min(a[0], b[0]) - m) / RC); gx <= Math.floor((Math.max(a[0], b[0]) + m) / RC); gx++) for (let gz = Math.floor((Math.min(a[1], b[1]) - m) / RC); gz <= Math.floor((Math.max(a[1], b[1]) + m) / RC); gz++) { const key = gx * 100000 + gz; let l = rgrid.get(key); if (!l) rgrid.set(key, (l = [])); l.push(k); } }
const FAR = { d: 1e9, i: 0, tx: 0, tz: -1, lvl: 0, inside: false, wq: 9 };
export function riverAt(x: number, z: number) {
  const cand = rgrid.get(Math.floor(x / RC) * 100000 + Math.floor(z / RC)); if (!cand) return FAR;
  let best = { d: 1e9, i: 0, tx: 0, tz: -1 };
  for (const k of cand) { const a = RIVER[k], b = RIVER[k + 1], dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l)), d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); if (d < best.d) { const ll = Math.sqrt(l); best = { d, i: k + t, tx: dx / ll, tz: dz / ll }; } }
  const wq = Math.hypot((x - WHIRL.x) / WHIRL.rx, (z - WHIRL.z) / WHIRL.rz), half = best.i > 27 && best.i < 38 ? 300 : 230;
  return { ...best, lvl: lerpKeys(RIVER_LVL, best.i), inside: best.d < half || wq < 1.15, wq };
}
/** decks of the modelled bridges: the baked road and structure ribbons over them are lifted onto the deck (filled by landmarks.ts) */
export const DECKS: { ax: number; az: number; bx: number; bz: number; w: number; y: number }[] = [];
/** The deck under (x, z), if any: its height, its axis, and how far from the centre line. */
export function deckHit(x: number, z: number, margin = 3) {
  for (const d of DECKS) { const dx = d.bx - d.ax, dz = d.bz - d.az, l = Math.hypot(dx, dz), t = ((x - d.ax) * dx + (z - d.az) * dz) / (l * l), s = Math.abs(((x - d.ax) * dz - (z - d.az) * dx) / l); if (t > -0.02 && t < 1.02 && s < d.w / 2 + margin) return { y: d.y, ux: dx / l, uz: dz / l, s, w: d.w }; }
  return null;
}
export function deckAt(x: number, z: number, margin = 3) { return deckHit(x, z, margin)?.y ?? null; }
export interface Warp { ground(x: number, z: number, y: number): number; water(x: number, z: number, y: number): number; any(x0: number, z0: number, x1: number, z1: number): boolean }
/** `orig` samples the baked terrain, for the height of the land behind each rim. */
export function makeWarp(orig: (x: number, z: number) => number): Warp {
  const carve = (x: number, z: number) => {
    const e = nearestEdge(x, z), L = LEVEL.gorge;
    if (e.k === 1) return LEVEL.crest - (LEVEL.crest - (L - 12)) * sstep(0, 5, e.d); // the Horseshoe plunges straight into its pool
    // the American and Bridal Veil falls: the face, then rock just under the white water at the foot
    if (e.k === 2) return e.d < 8 ? LEVEL.crestA - (LEVEL.crestA - (L - 3)) * (e.d / 8) : L - 3 - 4 * sstep(8, 60, e.d);
    // rim: the land behind the cliff, a near-vertical face, then the talus slope into the river
    const nx = e.px - x, nz = e.pz - z, n = Math.hypot(nx, nz) || 1, rim = Math.max(L + 30, orig(e.px + (nx / n) * 35, e.pz + (nz / n) * 35));
    const t = Math.min(1, e.d / 48); return rim - (rim - (L - 6)) * (1 - Math.pow(1 - t, 2.6));
  };
  const inBox = (x: number, z: number) => x > FALLS_BOX.x0 && x < FALLS_BOX.x1 && z > FALLS_BOX.z0 && z < FALLS_BOX.z1;
  return {
    any: (x0, z0, x1, z1) => x1 > FALLS_BOX.x0 && x0 < FALLS_BOX.x1 && z1 > FALLS_BOX.z0 && z0 < FALLS_BOX.z1,
    ground(x, z, y) {
      if (!inBox(x, z)) return y;
      if (inGorge(x, z)) return carve(x, z);
      if (inside(UPPER, x, z)) return y < 70 ? riverLevel(x, z) - 4 - 6 * (1 - sstep(20, 80, crestDist(x, z))) : y;
      if (y < 45) { const r = riverAt(x, z); if (r.inside) return r.lvl - 4 - 6 * (1 - sstep(0.6, 1.1, r.wq)); }
      return y;
    },
    water(x, z, y) {
      if (!inBox(x, z)) return y;
      if (inGorge(x, z)) return LEVEL.gorge;
      if (inside(UPPER, x, z)) return y < 70 ? riverLevel(x, z) : y;
      if (y < 75) { const r = riverAt(x, z); if (r.inside) return r.lvl; }
      return y;
    },
  };
}
