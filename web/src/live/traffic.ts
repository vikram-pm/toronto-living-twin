import * as THREE from 'three';
import { U } from '../engine/env.ts';
import type { Engine } from '../engine/engine.ts';
import type { RoadRun } from '../engine/roads.ts';
import { Batch, MODELS } from './models.ts';

/** Simulated street traffic as 3D cars near the camera. Lanes come from the baked road ribbons; volume follows uTraffic.
 *  Beyond the radius the road shader keeps drawing its painted cars, so the city stays busy at every zoom. */
const fr = (x: number) => x - Math.floor(x);
function h11(p: number) { p = fr(p * 0.1031); p *= p + 33.33; p *= p + p; return fr(p); }
function h21(a: number, b: number) { let x = fr(a * 0.1031), y = fr(b * 0.1031), z = x; const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33); x += d; y += d; z += d; return fr((x + y) * z); }
const PAINT = ['#f2f2ef', '#f2f2ef', '#e9e9e6', '#16171a', '#16171a', '#1e2024', '#8e9296', '#a7abaf', '#5b5f64', '#3f4348', '#7d1b1b', '#a3271f', '#1d3557', '#2c4a7a', '#33424f', '#5a4a3a', '#2f4a3a', '#c9c2b0'].map((c) => new THREE.Color(c));
const KINDS: [string, number][] = [['sedan', 0.33], ['suv', 0.3], ['hatch', 0.14], ['pickup', 0.08], ['van', 0.06], ['taxi', 0.03], ['truck', 0.06]];

export class Traffic {
  group = new THREE.Group(); on = true; count = 0;
  private batch = new Map<string, Batch>(); private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private up = new THREE.Vector3(0, 1, 0); private p = new THREE.Vector3(); private one = new THREE.Vector3(1, 1, 1);
  constructor(private en: Engine) { this.group.matrixAutoUpdate = false; en.scene.add(this.group); for (const [k] of KINDS) this.batch.set(k, new Batch(MODELS[k].geo, false, this.group, () => {}, 256)); }

  update() {
    const f = this.en.rig.focus, dist = this.en.rig.pose.dist, active = this.on && dist < 3200, R = Math.min(1700, Math.max(380, dist * 1.15));
    (U as any).uCar3D.value.set(f.x, f.z, active ? R : 0); this.count = 0;
    if (active) { const t = U.uTime.value, den0 = U.uTraffic.value; for (const rt of this.en.city.roads.values()) { if (Math.abs(rt.cx - f.x) > R + 720 || Math.abs(rt.cz - f.z) > R + 720) continue; for (const r of rt.runs) if (r.x1 > f.x - R && r.x0 < f.x + R && r.z1 > f.z - R && r.z0 < f.z + R) this.run(r, t, den0, f.x, f.z, R); if (this.count > 7000) break; } }
    for (const b of this.batch.values()) b.flush();
  }

  private run(r: RoadRun, t: number, den0: number, fx: number, fz: number, R: number) {
    const m = r.mat, n = Math.max(1, r.info & 15), one = (r.info & 16) !== 0, hw = r.w / 2, lw = (hw * 2 - (m === 32 ? 2.4 : m === 31 ? 1.6 : 2)) / n;
    if (lw < 1.8) return;
    const gap = m === 32 ? 42 : m === 31 ? 38 : 74, den = den0 * (m === 32 ? 0.95 : m === 31 ? 0.7 : 0.42), S0 = r.s[0], S1 = r.s[r.n - 1], R2 = R * R;
    for (let ln = 0; ln < n; ln++) {
      const dir = one ? 1 : ln >= n * 0.5 ? 1 : -1, spd = (m === 32 ? 24 : m === 31 ? 10 : 7.5) * (0.9 + 0.2 * h11(ln + 3)), off = -lw * n * 0.5 + (ln + 0.5) * lw;
      const a = dir * S0 - t * spd, b = dir * S1 - t * spd, c0 = Math.floor(Math.min(a, b) / gap), c1 = Math.floor(Math.max(a, b) / gap);
      let seg = 0;
      for (let ci = dir > 0 ? c0 : c1; dir > 0 ? ci <= c1 : ci >= c0; ci += dir) {
        if (h21(ci + ln * 17, r.info + 7) >= den) continue;
        const sc = ci * gap + gap * 0.5 - (h11(ci * 3.7 + ln) - 0.5) * gap * 0.4, s = (sc + t * spd) * dir;
        if (s < S0 || s > S1) continue;
        while (seg < r.n - 2 && r.s[seg + 1] < s) seg++;
        const k = (s - r.s[seg]) / Math.max(0.01, r.s[seg + 1] - r.s[seg]), ix = r.x[seg] + (r.x[seg + 1] - r.x[seg]) * k, iz = r.z[seg] + (r.z[seg + 1] - r.z[seg]) * k;
        const rx = r.rx[seg] + (r.rx[seg + 1] - r.rx[seg]) * k, rz = r.rz[seg] + (r.rz[seg + 1] - r.rz[seg]) * k, X = ix + rx * off, Z = iz + rz * off;
        if ((X - fx) ** 2 + (Z - fz) ** 2 > R2) continue;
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
