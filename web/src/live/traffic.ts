import * as THREE from 'three';
import { U } from '../engine/env.ts';
import type { Engine } from '../engine/engine.ts';
import { DECK_RUNS, type RoadRun } from '../engine/roads.ts';
import { Batch, MODELS } from './models.ts';
import type { Live } from './store.ts';
import { toX, toZ } from '../../../shared/geo.ts';

/** Simulated street traffic as 3D cars near the camera. Lanes come from the baked road ribbons; volume follows uTraffic.
 *  Beyond the radius the road shader keeps drawing its painted cars, so the city stays busy at every zoom.
 *  Live conditions steer it: measured street speeds (roadsegment entities) slow and pack the cars on that street, and
 *  City closures empty it. They are kept on a 50 m grid rebuilt whenever the feeds change. */
const G = 50, key = (x: number, z: number) => Math.round(x / G) * 100003 + Math.round(z / G);
const fr = (x: number) => x - Math.floor(x);
function h11(p: number) { p = fr(p * 0.1031); p *= p + 33.33; p *= p + p; return fr(p); }
function h21(a: number, b: number) { let x = fr(a * 0.1031), y = fr(b * 0.1031), z = x; const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33); x += d; y += d; z += d; return fr((x + y) * z); }
const PAINT = ['#f2f2ef', '#f2f2ef', '#e9e9e6', '#16171a', '#16171a', '#1e2024', '#8e9296', '#a7abaf', '#5b5f64', '#3f4348', '#7d1b1b', '#a3271f', '#1d3557', '#2c4a7a', '#33424f', '#5a4a3a', '#2f4a3a', '#c9c2b0'].map((c) => new THREE.Color(c));
const KINDS: [string, number][] = [['sedan', 0.33], ['suv', 0.3], ['hatch', 0.14], ['pickup', 0.08], ['van', 0.06], ['taxi', 0.03], ['truck', 0.06]];

export class Traffic {
  group = new THREE.Group(); on = true; count = 0;
  /** scenario hook: speed factor for a street at a point (1 normal, below 1 slower, −1 closed) */
  extra: ((x: number, z: number, mat: number) => number) | null = null;
  /** per grid cell: speed ratio (1 free, 0 stopped); -1 closed */
  private cond = new Map<number, number>(); private stamp = ''; private phase = new WeakMap<RoadRun, Float64Array>(); private fsm = new WeakMap<RoadRun, number>();
  /** the same grid as a texture the road shader colours streets with (R speed ratio, G measured, B closed) */
  private TW = 1120; private TH = 800; private tex = new THREE.DataTexture(new Uint8Array(1120 * 800 * 4), 1120, 800); private dt = 0;
  private batch = new Map<string, Batch>(); private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private up = new THREE.Vector3(0, 1, 0); private p = new THREE.Vector3(); private one = new THREE.Vector3(1, 1, 1);
  constructor(private en: Engine) { this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter; this.tex.flipY = false; (U as any).uCong.value = this.tex; this.group.matrixAutoUpdate = false; en.scene.add(this.group); for (const [k] of KINDS) this.batch.set(k, new Batch(MODELS[k].geo, false, this.group, () => {}, 256)); }

