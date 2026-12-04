import * as THREE from 'three';
import type { Engine } from '../engine/engine.ts';
import { U } from '../engine/env.ts';
import { Batch, MODELS } from '../live/models.ts';
import type { RoadRun } from '../engine/roads.ts';
import { FloodModel, hazardRating, HAZARD, type FloodState } from './flood.ts';
import { CAR, carInWater, crowdSpeed, floatDepth, PED_FLOW, type CarState } from './physics.ts';

/** Physical effects of a running scenario in the 3D scene.
 *  - Water: a surface at the computed level, streaking downstream at the Manning velocity of each cell; optional hazard colours.
 *  - Cars caught in a flood: stall, slide or float by buoyancy and drag (physics.ts), drifting with the current when afloat.
 *  - Snow crashes: wrecks with hazard beacons where the collision risk says they happen.
 *  - Evacuation: walkers heading for the streets out of the area at crowd speed, queueing at each exit's flow capacity. */
const hash = (a: number, b = 0) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const PAINT = ['#f2f2ef', '#16171a', '#8e9296', '#5b5f64', '#7d1b1b', '#1d3557', '#2c4a7a', '#c9c2b0'].map((c) => new THREE.Color(c));

interface Stranded { x: number; z: number; x0: number; z0: number; yaw: number; spin: number; kind: string; col: THREE.Color; state: CarState; y: number }
interface Walker { x: number; z: number; ex: number; ez: number; exit: number; done: boolean; out: number; col: THREE.Color }

export class ScenarioFX {
  water: THREE.Mesh; hazard = false;
  private batches = new Map<string, Batch>(); private group = new THREE.Group(); private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private up = new THREE.Vector3(0, 1, 0); private one = new THREE.Vector3(1, 1, 1);
  private cars: Stranded[] = []; private carKey = ''; carCounts: Record<CarState, number> = { driving: 0, stalled: 0, sliding: 0, floating: 0 };
  private crashes: { x: number; z: number; yaw: number; c1: THREE.Color; c2: THREE.Color }[] = []; private crashKey = '';
  walkers: Walker[] = []; exits: { x: number; z: number; w: number; q: number }[] = []; evacT = 0; evacRunning = false; evacStats = { inside: 0, out: 0, queued: 0, minutes: 0, peopleEach: 20 };

