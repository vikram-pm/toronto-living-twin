import * as THREE from 'three';
import type { Engine } from '../engine/engine.ts';
import { U } from '../engine/env.ts';
import { briggs, smokeFootprint, DEBRIS, GLASS, type TowerDamage, sigmaY, TOWER, windAt, type TowerFire, type TowerMeasures, type TowerRun, stepAt, ASSUME } from './tower.ts';

/** What the CN Tower incident looks like in the scene, driven by the same physics as the numbers:
 *  smoke as a Briggs plume carried by the live wind, flames sized by the heat release rate, glass falling with drag
 *  and wind drift in real time, the six outside elevators running their evacuation trips, fire trucks at the base. */
const SOFT = {
  vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; uniform float uScale; varying float vA; varying vec3 vC;
    void main(){ vA=alpha; vC=color; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=min(220., size*uScale/max(1.,-mv.z)); gl_Position=projectionMatrix*mv; }`,
  fragmentShader: `precision highp float; varying float vA; varying vec3 vC; uniform float uGlow;
    void main(){ vec2 p=gl_PointCoord-.5; float r=length(p); if(r>.5) discard; float k = uGlow>.5 ? pow(1.-r*2.,1.6) : smoothstep(.5,.1,r); gl_FragColor=vec4(vC, vA*k); }`,
};
class Cloud {
  pts: THREE.Points; pos: Float32Array; size: Float32Array; alpha: Float32Array; col: Float32Array; n = 0;
  constructor(public cap: number, glow: boolean, parent: THREE.Object3D) {
    this.pos = new Float32Array(cap * 3); this.size = new Float32Array(cap); this.alpha = new Float32Array(cap); this.col = new Float32Array(cap * 3);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('size', new THREE.BufferAttribute(this.size, 1)); g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const m = new THREE.ShaderMaterial({ ...SOFT, transparent: true, depthWrite: false, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { uScale: { value: 800 }, uGlow: { value: glow ? 1 : 0 } } });
    this.pts = new THREE.Points(g, m); this.pts.frustumCulled = false; this.pts.renderOrder = glow ? 40 : 35; parent.add(this.pts);
  }
  begin() { this.n = 0; }
  put(x: number, y: number, z: number, s: number, a: number, r: number, g: number, b: number) { if (this.n >= this.cap) return; const i = this.n++; this.pos.set([x, y, z], i * 3); this.size[i] = s; this.alpha[i] = a; this.col.set([r, g, b], i * 3); }
  end(scale: number) { const g = this.pts.geometry; g.setDrawRange(0, this.n); for (const k of ['position', 'size', 'alpha', 'color']) (g.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true; (this.pts.material as THREE.ShaderMaterial).uniforms.uScale.value = scale; }
}

interface Puff { s: number; jy: number; jz: number; age: number; life: number; dark: number }
interface Shard { x: number; y: number; z: number; vx: number; vy: number; vz: number; k: number; landed: boolean; age: number; hot?: boolean }

export class TowerFX {
  group = new THREE.Group(); private smoke: Cloud; private flame: Cloud; private glass: Cloud; private lights: Cloud;
  private puffs: Puff[] = []; private shards: Shard[] = []; private landed: { x: number; z: number }[] = []; private spots: { x: number; z: number; t: number }[] = []; private debrisAcc = 0; private amb: THREE.InstancedMesh; private emitAcc = 0; private glassAcc = 0;
  private zone = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0x8a6f9e, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide })); private zoneKey = ''; footprint: ReturnType<typeof smokeFootprint> = null;
  private cars: THREE.InstancedMesh; private trucks: THREE.InstancedMesh; private m4 = new THREE.Matrix4(); private seed = 1;
  constructor(private en: Engine) {
    this.group.visible = false; en.scene.add(this.group);
    this.smoke = new Cloud(2600, false, this.group); this.flame = new Cloud(160, true, this.group); this.glass = new Cloud(1600, true, this.group); this.lights = new Cloud(64, true, this.group);
    this.cars = new THREE.InstancedMesh(new THREE.BoxGeometry(3.2, 4.2, 3.2), new THREE.MeshBasicMaterial({ color: 0xf6e7b0 }), 6); this.cars.frustumCulled = false;
    this.trucks = new THREE.InstancedMesh(new THREE.BoxGeometry(10, 3.4, 2.6), new THREE.MeshLambertMaterial({ color: 0xb3241c }), 8); this.trucks.frustumCulled = false;
    this.zone.renderOrder = 31; this.zone.frustumCulled = false; this.amb = new THREE.InstancedMesh(new THREE.BoxGeometry(6.5, 2.8, 2.4), new THREE.MeshLambertMaterial({ color: 0xf4f4f0 }), 16); this.amb.frustumCulled = false; this.amb.count = 0;
    this.group.add(this.cars, this.trucks, this.zone, this.amb);
  }
  private rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
  hide() { this.group.visible = false; }
  reset() { this.puffs = []; this.shards = []; this.landed = []; this.spots = []; }
  get landedCount() { return this.landed.length; }

  /** tMin: scenario time in minutes (fractional); dt: real seconds since the last frame. */
  update(dt: number, run: TowerRun, f: TowerFire, m: TowerMeasures, tMin: number, wind: { mps: number; dir: number }, dmg: TowerDamage) {
    this.group.visible = true; dt = Math.min(dt, 0.1);
    const base = Math.max(0, this.en.city.height(TOWER.x, TOWER.z)), fy = base + f.level, st = stepAt(run, tMin), Q = st.Q / 1000;   // MW
    const b = ((wind.dir + 180) * Math.PI) / 180, wx = Math.sin(b), wz = -Math.cos(b), cx = -wz, cz = wx, u = windAt(wind.mps, f.level);
    const scale = this.en.r.domElement.height / (2 * Math.tan((this.en.rig.cam.fov * Math.PI) / 360));
    const burning = Q > 0.02 && tMin >= 0, ts = tMin * 60;

    // ── smoke: puffs emitted at a rate set by the plume's mass flow, carried at the wind speed at that height, rising on the Briggs curve and spreading at urban dispersion widths. 3× speed.
    const pl = briggs(0.7 * Math.max(Q, 0.05), u), sim = dt;   // real time
    if (burning) { this.emitAcc += sim * Math.min(40, 4 + Q * 3); while (this.emitAcc > 1) { this.emitAcc--; this.puffs.push({ s: 4 + this.rnd() * 10, jy: this.rnd() * 2 - 1, jz: this.rnd() * 2 - 1, age: 0, life: 240 + this.rnd() * 160, dark: Math.min(1, Q / 6) }); } }
    this.smoke.begin();
    this.puffs = this.puffs.filter((p) => (p.age += sim) < p.life);
    for (const p of this.puffs) {
      p.s += u * sim * (0.85 + 0.3 * Math.abs(p.jz) * 0.5); const sy = sigmaY(p.s), sz = sy * 0.85, x = TOWER.x + wx * p.s + cx * p.jz * sy, z = TOWER.z + wz * p.s + cz * p.jz * sy, y = fy + 4 + pl.rise(p.s) + p.jy * sz * 0.6;
      const a = Math.min(1, p.age / 3) * (1 - p.age / p.life) * 0.32 * Math.max(0.2, 1 - p.s / 8000), g = 0.34 - p.dark * 0.22 + Math.min(0.2, p.s / 20000);
      this.smoke.put(x, y, z, 10 + sy * 0.9, a, g, g * 0.97, g * 0.95);
    }
    this.smoke.end(scale);

    // ── smoke footprint on the ground: the shelter-indoors area, drawn on the terrain downwind
    const fk = [Math.round(Q * 2), Math.round(u), Math.round(wind.dir / 5)].join(); if (fk !== this.zoneKey) { this.zoneKey = fk; this.footprint = burning ? smokeFootprint(f.level, 0.7 * Q, u) : null; const P: number[] = [], fp = this.footprint;
      if (fp) { const N = 40; for (let i = 0; i < N; i++) { const xa = fp.from * (fp.to / fp.from) ** (i / N), xb = fp.from * (fp.to / fp.from) ** ((i + 1) / N), wa = fp.width(xa), wb = fp.width(xb), pt = (d: number, w: number) => { const x = TOWER.x + wx * d + cx * w, z = TOWER.z + wz * d + cz * w; return [x, Math.max(0, this.en.city.height(x, z)) + 6, z]; };
        P.push(...pt(xa, -wa), ...pt(xb, -wb), ...pt(xb, wb), ...pt(xa, -wa), ...pt(xb, wb), ...pt(xa, wa)); } }
      this.zone.geometry.dispose(); this.zone.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); }
    this.zone.visible = !!this.footprint;
    // ── flames on the pod, sized by the heat release rate (flame height ~ Q^(2/5), Heskestad)
    this.flame.begin();
    if (burning) { const L = 0.235 * st.Q ** 0.4 - 1.02 * 2, n = Math.round(Math.min(90, 8 + Q * 5)), t = U.uTime.value as number, arc = f.id === 'antenna' ? 0.4 : Math.min(Math.PI * 2, 0.6 + Q * 0.5), r = f.id === 'antenna' ? 3 : TOWER.podR + 1;
      for (let i = 0; i < n; i++) { const a = -Math.atan2(wz, wx) + Math.PI + (i / n - 0.5) * arc, fl = 0.6 + 0.4 * Math.sin(t * 9 + i * 1.7) * Math.sin(t * 5.3 + i), hgt = Math.max(1.2, L) * fl, k = (i % 4) / 3;   // four layers from the flame base (yellow-white) to the tips (deep orange)
        this.flame.put(TOWER.x + Math.cos(a) * r, fy - 2 + hgt * k, TOWER.z + Math.sin(a) * r, 3 + hgt * (0.9 - k * 0.45), 0.5 * fl * (1 - k * 0.5), 1, 0.75 - k * 0.45, 0.3 - k * 0.25); } }
    if (dmg.roofFire && burning && run.roofMW && ts < run.attackS + 1500) { const t = U.uTime.value as number, L = Math.max(4, 0.235 * (run.roofMW * 1000) ** 0.4 - 1.02 * 6);   // open pool fire on the roof, Heskestad flame height for a ~6 m pool
      for (let i = 0; i < 70; i++) { const a = (i / 70) * Math.PI * 2, rr = 6 + ((i * 7) % 11), fl = 0.6 + 0.4 * Math.sin(t * 8 + i * 2.1) * Math.sin(t * 4.7 + i), k = (i % 4) / 3;
        this.flame.put(TOWER.x + Math.cos(a) * rr, fy + 12 + L * fl * k, TOWER.z + Math.sin(a) * rr, 4 + L * fl * (0.8 - k * 0.4), 0.45 * fl * (1 - k * 0.5), 1, 0.7 - k * 0.45, 0.25 - k * 0.2); } }
    // spot fires where burning debris landed: each burns a few minutes and dies down
    const now = U.uTime.value as number; this.spots = this.spots.filter((p) => now - p.t < 240);
    for (const p of this.spots) { const age = (now - p.t) / 240, fl = 0.6 + 0.4 * Math.sin(now * 9 + p.x), y = Math.max(0, this.en.city.height(p.x, p.z)); this.flame.put(p.x, y + 1.5, p.z, 5 * (1 - age) * fl + 1.5, 0.6 * (1 - age), 1, 0.55, 0.15); }
    this.flame.end(scale);

    // ── falling glass: each piece integrated with gravity and drag relative to the wind (same equations as the cordon), in real time
    if (st.glassBroken) { this.glassAcc += dt * Math.min(14, 3 + Q); while (this.glassAcc > 1) { this.glassAcc--; const g = GLASS[Math.floor(this.rnd() * GLASS.length)], a = this.rnd() * Math.PI * 2, out = 1 + this.rnd() * 2;
      this.shards.push({ x: TOWER.x + Math.cos(a) * TOWER.podR, y: fy - this.rnd() * 6, z: TOWER.z + Math.sin(a) * TOWER.podR, vx: Math.cos(a) * out, vy: 0, vz: Math.sin(a) * out, k: (0.5 * 1.2 * g.cd * g.area) / g.mass, landed: false, age: 0 }); } }
    if (dmg.roofFire && burning && ts < run.attackS + 300) { this.debrisAcc += dt * 1.2; while (this.debrisAcc > 1) { this.debrisAcc--; const g = DEBRIS[Math.floor(this.rnd() * DEBRIS.length)], a = this.rnd() * Math.PI * 2, out = 1 + this.rnd() * 2;
      this.shards.push({ x: TOWER.x + Math.cos(a) * TOWER.podR, y: fy + 4, z: TOWER.z + Math.sin(a) * TOWER.podR, vx: Math.cos(a) * out, vy: 0, vz: Math.sin(a) * out, k: (0.5 * 1.2 * g.cd * g.area) / g.mass, landed: false, age: 0, hot: true }); } }
    this.glass.begin();
    for (const s of this.shards) { if (s.landed) continue; const h = s.y - base, uw = windAt(wind.mps, h), rx = s.vx - uw * wx, rz = s.vz - uw * wz, sp = Math.hypot(rx, s.vy, rz);
      s.vx += -s.k * sp * rx * dt; s.vz += -s.k * sp * rz * dt; s.vy += (-9.81 - s.k * sp * s.vy) * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.age += dt;
      const gy = Math.max(0, this.en.city.height(s.x, s.z)); if (s.y <= gy + 0.5) { s.landed = true; if (s.hot) { if (this.spots.length < 120) this.spots.push({ x: s.x, z: s.z, t: U.uTime.value as number }); } else if (this.landed.length < 900) this.landed.push({ x: s.x, z: s.z }); } else { const tw = 0.6 + 0.4 * Math.sin(s.age * 14 + s.x); if (s.hot) this.glass.put(s.x, s.y, s.z, 4.5, 0.9, 1, 0.5 * tw + 0.2, 0.1); else this.glass.put(s.x, s.y, s.z, 1.8, 0.75 * tw, 0.8, 0.92, 1); } }
    this.shards = this.shards.filter((s) => !s.landed);
    for (const l of this.landed) this.glass.put(l.x, Math.max(0, this.en.city.height(l.x, l.z)) + 0.6, l.z, 1.6, 0.6, 0.75, 0.9, 1);
    this.glass.end(scale);

    // ── the six outside elevators: round trips at 6.1 m/s once the evacuation starts; recalled to the base if not used
    const occ = Math.min(f.level, TOWER.lookout), trip = (2 * occ) / 6.1 + ASSUME.loadS, evac = m.elevators && !dmg.elevatorsOut && ts > run.alarmS + ASSUME.preMove && (run.outS == null || ts < run.outS + 60);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.5, ph = evac ? (((ts - run.alarmS - ASSUME.preMove + (i * trip) / 6) % trip) + trip) % trip : 0, ride = trip - ASSUME.loadS, k = ph < ASSUME.loadS / 2 ? 1 : ph < ASSUME.loadS / 2 + ride / 2 ? 1 - (ph - ASSUME.loadS / 2) / (ride / 2) : ph < ASSUME.loadS + ride / 2 ? 0 : (ph - ASSUME.loadS - ride / 2) / (ride / 2);
      this.m4.makeTranslation(TOWER.x + Math.cos(a) * 9.5, base + 3 + (evac ? Math.min(1, Math.max(0, k)) : 0) * (occ - 6), TOWER.z + Math.sin(a) * 9.5); this.cars.setMatrixAt(i, this.m4); }
    this.cars.instanceMatrix.needsUpdate = true;

    // ── fire trucks at the base once they arrive (NFPA 1710 target), with flashing lights
    const nT = ts >= run.arriveS ? Math.min(8, 2 + Math.floor((ts - run.arriveS) / 45)) : 0; this.trucks.count = nT; this.lights.begin(); const tt = U.uTime.value as number;
    for (let i = 0; i < nT; i++) { const a = 2.2 + i * 0.32, r = 62 + (i % 2) * 14, x = TOWER.x + Math.cos(a) * r, z = TOWER.z + Math.sin(a) * r, y = Math.max(0, this.en.city.height(x, z));
      this.m4.makeRotationY(-a).setPosition(x, y + 1.7, z); this.trucks.setMatrixAt(i, this.m4); const on = Math.sin(tt * 12 + i) > 0;
      this.lights.put(x, y + 4.2, z, 7, on ? 1 : 0.15, 1, 0.15, 0.1); this.lights.put(x + Math.cos(a) * 3, y + 4.2, z + Math.sin(a) * 3, 7, on ? 0.15 : 1, 0.2, 0.35, 1); }
    this.trucks.instanceMatrix.needsUpdate = true;
    const nA = ts >= run.arriveS + 60 ? Math.min(16, Math.max(2, Math.ceil(run.exposed / 25)), 2 + Math.floor((ts - run.arriveS - 60) / 30)) : 0; this.amb.count = nA;
    for (let i = 0; i < nA; i++) { const ang = Math.atan2(-wz, -wx) + (i - nA / 2) * 0.05, r = run.innerR + 40 + (i % 3) * 9, x = TOWER.x + Math.cos(ang) * r, z = TOWER.z + Math.sin(ang) * r, y = Math.max(0, this.en.city.height(x, z));   // staged upwind, outside the perimeter
      this.m4.makeRotationY(-ang).setPosition(x, y + 1.4, z); this.amb.setMatrixAt(i, this.m4); const on = Math.sin(tt * 10 + i * 1.3) > 0; this.lights.put(x, y + 3.2, z, 6, on ? 1 : 0.2, 1, 0.1, 0.1); }
    this.amb.instanceMatrix.needsUpdate = true; this.lights.end(scale);
  }
}
