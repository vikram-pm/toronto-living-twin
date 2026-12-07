import * as THREE from 'three';
import type { Engine } from './engine.ts';
import { U } from './env.ts';
import { LEVEL } from './falls-terrain.ts';

/** The Niagara Falls fireworks: launched from inside the gorge between the American and Horseshoe Falls, a five-minute show at
 *  10 p.m. (Niagara Falls Tourism / Niagara Parks: nightly at 10 p.m. through the summer season, five minutes each).
 *
 *  Physics: a shell leaves the mortar at v0 = √(2gH) to burst near its apogee H (about 30 m per inch of shell: 3–6 inch shells,
 *  90–200 m); stars leave the burst at 20–45 m/s and slow under quadratic air drag (dv/dt = −k|v|v, k ≈ 0.06 /m for a burning
 *  star) and gravity, drifting with the live wind, burning 1.5–4 s. Willows burn longer and droop; crossettes split. */
const G = 9.81;
const PAL: [number, number, number][] = [[1, 0.25, 0.2], [0.25, 0.55, 1], [0.3, 1, 0.45], [1, 0.85, 0.3], [0.85, 0.35, 1], [1, 1, 1], [1, 0.55, 0.15], [0.3, 0.95, 1]];
type Kind = 'peony' | 'chrys' | 'willow' | 'ring' | 'palm' | 'crossette' | 'strobe';
interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; r: number; g: number; b: number; s: number; k: number; trail: number; split: number; strobe: boolean; shell: Kind | null }

const VERT = `attribute float size; attribute float alpha; attribute vec3 color; uniform float uScale; varying float vA; varying vec3 vC;
  void main(){ vA=alpha; vC=color; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=clamp(size*uScale/max(1.,-mv.z),1.5,90.); gl_Position=projectionMatrix*mv; }`;
const FRAG = `precision highp float; varying float vA; varying vec3 vC; uniform float uDay;
  void main(){ vec2 p=gl_PointCoord-.5; float r=length(p); if(r>.5) discard; float k=pow(1.-r*2.,2.2)+smoothstep(.12,0.,r)*1.5; gl_FragColor=vec4(vC*k*vA*mix(2.2,.9,uDay),1.); }`;

export class Fireworks {
  private pts: THREE.Points; private pos: Float32Array; private size: Float32Array; private alpha: Float32Array; private col: Float32Array; private cap = 14000;
  private ps: P[] = []; private t = -1; private next = 0; private seed = 11; private launch = [new THREE.Vector2(24930, 62800), new THREE.Vector2(24990, 62700), new THREE.Vector2(24870, 62905)];
  private lastHour = -1; private mat: THREE.ShaderMaterial;
  /** the show's clock hour, from the app's clock (lighting time); set by main */
  hour: () => number = () => U.uHour.value;
  constructor(private en: Engine) {
    this.pos = new Float32Array(this.cap * 3); this.size = new Float32Array(this.cap); this.alpha = new Float32Array(this.cap); this.col = new Float32Array(this.cap * 3);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('size', new THREE.BufferAttribute(this.size, 1)); g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uScale: { value: 800 }, uDay: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 41; en.scene.add(this.pts);
    en.onFrame.push((dt) => this.frame(Math.min(dt, 0.05)));
  }
  get running() { return this.t >= 0; }
  /** start the five-minute show now */
  start() { this.t = 0; this.next = 0; }
  /** end the show and clear the sky */
  stop() { this.t = -1; this.ps.length = 0; }
  private rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
  private add(p: Partial<P> & { x: number; y: number; z: number }) { if (this.ps.length >= this.cap) return; this.ps.push({ vx: 0, vy: 0, vz: 0, age: 0, life: 2, r: 1, g: 1, b: 1, s: 2, k: 0.06, trail: 0, split: 0, strobe: false, shell: null, ...p }); }