  constructor(private en: Engine) {
    this.group.matrixAutoUpdate = false; en.scene.add(this.group);
    for (const k of ['sedan', 'suv', 'hatch', 'van', 'person', 'beacon']) this.batches.set(k, new Batch(MODELS[k].geo, false, this.group, () => {}, 64));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uTime: U.uTime, uHaz: { value: 0 } },
      vertexShader: 'attribute vec3 color; attribute vec3 flow; attribute float hz; varying vec3 vC,vF; varying vec2 vXZ; varying float vH; void main(){ vC=color; vF=flow; vH=hz; vec4 w=modelMatrix*vec4(position,1.); vXZ=w.xz; gl_Position=projectionMatrix*viewMatrix*w; }',
      fragmentShader: `precision highp float; uniform float uTime,uHaz; varying vec3 vC,vF; varying vec2 vXZ; varying float vH;
        void main(){ vec3 c=vC; float a=.8;
          if(uHaz>.5){ c = vH<.75? vec3(.44,.69,.88) : vH<1.25? vec3(.95,.69,.2) : vH<2.? vec3(.89,.34,.18) : vec3(.61,.11,.13); a=.86; }
          float sp=vF.z;
          if(sp>.05){ vec2 d=normalize(vF.xy+1e-5), n=vec2(-d.y,d.x); float u=dot(vXZ,d), w=dot(vXZ,n);
            float s=fract(u/18.-uTime*sp/18.+sin(w*.11)*.6+sin(w*.37)*.15); float k=smoothstep(0.,.06,s)*smoothstep(.3,.06,s)*(.55+.45*sin(w*.7+u*.05));
            c+=vec3(.55,.5,.4)*k*min(1.,sp/2.5)*.55; }   // muddy streaks moving downstream at the computed velocity
          else c+=vec3(.05)*sin(vXZ.x*.21+uTime*1.4)*sin(vXZ.y*.19-uTime*1.1);   // standing water: slow ripples
          gl_FragColor=vec4(c,a); }`,
    });
    this.water = new THREE.Mesh(new THREE.BufferGeometry(), mat); this.water.renderOrder = 30; this.water.frustumCulled = false; this.group.add(this.water);
  }
  setHazard(on: boolean) { this.hazard = on; ((this.water.material as THREE.ShaderMaterial).uniforms.uHaz.value = on ? 1 : 0); }
  hide() { this.group.visible = false; }

  /** Rebuild the water surface from a flood state. */
  waterMesh(f: FloodModel, s: FloodState) {
    this.group.visible = true; this.water.visible = true;
    const P: number[] = [], Cc: number[] = [], F: number[] = [], Hz: number[] = [], c = new THREE.Color(), deep = new THREE.Color('#123a6b'), shallow = new THREE.Color('#5fb0e8'), mud = new THREE.Color('#6b5a3a'), h = this.en.city;
    for (let j = 0; j < f.nz; j++) for (let i = 0; i < f.nx; i++) {
      const k = j * f.nx + i, d = s.depth[k]; if (d < 0.1) continue; const x = f.x0 + i * f.cell, z = f.z0 + j * f.cell, lvl = h.height(x + f.cell / 2, z + f.cell / 2) + d;
      c.copy(shallow).lerp(deep, Math.min(1, d / 2.5)); if (s.kind[k] === 2) c.lerp(mud, 0.4);
      const hr = hazardRating(d, s.vel[k]);
      for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) { P.push(x + a * f.cell, lvl, z + b * f.cell); Cc.push(c.r, c.g, c.b); F.push(s.dx[k], s.dz[k], s.vel[k]); Hz.push(hr); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 3)); g.setAttribute('flow', new THREE.Float32BufferAttribute(F, 3)); g.setAttribute('hz', new THREE.Float32BufferAttribute(Hz, 1));
    this.water.geometry.dispose(); this.water.geometry = g;
  }

  /** Cars on the streets in view when the water comes: each one's fate from depth and current at its spot. */
  floodCars(f: FloodModel, s: FloodState, key: string, dt: number) {
    const fc = this.en.rig.focus;
    if (key !== this.carKey) {   // new storm or view: park cars along the loaded streets near the camera
      this.carKey = key; this.cars = [];
      for (const rt of this.en.city.roads.values()) { if (Math.abs(rt.cx - fc.x) > 2600 || Math.abs(rt.cz - fc.z) > 2600) continue; for (const r of rt.runs) this.parkAlong(r); }
    }
    const cnt: Record<CarState, number> = { driving: 0, stalled: 0, sliding: 0, floating: 0 };
    for (const c of this.cars) {
      const k = f.idx(c.x, c.z), d = k >= 0 ? s.depth[k] : 0, v = k >= 0 ? s.vel[k] : 0, ground = this.en.city.height(c.x, c.z);
      const st = carInWater(d, v); c.state = c.state === 'floating' && d > 0.3 ? 'floating' : st; cnt[c.state]++;
      if (c.state === 'sliding' || c.state === 'floating') {   // carried by the water, at most 250 m from where it was caught
        const ux = k >= 0 ? s.dx[k] : 0, uz = k >= 0 ? s.dz[k] : 0, carry = (c.state === 'floating' ? 0.8 : 0.35) * Math.max(v, 0.15);
        if (Math.hypot(c.x - c.x0, c.z - c.z0) < 250) { c.x += ux * carry * dt; c.z += uz * carry * dt; c.yaw += c.spin * dt * (c.state === 'floating' ? 1 : 0.3); }
      }
      // floating cars ride at the surface minus their draft; stalled ones sit on the road, water over the wheels
      const draft = Math.min(d, floatDepth), y = c.state === 'floating' ? ground + d - draft + CAR.clear * 0.3 + Math.sin(performance.now() / 900 + c.x) * 0.06 : ground + 0.03;
      c.y += (y - c.y) * Math.min(1, dt * 2);
      if (c.state === 'driving') continue;
      this.q.setFromAxisAngle(this.up, c.yaw); if (c.state === 'floating') this.q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.sin(performance.now() / 1300 + c.z) * 0.06));
      this.m.compose(new THREE.Vector3(c.x, c.y, c.z), this.q, this.one); this.batches.get(c.kind)!.add(this.m, c.col, hash(c.x0), 0);
    }
    this.carCounts = cnt;
  }
  private parkAlong(r: RoadRun) {
    if (r.mat < 30) return; const step = r.mat === 32 ? 70 : r.mat === 31 ? 45 : 60;
    for (let i = 0; i + 1 < r.n; i++) {
      const L = Math.hypot(r.x[i + 1] - r.x[i], r.z[i + 1] - r.z[i]); for (let a = 0; a < L; a += step) {
        const hsh = hash(Math.round(r.x[i] + a), Math.round(r.z[i])); if (hsh > 0.55) continue; const k = a / L, x = r.x[i] + (r.x[i + 1] - r.x[i]) * k, z = r.z[i] + (r.z[i + 1] - r.z[i]) * k, side = hsh < 0.27 ? 1 : -1, off = (r.w / 4) * side;
        const yaw = Math.atan2(-(r.x[i + 1] - r.x[i]) * side, -(r.z[i + 1] - r.z[i]) * side), cx = x + r.rx[i] * off, cz = z + r.rz[i] * off;
        this.cars.push({ x: cx, z: cz, x0: cx, z0: cz, yaw, spin: (hsh - 0.27) * 0.4, kind: ['sedan', 'suv', 'hatch', 'van'][Math.floor(hsh * 7.2) % 4], col: PAINT[Math.floor(hsh * 97) % PAINT.length], state: 'driving', y: this.en.city.height(cx, cz) });
        if (this.cars.length > 1500) return;
      }
    }
  }

  /** Wrecks on snowy streets near the camera: how many follows the collision-risk multiplier. */
  snowCrashes(risk: number, key: string) {
    const fc = this.en.rig.focus, k = key + ':' + Math.round(fc.x / 1500) + ':' + Math.round(fc.z / 1500);
    if (k !== this.crashKey) {
      this.crashKey = k; this.crashes = []; const share = Math.max(0, risk - 1) * 0.06;   // crash sites per street sample, growing with risk
      for (const rt of this.en.city.roads.values()) { if (Math.abs(rt.cx - fc.x) > 2200 || Math.abs(rt.cz - fc.z) > 2200) continue; for (const r of rt.runs) { if (r.mat < 30 || r.n < 3) continue; const i = Math.floor(r.n / 2), hs = hash(Math.round(r.x[i]), Math.round(r.z[i])); if (hs > share) continue; const yaw = Math.atan2(-(r.x[i + 1] - r.x[i]), -(r.z[i + 1] - r.z[i])); this.crashes.push({ x: r.x[i], z: r.z[i], yaw, c1: PAINT[Math.floor(hs * 1e4) % PAINT.length], c2: PAINT[Math.floor(hs * 3e4) % PAINT.length] }); } }
    }
    const blink = Math.floor(performance.now() / 450) % 2 === 0;
    for (const c of this.crashes) {
      const y = this.en.city.height(c.x, c.z) + 0.03, fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      // the follower could not stop: rear-ended at an angle, both cars pushed into the curb lane
      this.q.setFromAxisAngle(this.up, c.yaw + 0.35); this.m.compose(new THREE.Vector3(c.x, y, c.z), this.q, this.one); this.batches.get('sedan')!.add(this.m, c.c1, 0.3, 0);
      this.q.setFromAxisAngle(this.up, c.yaw - 0.2); this.m.compose(new THREE.Vector3(c.x - fx * 4.6, y, c.z - fz * 4.6 + 0.6), this.q, this.one); this.batches.get('suv')!.add(this.m, c.c2, 0.6, 0);
      if (blink) { this.m.compose(new THREE.Vector3(c.x - fx * 2.3, y + 3.2, c.z - fz * 2.3), this.q.identity(), new THREE.Vector3(1.4, 1.4, 1.4)); this.batches.get('beacon')!.add(this.m, PAINT[0], 0, 0); }
    }
    return this.crashes.length;
  }

  /** Start an evacuation: one walker per `each` people, spread over the area by where people are. */
  startEvac(zone: { x: number; z: number; r: number }, people: number, exits: { x: number; z: number }[], widthEach: number) {
    const each = Math.max(5, Math.ceil(people / 1400)); this.evacStats = { inside: people, out: 0, queued: 0, minutes: 0, peopleEach: each };
    this.exits = exits.map((e) => ({ ...e, w: widthEach, q: 0 })); this.walkers = []; this.evacT = 0; this.evacRunning = true;
    const n = Math.round(people / each), cols = ['#d9603b', '#3b7dd9', '#e8c547', '#5aa469', '#f2f2ef', '#9a5bd1'].map((c) => new THREE.Color(c));
    for (let i = 0; i < n; i++) {
      const a = hash(i, 7) * Math.PI * 2, rr = Math.sqrt(hash(i, 11)) * zone.r * 0.95, x = zone.x + Math.cos(a) * rr, z = zone.z + Math.sin(a) * rr;
      let best = 0, bd = Infinity; this.exits.forEach((e, k) => { const d = Math.hypot(e.x - x, e.z - z); if (d < bd) { bd = d; best = k; } });
      const e = this.exits[best], ox = e.x - zone.x, oz = e.z - zone.z, ol = Math.hypot(ox, oz) || 1;
      this.walkers.push({ x, z, ex: e.x + (ox / ol) * 160, ez: e.z + (oz / ol) * 160, exit: best, done: false, out: 0, col: cols[i % cols.length] });
    }
  }
  /** Advance the crowd by dt seconds of simulated time. */
  stepEvac(zone: { x: number; z: number; r: number }, simDt: number) {
    if (!this.evacRunning) return; this.evacT += simDt; const each = this.evacStats.peopleEach, rel = this.exits.map((e) => (PED_FLOW * e.w * simDt) / each);   // walkers an exit can pass this step
    const near = this.exits.map(() => 0); for (const w of this.walkers) if (!w.done && !w.out) { const e = this.exits[w.exit]; if (Math.hypot(e.x - w.x, e.z - w.z) < 30) near[w.exit]++; }
    let inside = 0, queued = 0;
    for (const w of this.walkers) {
      if (w.done) continue; const e = this.exits[w.exit];
      const tx = w.out ? w.ex : e.x, tz = w.out ? w.ez : e.z, dx = tx - w.x, dz = tz - w.z, d = Math.hypot(dx, dz);
      if (!w.out && d < 12) { if (rel[w.exit] >= 1 || hash(w.x | 0, this.evacT | 0) < rel[w.exit]) { rel[w.exit]--; w.out = 1; } else { queued++; inside++; continue; } }
      if (w.out && d < 6) { w.done = true; continue; }
      // crowd density near the exit (walkers × people each over the queue area) slows everyone heading there
      const D = w.out ? 0.3 : Math.min(4, (near[w.exit] * each) / (Math.PI * 30 * 30) * 2.5), v = crowdSpeed(D) * simDt;
      w.x += (dx / d) * Math.min(v, d); w.z += (dz / d) * Math.min(v, d); if (!w.out) inside++;
    }
    this.evacStats.inside = inside * each; this.evacStats.queued = queued * each; this.evacStats.out = (this.walkers.length - inside) * each; this.evacStats.minutes = this.evacT / 60;
    if (inside === 0) this.evacRunning = false;
  }
  drawWalkers() {
    const s = 2.2, sc = new THREE.Vector3(s, s, s);   // drawn 2.2× life size so the crowd reads from above
    for (const w of this.walkers) { if (w.done) continue; const e = this.exits[w.exit], yaw = Math.atan2(-(e.x - w.x), -(e.z - w.z)); this.q.setFromAxisAngle(this.up, yaw); this.m.compose(new THREE.Vector3(w.x, this.en.city.height(w.x, w.z), w.z), this.q, sc); this.batches.get('person')!.add(this.m, w.col, 0, 0); }
  }
  flush() { this.group.visible = true; for (const b of this.batches.values()) b.flush(); }
}
export { HAZARD };