  /** rebuild the conditions grid when the live set changes */
  private conditions(live: Live) {
    let n = 0, h = 0; for (const e of live.entities.values()) if (e.kind === 'roadsegment') { n++; h += e.t % 997; } for (const e of live.events.values()) if (e.kind === 'road-closure' || e.kind === 'construction') { n++; h += e.t % 991; }
    const st = n + ':' + h; if (st === this.stamp) return; this.stamp = st; const c = this.cond; c.clear();
    const paint = (path: unknown, v: number) => {
      if (!Array.isArray(path)) return;
      for (let i = 0; i + 1 < path.length; i++) {
        const [la, lo] = path[i] as number[], [lb, lp] = path[i + 1] as number[], x0 = toX(lo), z0 = toZ(la), x1 = toX(lp), z1 = toZ(lb), k = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / (G / 2)));
        for (let j = 0; j <= k; j++) { const q = key(x0 + (x1 - x0) * j / k, z0 + (z1 - z0) * j / k), o = c.get(q); if (o === undefined || (o !== -1 && (v === -1 || v < o))) c.set(q, v); }
      }
    };
    for (const e of live.entities.values()) if (e.kind === 'roadsegment' && typeof e.props.ratio === 'number') paint(e.props.path, Math.max(0.08, e.props.ratio as number));
    for (const e of live.events.values()) {
      const p = e.props as any; if (e.kind === 'road-closure') paint(p.path, p.directions === 'ONE_DIRECTION' ? 0.35 : -1);
      else if (e.kind === 'construction' && (p.impact === 'High' || p.impact === 'Medium')) paint(p.path, p.impact === 'High' ? 0.45 : 0.7);
    }
    this.paintTex();
  }
  private at(x: number, z: number) { return this.cond.get(key(x, z)); }
  private paintTex() {
    const d = this.tex.image.data as Uint8Array, b = (U as any).uCongBox.value as THREE.Vector4, W = this.TW, H = this.TH; d.fill(0);
    // pass 0 paints each measured cell itself (closed wins, then the slowest); pass 1 widens it by one cell where nothing is measured
    for (const pass of [0, 1]) for (const [k, v] of this.cond) {
      const ix = Math.round(k / 100003), iz = k - ix * 100003, cx = Math.round((ix * G - b.x) / G), cz = Math.round((iz * G - b.y) / G), r = v === -1 ? 0 : Math.round(Math.min(1, v) * 255);
      for (const [dx, dz] of pass ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] : [[0, 0]]) {
        const x = cx + dx, z = cz + dz; if (x < 0 || z < 0 || x >= W || z >= H) continue; const o = (z * W + x) * 4;
        if (pass && d[o + 1]) continue;
        if (!pass && d[o + 1] && (d[o + 2] || (v !== -1 && r >= d[o]))) continue;
        d[o] = r; d[o + 1] = 255; d[o + 2] = v === -1 ? 255 : 0;
      }
    }
    this.tex.needsUpdate = true;
  }

  update(dt = 0, live?: Live) {
    this.dt = Math.min(0.2, dt); if (live) this.conditions(live);
    const f = this.en.rig.focus, dist = this.en.rig.pose.dist, active = this.on && dist < 3200, R = Math.min(1700, Math.max(380, dist * 1.15));
    (U as any).uCar3D.value.set(f.x, f.z, active ? R : 0); this.count = 0;
    if (active) { const t = U.uTime.value, den0 = U.uTraffic.value; for (const rt of this.en.city.roads.values()) { if (Math.abs(rt.cx - f.x) > R + 720 || Math.abs(rt.cz - f.z) > R + 720) continue; for (const r of rt.runs) if (r.x1 > f.x - R && r.x0 < f.x + R && r.z1 > f.z - R && r.z0 < f.z + R) this.run(r, t, den0, f.x, f.z, R); if (this.count > 7000) break; } for (const r of DECK_RUNS) if (r.x1 > f.x - R && r.x0 < f.x + R && r.z1 > f.z - R && r.z0 < f.z + R) this.run(r, t, den0, f.x, f.z, R); }
    for (const b of this.batch.values()) b.flush();
  }

  private run(r: RoadRun, t: number, den0: number, fx: number, fz: number, R: number) {
    const m = r.mat, n = Math.max(1, r.info & 15), one = (r.info & 16) !== 0, hw = r.w / 2, lw = (hw * 2 - (m === 32 ? 2.4 : m === 31 ? 1.6 : 2)) / n;
    if (lw < 1.8) return;
    // live condition along this street: mean of measured cells it passes (closed cells count as stopped)
    let fs = 0, fn = 0; for (let i = 0; i < r.n; i += 2) { const v = this.at(r.x[i], r.z[i]); if (v !== undefined) { fs += Math.max(0, v); fn++; } }
    const mid = r.n >> 1, ex = this.extra ? this.extra(r.x[mid], r.z[mid], m) : 1;
    const ft = (fn ? Math.max(0.12, fs / fn) : 1) * (ex < 0 ? 0.05 : ex), fp = this.fsm.get(r) ?? ft, f = fp + (ft - fp) * Math.min(1, this.dt / 6); this.fsm.set(r, f);   // ease over ~6 s so cars close up instead of jumping
    const gap = (m === 32 ? 42 : m === 31 ? 38 : 74) * (0.45 + 0.55 * f), den = Math.min(0.97, den0 * (m === 32 ? 0.95 : m === 31 ? 0.7 : 0.42) * (1 + (1 - f) * 1.4)), S0 = r.s[0], S1 = r.s[r.n - 1], R2 = R * R;
    let ph = this.phase.get(r); if (!ph) { ph = new Float64Array(n); for (let i = 0; i < n; i++) ph[i] = t * (m === 32 ? 24 : m === 31 ? 10 : 7.5); this.phase.set(r, ph); }
    for (let ln = 0; ln < n; ln++) {
      const dir = one ? 1 : ln >= n * 0.5 ? 1 : -1, spd = (m === 32 ? 24 : m === 31 ? 10 : 7.5) * (0.9 + 0.2 * h11(ln + 3)) * f, off = -lw * n * 0.5 + (ln + 0.5) * lw;
      ph[ln] += this.dt * spd; const go = ph[ln];
      const a = dir * S0 - go, b = dir * S1 - go, c0 = Math.floor(Math.min(a, b) / gap), c1 = Math.floor(Math.max(a, b) / gap);
      let seg = 0;
      for (let ci = dir > 0 ? c0 : c1; dir > 0 ? ci <= c1 : ci >= c0; ci += dir) {
        if (h21(ci + ln * 17, r.info + 7) >= den) continue;
        const sc = ci * gap + gap * 0.5 - (h11(ci * 3.7 + ln) - 0.5) * gap * 0.4, s = (sc + go) * dir;
        if (s < S0 || s > S1) continue;
        while (seg < r.n - 2 && r.s[seg + 1] < s) seg++;
        const k = (s - r.s[seg]) / Math.max(0.01, r.s[seg + 1] - r.s[seg]), ix = r.x[seg] + (r.x[seg + 1] - r.x[seg]) * k, iz = r.z[seg] + (r.z[seg + 1] - r.z[seg]) * k;
        const rx = r.rx[seg] + (r.rx[seg + 1] - r.rx[seg]) * k, rz = r.rz[seg] + (r.rz[seg + 1] - r.rz[seg]) * k, X = ix + rx * off, Z = iz + rz * off;
        if ((X - fx) ** 2 + (Z - fz) ** 2 > R2) continue;
        if (this.at(X, Z) === -1 || (this.extra && this.extra(X, Z, m) < 0)) continue;   // closed by the City, or by a scenario (flooded, snowed in)
        const tx = (r.x[seg + 1] - r.x[seg]) * dir, tz = (r.z[seg + 1] - r.z[seg]) * dir, Y = r.y[seg] + (r.y[seg + 1] - r.y[seg]) * k + 0.03;
        const hk = h11(ci * 1.37 + ln * 5.1 + r.info), kind = this.kind(hk, m);
        this.q.setFromAxisAngle(this.up, Math.atan2(-tx, -tz)); this.m.compose(this.p.set(X, Y, Z), this.q, this.one);
        const col = kind === 'taxi' ? PAINT[0] : kind === 'truck' ? PAINT[(ci & 1) * 6] : PAINT[Math.floor(h11(ci * 7.3 + ln) * PAINT.length)];
        this.batch.get(kind)!.add(this.m, col, h11(ci), 0); this.count++;
      }
    }
  }
  private kind(h: number, m: number) { const tk = m === 30 ? 0.5 : 1; let acc = 0; for (const [k, w] of KINDS) { acc += k === 'truck' ? w * tk : w; if (h < acc) return k; } return 'sedan'; }
}
