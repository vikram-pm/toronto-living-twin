/** Lane centrelines recovered from a ground tile's road ribbons, for the 3D traffic.
 *  The bake writes each street as vertex pairs (left edge, across 0 / right edge, across 255) along its centreline. */
export interface RoadRun {
  mat: number; info: number; w: number; n: number;
  /** centre x, y, z, along (m), and unit vector from left to right edge (rx, rz) */
  x: Float32Array; y: Float32Array; z: Float32Array; s: Float32Array; rx: Float32Array; rz: Float32Array;
  x0: number; z0: number; x1: number; z1: number;
}
export interface RoadTile { cx: number; cz: number; runs: RoadRun[] }
/** Lanes on modelled bridge decks the bake has no road for (the Rainbow Bridge across the gorge), driven like any baked street. */
export const DECK_RUNS: RoadRun[] = [];
/** A straight two-way street from a to b at height y: `lanes` in total, `w` metres kerb to kerb. */
export function straightRun(ax: number, az: number, bx: number, bz: number, y: number, w: number, lanes: number, mat = 31): RoadRun {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.ceil(L / 10) + 1), ux = (bx - ax) / L, uz = (bz - az) / L, f = (g: (i: number) => number) => Float32Array.from({ length: n }, (_, i) => g(i));
  return { mat, info: lanes & 15, w, n, x: f((i) => ax + (ux * L * i) / (n - 1)), y: f(() => y), z: f((i) => az + (uz * L * i) / (n - 1)), s: f((i) => (L * i) / (n - 1)), rx: f(() => -uz), rz: f(() => ux), x0: Math.min(ax, bx), z0: Math.min(az, bz), x1: Math.max(ax, bx), z1: Math.max(az, bz) };
}

export function roadRuns(p: Int16Array, a: Uint8Array, cx: number, cz: number): RoadRun[] {
  const N = a.length / 4, out: RoadRun[] = []; let pts: number[][] = [], key = -1, prev = -10, lastS = 0;
  const flush = () => {
    if (pts.length >= 2) {
      const n = pts.length, f = (k: number) => Float32Array.from(pts, (q) => q[k]), r: RoadRun = { mat: key & 255, w: ((key >> 8) & 255) / 4, info: (key >> 16) & 255, n, x: f(0), y: f(1), z: f(2), s: f(3), rx: f(4), rz: f(5), x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
      for (let i = 0; i < n; i++) { r.x0 = Math.min(r.x0, r.x[i]); r.x1 = Math.max(r.x1, r.x[i]); r.z0 = Math.min(r.z0, r.z[i]); r.z1 = Math.max(r.z1, r.z[i]); }
      if (r.s[n - 1] < r.s[0]) for (const k of ['x', 'y', 'z', 's', 'rx', 'rz'] as const) r[k].reverse();
      out.push(r);
    }
    pts = [];
  };
  for (let i = 0; i < N - 1; ) {
    const m = a[i * 4], j = i + 1;
    if (m >= 30 && m <= 32 && a[i * 4 + 1] === 0 && a[j * 4 + 1] === 255 && a[j * 4] === m && a[i * 4 + 3] < 250) {
      const k = m | (a[i * 4 + 2] << 8) | (a[i * 4 + 3] << 16), s = p[i * 4 + 3] / 4;
      if (pts.length && (i !== prev + 2 || k !== key || Math.abs(s - lastS) > 40)) flush();
      const lx = p[i * 4] / 16, lz = p[i * 4 + 2] / 16, Rx = p[j * 4] / 16, Rz = p[j * 4 + 2] / 16, dx = Rx - lx, dz = Rz - lz, l = Math.hypot(dx, dz) || 1;
      pts.push([(lx + Rx) / 2 + cx, (p[i * 4 + 1] + p[j * 4 + 1]) / 32, (lz + Rz) / 2 + cz, s, dx / l, dz / l]);
      key = k; prev = i; lastS = s; i += 2;
    } else i++;
  }
  flush(); return out;
}