  private fire(kind: Kind, big: boolean) {
    const L = this.launch[Math.floor(this.rnd() * this.launch.length)], H = (big ? 170 : 105) + this.rnd() * 40, v0 = Math.sqrt(2 * G * H);
    this.add({ x: L.x + (this.rnd() - 0.5) * 20, y: LEVEL.gorge + 1, z: L.y + (this.rnd() - 0.5) * 20, vx: (this.rnd() - 0.5) * 3, vy: v0, vz: (this.rnd() - 0.5) * 3, life: v0 / G - 0.15, r: 1, g: 0.75, b: 0.4, s: 1.6, k: 0, trail: 1, shell: kind });
  }
  private burst(p: P) {
    const kind = p.shell!, c = PAL[Math.floor(this.rnd() * PAL.length)], c2 = PAL[Math.floor(this.rnd() * PAL.length)], gold: [number, number, number] = [1, 0.7, 0.3];
    const n = kind === 'ring' ? 70 : kind === 'palm' ? 14 : kind === 'crossette' ? 18 : 110 + Math.floor(this.rnd() * 60), sp = kind === 'willow' ? 24 : kind === 'palm' ? 34 : 30 + this.rnd() * 12;
    const ax = new THREE.Vector3(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).normalize();
    for (let i = 0; i < n; i++) {
      let d: THREE.Vector3;
      if (kind === 'ring') { const a = (i / n) * Math.PI * 2, u = new THREE.Vector3().crossVectors(ax, new THREE.Vector3(0, 1, 0)).normalize(), w = new THREE.Vector3().crossVectors(ax, u); d = u.multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a)); }
      else { const z = this.rnd() * 2 - 1, a = this.rnd() * Math.PI * 2, r = Math.sqrt(1 - z * z); d = new THREE.Vector3(r * Math.cos(a), z, r * Math.sin(a)); }
      const v = sp * (0.85 + this.rnd() * 0.3), cc = kind === 'willow' || kind === 'palm' ? gold : i % 3 === 0 && kind === 'peony' ? c2 : c;
      this.add({ x: p.x, y: p.y, z: p.z, vx: p.vx * 0.3 + d.x * v, vy: p.vy * 0.3 + d.y * v, vz: p.vz * 0.3 + d.z * v, life: kind === 'willow' ? 3.6 + this.rnd() : kind === 'palm' ? 2.6 : 1.6 + this.rnd() * 0.9, r: cc[0], g: cc[1], b: cc[2], s: kind === 'palm' ? 3.4 : 2.4, k: kind === 'willow' ? 0.11 : 0.06, trail: kind === 'chrys' || kind === 'willow' || kind === 'palm' ? 1 : 0, split: kind === 'crossette' ? 1 : 0, strobe: kind === 'strobe' });
    }
    // the burst's own flash
    this.add({ x: p.x, y: p.y, z: p.z, life: 0.25, r: c[0] * 0.8 + 0.2, g: c[1] * 0.8 + 0.2, b: c[2] * 0.8 + 0.2, s: 40, k: 0 });
  }

  private frame(dt: number) {
    const hr = this.hour();
    if (this.lastHour >= 0 && this.lastHour < 22 && hr >= 22 && hr < 22.2) this.start(); // 10 p.m. each night
    this.lastHour = hr;
    if (this.t >= 0) {
      this.t += dt; const T = 300, finale = this.t > T - 35;
      if (this.t > T) this.t = -1;
      else if (this.t >= this.next) {
        const kinds: Kind[] = ['peony', 'chrys', 'willow', 'ring', 'palm', 'crossette', 'strobe'], n = finale ? 4 : this.t < 15 ? 3 : 1;
        for (let i = 0; i < n; i++) this.fire(kinds[Math.floor(this.rnd() * kinds.length)], this.rnd() < (finale ? 0.6 : 0.35));
        this.next = this.t + (finale ? 0.5 + this.rnd() * 0.4 : this.t < 15 ? 2.5 : 1.1 + this.rnd() * 1.6);
      }
    }
    if (!this.ps.length) { this.pts.visible = false; return; }
    this.pts.visible = true;
    const wx = U.uWind.value.x, wz = U.uWind.value.y, ws = 1 + U.uWave.value * 11; let n = 0;
    for (let i = this.ps.length - 1; i >= 0; i--) {
      const p = this.ps[i]; p.age += dt;
      if (p.age > p.life) {
        if (p.shell) this.burst(p);
        else if (p.split) for (let j = 0; j < 4; j++) { const a = (j / 4) * Math.PI * 2 + this.rnd(); this.add({ x: p.x, y: p.y, z: p.z, vx: p.vx + Math.cos(a) * 14, vy: p.vy + (this.rnd() - 0.3) * 8, vz: p.vz + Math.sin(a) * 14, life: 1 + this.rnd() * 0.5, r: p.r, g: p.g, b: p.b, s: 2, k: 0.08 }); }
        this.ps[i] = this.ps[this.ps.length - 1]; this.ps.pop(); continue;
      }
      // quadratic drag relative to the moving air, then gravity
      const rx = p.vx - wx * ws, rz = p.vz - wz * ws, sp = Math.hypot(rx, p.vy, rz), dk = p.k * sp * dt;
      p.vx -= rx * dk; p.vy -= p.vy * dk + G * dt * (p.shell ? 1 : 0.85); p.vz -= rz * dk;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.trail && this.rnd() < (p.shell ? 0.9 : 0.45)) this.add({ x: p.x, y: p.y, z: p.z, vy: -1, life: p.shell ? 0.5 : 0.9, r: Math.min(1, p.r * 0.6 + 0.4), g: p.g * 0.6 + 0.25, b: p.b * 0.4 + 0.1, s: 1.2, k: 0.4 });
      const f = p.age / p.life; let a = f < 0.7 ? 1 : 1 - (f - 0.7) / 0.3; if (p.strobe) a *= Math.sin(p.age * 40 + i) > 0.2 ? 1.4 : 0.05; if (p.s > 30) a = 1 - f;
      if (n < this.cap) { this.pos.set([p.x, p.y, p.z], n * 3); this.size[n] = p.s; this.alpha[n] = a; this.col.set([p.r, p.g, p.b], n * 3); n++; }
    }
    const g = this.pts.geometry; g.setDrawRange(0, n); for (const k of ['position', 'size', 'alpha', 'color']) (g.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
    this.mat.uniforms.uScale.value = this.en.r.domElement.height / (2 * Math.tan((this.en.rig.cam.fov * Math.PI) / 360));
    this.mat.uniforms.uDay.value = 1 - U.uNight.value;
  }
}
