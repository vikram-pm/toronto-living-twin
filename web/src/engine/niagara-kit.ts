import * as THREE from 'three';
import { COMMON_FRAG, COMMON_VERT, U } from './env.ts';

/** A small kit for Niagara's hand-built structures: a mesh builder for beams, boxes and lathes with per-vertex colour, and two
 *  lit materials that share the city's sun, sky, shadows and fog. */
export class Kit {
  P: number[] = []; N: number[] = []; C: number[] = []; F: number[] = []; I: number[] = [];
  private v(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, f = [0, 0, 0]) { this.P.push(p.x, p.y, p.z); this.N.push(n.x, n.y, n.z); this.C.push(c.r, c.g, c.b); this.F.push(f[0], f[1], f[2]); return this.P.length / 3 - 1; }
  /** a quad a-b-c-d (counterclockwise seen from outside) with a flat normal */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, col: THREE.Color, f?: number[][]) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).normalize();
    const i = this.v(a, n, col, f?.[0]), j = this.v(b, n, col, f?.[1]), k = this.v(c, n, col, f?.[2]), l = this.v(d, n, col, f?.[3]); this.I.push(i, j, k, i, k, l);
  }
  /** a straight member from p0 to p1 with a w (sideways) by h (along `up`) section */
  beam(p0: THREE.Vector3, p1: THREE.Vector3, w: number, h: number, col: THREE.Color, up = new THREE.Vector3(0, 1, 0)) {
    const ax = new THREE.Vector3().subVectors(p1, p0); if (ax.lengthSq() < 1e-6) return; ax.normalize();
    let s = new THREE.Vector3().crossVectors(ax, up); if (s.lengthSq() < 1e-6) s = new THREE.Vector3().crossVectors(ax, new THREE.Vector3(1, 0, 0)); s.normalize();
    const u = new THREE.Vector3().crossVectors(s, ax).normalize(), hw = w / 2, hh = h / 2;
    const c = (p: THREE.Vector3, a: number, b: number) => p.clone().addScaledVector(s, a * hw).addScaledVector(u, b * hh);
    const a0 = c(p0, -1, -1), b0 = c(p0, 1, -1), c0 = c(p0, 1, 1), d0 = c(p0, -1, 1), a1 = c(p1, -1, -1), b1 = c(p1, 1, -1), c1 = c(p1, 1, 1), d1 = c(p1, -1, 1);
    this.quad(d0, c0, c1, d1, col); this.quad(a0, a1, b1, b0, col.clone().multiplyScalar(0.7)); this.quad(b0, b1, c1, c0, col.clone().multiplyScalar(0.88)); this.quad(a0, d0, d1, a1, col.clone().multiplyScalar(0.88));
    this.quad(a0, b0, c0, d0, col); this.quad(b1, a1, d1, c1, col);
  }
  box(c: THREE.Vector3, sx: number, sy: number, sz: number, col: THREE.Color, yaw = 0) {
    const ax = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)); this.beam(c.clone().addScaledVector(ax, -sx / 2), c.clone().addScaledVector(ax, sx / 2), sz, sy, col);
  }
  /** a surface of revolution about a vertical axis at c; prof = [radius, height] from the bottom up; f carries [u, v, glazed] */
  lathe(c: THREE.Vector3, prof: [number, number, number?][], col: (k: number) => THREE.Color, seg = 40) {
    const base = this.P.length / 3;
    for (let k = 0; k < prof.length; k++) {
      const [r, y, g] = prof[k], [r0, y0] = prof[Math.max(0, k - 1)], [r1, y1] = prof[Math.min(prof.length - 1, k + 1)], dr = r1 - r0, dy = y1 - y0;
      for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), n = new THREE.Vector3(ca * dy, -dr, sa * dy).normalize(); this.v(new THREE.Vector3(c.x + ca * r, c.y + y, c.z + sa * r), n, col(k), [a * r, y, g ?? 0]); }
    }
    for (let k = 0; k + 1 < prof.length; k++) for (let i = 0; i < seg; i++) { const a = base + k * (seg + 1) + i, b = a + seg + 1; this.I.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  geometry() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3)); g.setAttribute('fac', new THREE.Float32BufferAttribute(this.F, 3));
    g.setIndex(this.P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1)); g.computeBoundingSphere(); return g;
  }
}

const VERT = COMMON_VERT + /* glsl */ `attribute vec3 color; attribute vec3 fac; varying vec3 vW; varying vec3 vN; varying vec3 vC; varying vec3 vF;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); vC=color; vF=fac; gl_Position=projectionMatrix*viewMatrix*w; }`;
/** Painted steel, concrete and glass under the city's light. fac = [along the wall m, height m, glazed 0..1]: glazed walls get
 *  floors and window bays, sky reflections by day and a scatter of lit rooms by night. */
const FRAG = COMMON_FRAG + /* glsl */ `varying vec3 vW; varying vec3 vN; varying vec3 vC; varying vec3 vF; uniform vec3 uGlass; uniform float uFloor,uBay;
void main(){
  vec3 N=normalize(gl_FrontFacing?vN:-vN), V=normalize(cameraPosition-vW);
  float sh=shadowAt(vW,N)*cloudShadow(vW), ndl=max(dot(N,uSunDir),0.);
  vec3 light=uSunCol*ndl*sh*.9+uSkyCol*(.55+.45*N.y)+uGndCol*.25*(1.-N.y);
  vec3 c=vC*light;
  float g=vF.z*(1.-step(.6,abs(N.y)));
  if(g>.01){
    float fl=fract(vF.y/uFloor), by=fract(vF.x/uBay); vec2 cell=vec2(floor(vF.x/uBay),floor(vF.y/uFloor));
    float win=smoothstep(.1,.16,fl)*smoothstep(.9,.84,fl)*smoothstep(.06,.12,by)*smoothstep(.94,.88,by);
    float fr=.08+.85*pow(1.-max(dot(N,V),0.),4.);
    vec3 gl=uGlass*light*.35+sky(reflect(-V,N))*fr*.8;
    float lit=step(.55,h21(cell+floor(vW.xz*.03)))*uNight*(.7+.3*h21(cell*1.7));
    gl+=vec3(1.,.78,.5)*lit*1.4;
    c=mix(c,gl,win*g);
  }
  gl_FragColor=vec4(fog(c,vW,cameraPosition),1.);
}`;
export function kitMaterial(glass = new THREE.Vector3(0.18, 0.3, 0.34), floor = 3.2, bay = 2.6) {
  return new THREE.ShaderMaterial({ uniforms: { ...U, uGlass: { value: glass }, uFloor: { value: floor }, uBay: { value: bay } }, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide });
}
/** lamps that glow at night */
export function lampMaterial() {
  return new THREE.ShaderMaterial({ uniforms: { ...U }, vertexShader: COMMON_VERT + 'varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }', fragmentShader: COMMON_FRAG + 'varying vec3 vW; void main(){ vec3 c=mix(vec3(.55,.55,.52)*(uSkyCol+uSunCol*.3),vec3(3.,2.4,1.6),uNight); gl_FragColor=vec4(fog(c,vW,cameraPosition),1.); }' });
}
