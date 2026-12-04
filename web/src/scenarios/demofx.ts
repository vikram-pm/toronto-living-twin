import * as THREE from 'three';
import type { Engine } from '../engine/engine.ts';
import { DEMO, type Demo } from './demolition.ts';

/** The demolition in the scene, computed from scenario time so scrubbing works both ways:
 *  the tower crushing down at the modelled rate, chunks thrown out at the crush front, the rubble pile growing,
 *  and the dust surge spreading over the ground and drifting downwind on the live wind. */
const SOFT = {
  vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; uniform float uScale; varying float vA; varying vec3 vC;
    void main(){ vA=alpha; vC=color; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=min(240., size*uScale/max(1.,-mv.z)); gl_Position=projectionMatrix*mv; }`,
  fragmentShader: `precision highp float; varying float vA; varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5); if(r>.5) discard; gl_FragColor=vec4(vC, vA*smoothstep(.5,.08,r)); }`,
};
const N_DUST = 1400, N_CHUNK = 260;

export class DemoFX {
  group = new THREE.Group(); private tower: THREE.Mesh; private pile: THREE.Mesh; private chunks: THREE.InstancedMesh; private dust: THREE.Points;
  private pos = new Float32Array(N_DUST * 3); private size = new Float32Array(N_DUST); private alpha = new Float32Array(N_DUST); private col = new Float32Array(N_DUST * 3);
  private seeds = Array.from({ length: N_DUST }, (_, i) => { const r = (k: number) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); }; return [r(1), r(2), r(3), r(4)]; });
  private cs = Array.from({ length: N_CHUNK }, (_, i) => { const r = (k: number) => { const x = Math.sin(i * 39.3468 + k * 11.135) * 24634.6345; return x - Math.floor(x); }; return { te: r(1), ang: r(2) * Math.PI * 2, v: 4 + r(3) * 10, up: r(4) * 6, s: 0.6 + r(5) * 1.8 }; });
  private m4 = new THREE.Matrix4();
  constructor(private en: Engine) {
    this.group.visible = false; en.scene.add(this.group);
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64; const g = cv.getContext('2d')!; g.fillStyle = '#8d949b'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#3c4650'; for (let y = 6; y < 64; y += 16) for (let x = 4; x < 64; x += 12) g.fillRect(x, y, 8, 9);
    const tex = new THREE.CanvasTexture(cv); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(DEMO.w / 12, DEMO.floors / 4); tex.colorSpace = THREE.SRGBColorSpace;
    this.tower = new THREE.Mesh(new THREE.BoxGeometry(DEMO.w, 1, DEMO.d).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ map: tex, color: 0xd9d6cf }));
    this.pile = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 1, 1, 24, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: 0x8a847a }));
    this.chunks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.7, 0.9), new THREE.MeshBasicMaterial({ color: 0x7b7a76 }), N_CHUNK); this.chunks.frustumCulled = false;
    const gd = new THREE.BufferGeometry(); gd.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); gd.setAttribute('size', new THREE.BufferAttribute(this.size, 1)); gd.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1)); gd.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.dust = new THREE.Points(gd, new THREE.ShaderMaterial({ ...SOFT, transparent: true, depthWrite: false, uniforms: { uScale: { value: 800 } } })); this.dust.frustumCulled = false; this.dust.renderOrder = 36;
    this.group.add(this.tower, this.pile, this.chunks, this.dust);
  }
  hide() { this.group.visible = false; }
  update(d: Demo, t: number, wind: { mps: number; dir: number }) {
    this.group.visible = true; const base = Math.max(0, this.en.city.height(DEMO.x, DEMO.z)), b = ((wind.dir + 180) * Math.PI) / 180, wx = Math.sin(b), wz = -Math.cos(b);
    // the standing part of the tower
    const h = d.standing(t); this.tower.visible = h > 0.5; this.tower.scale.set(1, Math.max(0.01, h), 1); this.tower.position.set(DEMO.x, base, DEMO.z);
    // rubble pile, growing as the floors come down
    const k = Math.min(1, Math.max(0, (DEMO.H - h) / DEMO.H)), R = Math.max(DEMO.w, DEMO.d) / 2 + 15; this.pile.visible = k > 0.01;
    this.pile.scale.set(R * (0.6 + 0.4 * k), Math.max(0.1, d.pilePeak * k), R * (0.6 + 0.4 * k)); this.pile.position.set(DEMO.x, base, DEMO.z);
    // chunks thrown out at the crush front, simple ballistics to the ground
    let n = 0;
    for (const c of this.cs) { const te = c.te * d.T; if (t < te) continue; const y0 = d.standing(te) + 2, dt = t - te, vy = c.up, tLand = (vy + Math.sqrt(vy * vy + 2 * 9.81 * y0)) / 9.81, tt = Math.min(dt, tLand), r = Math.max(DEMO.w, DEMO.d) / 2 + c.v * tt, y = Math.max(0, y0 + vy * tt - 4.9 * tt * tt);
      this.m4.makeScale(c.s, c.s, c.s).setPosition(DEMO.x + Math.cos(c.ang) * r, base + y + 0.3, DEMO.z + Math.sin(c.ang) * r); this.chunks.setMatrixAt(n++, this.m4); }
    this.chunks.count = n; this.chunks.instanceMatrix.needsUpdate = true;
    // dust: surge ring along the ground, billowing up, then carried downwind and spreading
    const sR = d.surge(t), dr = d.drift(t), fade = t < 0 ? 0 : Math.min(1, t / 3) * Math.max(0, 1 - Math.max(0, t - 240) / 360), scale = this.en.r.domElement.height / (2 * Math.tan((this.en.rig.cam.fov * Math.PI) / 360));
    for (let i = 0; i < N_DUST; i++) { const [a, f, hf, q] = this.seeds[i], ang = a * Math.PI * 2, rr = Math.sqrt(f) * Math.max(sR, (DEMO.w * (t > 0 ? 1 : 0))) * (dr.w / Math.max(1, d.surgeMax)),
        lx = Math.cos(ang) * rr, lz = Math.sin(ang) * rr, x = DEMO.x + lx + wx * dr.x * (0.6 + 0.8 * q), z = DEMO.z + lz + wz * dr.x * (0.6 + 0.8 * q), y = base + 4 + Math.min(DEMO.H * 0.6, hf ** 1.5 * (18 + sR * 0.7) * (1 - f * 0.7));   // billows: taller near the site, low along the edge of the surge
      this.pos.set([x, y, z], i * 3); this.size[i] = (12 + sR * 0.16 + dr.w * 0.05) * (0.5 + q); this.alpha[i] = fade * 0.17 * (1.25 - f) * (h > DEMO.H - 1 ? 0 : 1); const g = 0.58 + q * 0.16; this.col.set([g, g * 0.95, g * 0.86], i * 3); }
    for (const k of ['position', 'size', 'alpha', 'color']) (this.dust.geometry.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
    (this.dust.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
  }
}
