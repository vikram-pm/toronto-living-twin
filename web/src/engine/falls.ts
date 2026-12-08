import * as THREE from 'three';
import type { Engine } from './engine.ts';
import { COMMON_FRAG, COMMON_VERT, U } from './env.ts';
import { flow, waterMaterial } from './water.ts';
import { CRESTS, GORGE, UPPER, LEVEL, inside, riverAt, WHIRL, RIVER, riverLevelAt } from './falls-terrain.ts';
import { toX, toZ } from '../../../shared/geo.ts';

/** Niagara Falls as water, not as a map: the curtains thrown off each crest on a ballistic path, green over the lip and
 *  white below; foam on the rapids and the plunge pool from a flow map; the mist plume rising off the pool and drifting
 *  with the live wind; the two tour boats; and the coloured illumination at night.
 *
 *  Physics: a sheet leaving the crest at speed v0 falls as x = v0·t, y = −g·t²/2, so it lands after t = √(2h/g) (3.5 s
 *  for the 57–60 m Horseshoe drop), v0·t out from the crest. Crest speeds are the mean flow over the lip: about 2,800 m³/s
 *  over the 670 m Horseshoe crest at roughly 0.6 m depth gives ≈ 7 m/s; the American and Bridal Veil carry about a tenth
 *  of the river and leave at ≈ 3 m/s. The streaks in the curtain move at the falling water's own speed, g·t. */
const G = 9.81;
const V0 = { horseshoe: 7, american: 3.2, bridal: 2.6 } as const;
const BOTTOM = { horseshoe: LEVEL.gorge - 1, american: LEVEL.gorge + 2, bridal: LEVEL.gorge + 2 } as const;
const TOP = { horseshoe: LEVEL.crest, american: LEVEL.crestA, bridal: LEVEL.crestA } as const;
const CENTER = new THREE.Vector2(24900, 61000);
/** the flow map covers the falls, the gorge, the Whirlpool Rapids and the Whirlpool: [x, z, w, h] */
const FLOW_BOX = [24200, 55600, 2400, 8560] as const;
/** white water down the lower river by centreline index: smooth deep current past the Rainbow Bridge, the Class 6 Whirlpool
 *  Rapids from about 43.103 N to the Whirlpool, then the Devil's Hole rapids below it */
const RAPIDS: [number, number][] = [[2, 0.3], [6, 0.24], [11, 0.24], [15, 0.4], [17, 0.78], [20, 0.95], [24, 0.9], [26, 0.6], [28, 0.4], [38, 0.3], [40, 0.5], [45, 0.55], [48, 0.15], [67, 0.06]];
const keyed = (k: [number, number][], i: number) => { for (let j = 1; j < k.length; j++) if (i <= k[j][0]) return k[j - 1][1] + (k[j][1] - k[j - 1][1]) * ((i - k[j - 1][0]) / (k[j][0] - k[j - 1][0])); return k[k.length - 1][1]; };

const CURTAIN_VERT = COMMON_VERT + /* glsl */ `
attribute vec3 nrm; attribute vec3 fall; attribute float edg; varying vec3 vW; varying vec3 vN; varying vec3 vF; varying float vE;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=nrm; vF=fall; vE=edg; gl_Position=projectionMatrix*viewMatrix*w; }`;
const CURTAIN_FRAG = COMMON_FRAG + /* glsl */ `
varying vec3 vW; varying vec3 vN; varying vec3 vF; varying float vE; uniform vec3 uIllum;
void main(){
  float u=vF.x, drop=vF.y, s=max(vF.z,0.), ap=clamp(1.+vF.z,0.,1.), tt=sqrt(2.*max(drop,0.)/9.81);
  // pattern advected at the water's own falling speed: sampled at time-of-flight minus clock
  float ph=tt-uTime*.85;
  float n=noise(vec2(u*.031,ph*.21))*.5+noise(vec2(u*.093+.3,ph*.63))*.32+noise(vec2(u*.27+.7,ph*1.7))*.18;
  ${'' /* fine streaks, only where they are bigger than a pixel, so the sheet reads as falling water up close and never shimmers far off */}
  float fw=fwidth(u), st=noise(vec2(u*.42+3.1,ph*2.6))*.6+noise(vec2(u*1.3+7.7,ph*5.2))*.4; n=mix(n,n*.62+st*.38,smoothstep(3.,.8,fw));
  float edge=1.-smoothstep(2.,18.,vE); ${'' /* the sheet thins and breaks up at its ends */}
  float white=clamp(smoothstep(.05,.42,s)*(.5+.75*n)+smoothstep(.45,.95,s)*.45+edge*.45+smoothstep(.6,1.,s)*.35,0.,1.);
  vec3 N=normalize(gl_FrontFacing?vN:-vN), V=normalize(cameraPosition-vW);
  float sh=shadowAt(vW,N)*cloudShadow(vW), wrap=max(dot(N,uSunDir),0.)*.6+.4, back=pow(max(dot(-V,uSunDir),0.),4.)*.6;
  vec3 light=uSunCol*(.18+.5*max(uSunDir.y,0.))*(wrap+back)*(.5+.5*sh)+uSkyCol*1.1;
  vec3 green=vec3(.085,.4,.31)*light*(.8+.4*n), foam=vec3(.9,.94,.95)*light;
  float fr=.03+.6*pow(1.-max(dot(N,V),0.),4.); green=mix(green,sky(reflect(-V,N)),fr*(1.-white));
  ${'' /* at night the floodlights colour the white water most, the glassy green hardly at all */}
  vec3 c=mix(green,foam,white)+uIllum*uNight*(.02+.5*white*white*(.35+1.1*n*n));
  float a=mix(.8,.96,white)*mix(1.,smoothstep(.1,.4,n),s*.3+edge*.6)*(1.-smoothstep(.7,1.,s)*.92)*ap*smoothstep(0.,10.,vE);
  gl_FragColor=vec4(fog(c,vW,cameraPosition),a);
}`;

const SOFT_VERT = `attribute float size; attribute float alpha; attribute vec3 color; uniform float uScale; varying float vA; varying vec3 vC;
  void main(){ vA=alpha; vC=color; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=min(260., size*uScale/max(1.,-mv.z)); gl_Position=projectionMatrix*mv; }`;
const SOFT_FRAG = `precision highp float; varying float vA; varying vec3 vC;
  void main(){ vec2 p=gl_PointCoord-.5; float r=length(p); if(r>.5) discard; gl_FragColor=vec4(vC, vA*smoothstep(.5,.05,r)); }`;

interface Drop { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; s0: number; s1: number; a: number }
interface Boat { obj: THREE.Group; path: THREE.Vector2[]; len: number[]; total: number; phase: number; name: string; operator: string; dock: string; trip: number; along: number; speed: number; wake: THREE.ShaderMaterial }

const sstep = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Falls {
  group = new THREE.Group();
  private curtain: THREE.ShaderMaterial; private illum = new THREE.Vector3();
  /** where each curtain lands, and how much water: the mist sources */
  private sources: { x: number; z: number; y: number; nx: number; nz: number; w: number; kind: string }[] = [];
  private mist: { pts: THREE.Points; pos: Float32Array; size: Float32Array; alpha: Float32Array; col: Float32Array };
  private drops: Drop[] = []; private acc = 0; private seed = 7; private boats: Boat[] = []; private flowTex: THREE.DataTexture | null = null; private on = false; private boatMat = new THREE.MeshBasicMaterial({ vertexColors: true }); private winMat = new THREE.MeshBasicMaterial({ vertexColors: true });

  constructor(private en: Engine) {
    this.group.visible = false; en.scene.add(this.group);
    this.curtain = new THREE.ShaderMaterial({ uniforms: { ...U, uIllum: { value: this.illum } }, vertexShader: CURTAIN_VERT, fragmentShader: CURTAIN_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    for (const c of CRESTS) this.buildCurtain(c.pts, c.kind);
    const cap = 2600, pos = new Float32Array(cap * 3), size = new Float32Array(cap), alpha = new Float32Array(cap), col = new Float32Array(cap * 3), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('size', new THREE.BufferAttribute(size, 1)); g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: SOFT_VERT, fragmentShader: SOFT_FRAG, uniforms: { uScale: { value: 800 } }, transparent: true, depthWrite: false })); pts.frustumCulled = false; pts.renderOrder = 36;
    this.group.add(pts); this.mist = { pts, pos, size, alpha, col };
    this.buildBoats(); this.buildRiver();
    en.onFrame.push((dt) => this.frame(dt));
  }
  private rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }

  /** A curtain: for each point along the crest, the ballistic path of the water leaving it. */
  private buildCurtain(raw: [number, number][], kind: 'horseshoe' | 'american' | 'bridal') {
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < raw.length; i++) { const [ax, az] = raw[i], [bx, bz] = raw[i + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 3)); for (let k = 0; k < n; k++) pts.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]); }
    pts.push(raw[raw.length - 1]);
    const v0 = V0[kind], top = TOP[kind], drop = top - BOTTOM[kind], T = Math.sqrt((2 * drop) / G), R = 22, P: number[] = [], Nn: number[] = [], F: number[] = [], I: number[] = [], E: number[] = []; let u = 0; let U = 0; for (let i = 1; i < pts.length; i++) U += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 2)], b = pts[Math.min(pts.length - 1, i + 2)], tx = b[0] - a[0], tz = b[1] - a[1], tl = Math.hypot(tx, tz) || 1;
      let nx = -tz / tl, nz = tx / tl; if (!inside(GORGE, pts[i][0] + nx * 12, pts[i][1] + nz * 12)) { nx = -nx; nz = -nz; } // out over the gorge
      if (i) u += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      const flowK = kind === 'horseshoe' ? 0.75 + 0.5 * Math.exp(-(((i / pts.length - 0.62) / 0.18) ** 2)) : 1; // the deepest water pours through the apex
      for (let r = -3; r <= R; r++) { // two rows of glassy approach upstream of the lip, then the throw
        const s = Math.max(0, r / R), t = T * Math.pow(s, 1.15), out = r < 0 ? [0, -10, -22, -38][-r] : v0 * flowK * t + s * s * 4, y = top + 0.4 - 0.5 * G * t * t;
        P.push(pts[i][0] + nx * out, y, pts[i][1] + nz * out);
        const vx = v0 * flowK, vy = -G * t, vl = Math.hypot(vx, vy) || 1; // sheet normal: perpendicular to the path, in the plane of the throw
        Nn.push((nx * -vy) / vl, vx / vl, (nz * -vy) / vl); E.push(Math.min(u, U - u)); F.push(u, top - y, r === -3 ? -1 : r < 0 ? 0 : s);
        if (r === R && i % 2 === 0) this.sources.push({ x: pts[i][0] + nx * out, z: pts[i][1] + nz * out, y: BOTTOM[kind] + 1, nx, nz, w: kind === 'horseshoe' ? flowK : 0.4, kind });
      }
      if (i) for (let r = 0; r < R + 3; r++) { const a0 = (i - 1) * (R + 4) + r, b0 = i * (R + 4) + r; I.push(a0, b0, a0 + 1, b0, b0 + 1, a0 + 1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('nrm', new THREE.Float32BufferAttribute(Nn, 3)); g.setAttribute('fall', new THREE.Float32BufferAttribute(F, 3)); g.setAttribute('edg', new THREE.Float32BufferAttribute(E, 1)); g.setIndex(I); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.curtain); m.renderOrder = 34; this.group.add(m);
  }

  /** Foam amount, flow direction and zone over the falls, for the water shader. */
  private buildFlow() {
    const x0 = FLOW_BOX[0], z0 = FLOW_BOX[1], W = FLOW_BOX[2], H = FLOW_BOX[3], step = 8, nw = W / step, nh = H / step, d = new Uint8Array(nw * nh * 4);
    const far = { d: 1e9, px: 0, pz: 0, kind: '' };
    const near = (x: number, z: number) => { let best = { d: 1e9, px: 0, pz: 0, kind: '' }; for (const c of CRESTS) for (let i = 0; i + 1 < c.pts.length; i++) { const [ax, az] = c.pts[i], [bx, bz] = c.pts[i + 1], dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)), px = ax + dx * t, pz = az + dz * t, dd = Math.hypot(x - px, z - pz); if (dd < best.d) best = { d: dd, px, pz, kind: c.kind }; } return best; };
    for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) {
      const x = x0 + (i + 0.5) * step, z = z0 + (j + 0.5) * step, o = (j * nw + i) * 4, c = z > 61300 ? near(x, z) : far; let amt = 0, zone = 0, dx = c.px - x, dz = c.pz - z;
      if (inside(GORGE, x, z)) {
        zone = 128; dx = -dx; dz = -dz;
        amt = c.kind === 'horseshoe' ? Math.max(1 - sstep(25, 190, c.d), 0.62 * (1 - sstep(150, 520, c.d)), 0.3 * (1 - sstep(500, 1400, c.d)), 0.24) : Math.max(1 - sstep(6, 70, c.d), 0.45 * (1 - sstep(60, 300, c.d)), 0.24);
        const k = sstep(120, 700, c.d), l = Math.hypot(dx, dz) || 1; dx = (dx / l) * (1 - k); dz = (dz / l) * (1 - k) - k; // turning north down the gorge
      } else if (inside(UPPER, x, z)) {
        zone = 255; { // the river comes down from the south-east and only bends into the crest in the last few hundred metres
          const k = sstep(60, 320, c.d), l = Math.hypot(dx, dz) || 1, rx = c.kind === 'horseshoe' ? -0.72 : -0.86, rz = c.kind === 'horseshoe' ? -0.69 : -0.5;
          dx = (dx / l) * (1 - k) + rx * k; dz = (dz / l) * (1 - k) + rz * k;
        }
        amt = c.kind === 'horseshoe' ? 0.6 * (1 - sstep(220, 950, c.d)) * sstep(30, 110, c.d) : 0.8 * (1 - sstep(60, 600, c.d)) * sstep(8, 35, c.d);
      } else {
        const r = riverAt(x, z);
        if (r.inside) { // the lower river: the current down the gorge, the Whirlpool Rapids, and the Whirlpool turning counterclockwise
          dx = r.tx; dz = r.tz; amt = keyed(RAPIDS, r.i);
          if (r.wq < 1.12) {
            const rx = x - WHIRL.x, rz = z - WHIRL.z, rl = Math.hypot(rx, rz) || 1, vw = 1 - sstep(0.85, 1.12, r.wq);
            const cx = rz / rl - 0.28 * rx / rl, cz = -rx / rl - 0.28 * rz / rl; // counterclockwise seen from above (x east, z south), spiralling in
            dx = dx * (1 - vw) + cx * vw; dz = dz * (1 - vw) + cz * vw; amt = amt * (1 - vw) + (0.38 + 0.22 * sstep(0.4, 1, r.wq) * (0.5 + 0.5 * Math.sin(Math.atan2(rz, rx) * 2 + rl * 0.035)) + 0.1 * Math.max(0, Math.sin(Math.atan2(rz, rx) * 3 - rl * 0.05))) * vw; // spiral bands of foam
          }
          zone = amt > 0.5 ? 255 : 128;
        }
      }
      const l = Math.hypot(dx, dz) || 1; d[o] = Math.round(Math.min(1, amt) * 255); d[o + 1] = Math.round((dx / l * 0.5 + 0.5) * 255); d[o + 2] = Math.round((dz / l * 0.5 + 0.5) * 255); d[o + 3] = zone;
    }
    const t = new THREE.DataTexture(d, nw, nh, THREE.RGBAFormat); t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
    this.flowTex = t; flow.uFlow.value = t;
    flow.uFlowBox.value.set(x0, z0, W, H);
  }

  /** The lower river's own surface. The bake counts the gorge below the Rainbow Bridge as part of Lake Ontario, so it showed the
   *  lake plane at lake level; this lays the river at its real levels down the centreline and over the Whirlpool, wider than the
   *  gorge so the cliffs trim it. */
  private buildRiver() {
    const P: number[] = [], I: number[] = [], push = (x: number, y: number, z: number) => { P.push(x, y, z, 0); return P.length / 4 - 1; };
    let prev: [number, number] | null = null;
    for (let k = 1; k + 1 < RIVER.length; k++) {
      const a = RIVER[k], b = RIVER[k + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 25));
      for (let j = 0; j < n; j++) {
        const t = j / n, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t, i = k + t, dl = Math.hypot(b[0] - a[0], b[1] - a[1]), sx = -(b[1] - a[1]) / dl, sz = (b[0] - a[0]) / dl, w = i > 27 && i < 38 ? 320 : 250, y = riverLevelAt(i) - 0.35; // just under the falls pool's own water where they overlap
        const l = push(x + sx * w, y, z + sz * w), r = push(x - sx * w, y, z - sz * w); if (prev) I.push(prev[0], prev[1], l, prev[1], r, l); prev = [l, r];
      }
    }
    const c = push(WHIRL.x, riverLevelAt(33), WHIRL.z), ring: number[] = []; for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2; ring.push(push(WHIRL.x + Math.cos(a) * WHIRL.rx * 1.25, riverLevelAt(33), WHIRL.z + Math.sin(a) * WHIRL.rz * 1.25)); }
    for (let i = 0; i < 48; i++) I.push(c, ring[(i + 1) % 48], ring[i]);
    const g = new THREE.BufferGeometry(); g.setAttribute('pos4', new THREE.Float32BufferAttribute(P, 4)); g.setAttribute('position', new THREE.Float32BufferAttribute(P.filter((_, i) => i % 4 !== 3), 3)); g.setIndex(I); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, waterMaterial('inland')); m.renderOrder = 4; this.group.add(m);
  }
  private buildBoats() {
    // shading baked into vertex colours by face direction, so the boats sit in the scene's light without a light rig
    const bake = (g: THREE.BufferGeometry, col: number | THREE.Color) => {
      g = g.index ? g.toNonIndexed() : g; g.computeVertexNormals(); const n = g.getAttribute('normal'), c = new Float32Array(n.count * 3), base = new THREE.Color(col);
      for (let i = 0; i < n.count; i++) { const k = n.getY(i) > 0.5 ? 1 : n.getY(i) < -0.5 ? 0.35 : 0.6 + 0.16 * n.getX(i) + 0.06 * n.getZ(i); c.set([base.r * k, base.g * k, base.b * k], i * 3); }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g;
    };
    /** the plan of a tour boat: square-ish stern, straight sides, a fine bow */
    const plan = (L: number, B: number, dx = 0) => { const s = new THREE.Shape(), hl = L / 2, hb = B / 2;
      s.moveTo(dx - hl, -hb * 0.8); s.quadraticCurveTo(dx - hl, -hb, dx - hl + 1.6, -hb); s.lineTo(dx + hl * 0.2, -hb); s.quadraticCurveTo(dx + hl * 0.82, -hb * 0.92, dx + hl, 0);
      s.quadraticCurveTo(dx + hl * 0.82, hb * 0.92, dx + hl * 0.2, hb); s.lineTo(dx - hl + 1.6, hb); s.quadraticCurveTo(dx - hl, hb, dx - hl, hb * 0.8); s.closePath(); return s; };
    const ext = (sh: THREE.Shape, h: number, y0: number, col: number) => { const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 8 }); g.rotateX(-Math.PI / 2); g.translate(0, y0, 0); return bake(g, col); };
    const ring = (L: number, B: number, t: number, dx: number, h: number, y0: number, col: number) => { const o = plan(L, B, dx), hole = plan(L - 2 * t, B - 2 * t, dx); o.holes.push(new THREE.Path(hole.getPoints(16).reverse())); return ext(o, h, y0, col); };
    const mat = this.boatMat, glass = this.winMat, L = 30, B = 9.6;
    const ll = (a: [number, number][]) => a.map(([la, lo]) => new THREE.Vector2(toX(lo), toZ(la)));
    // Niagara City Cruises (red ponchos, Canadian dock) and Maid of the Mist (blue, US dock): out to the Horseshoe basin, a slow turn in the spray, back
    const routes = [
      { name: 'Niagara City Cruises', operator: 'Niagara City Cruises · Canadian dock', dock: 'Canadian dock, below Clifton Hill', poncho: 0xd2342a, path: [[43.0873, -79.0731], [43.0848, -79.0741], [43.0822, -79.0752], [43.0803, -79.0762], [43.0796, -79.0758], [43.0801, -79.0749], [43.0822, -79.0745], [43.0848, -79.0735], [43.0873, -79.0731]] as [number, number][], phase: 0 },
      { name: 'Maid of the Mist', operator: 'Maid of the Mist · US dock', dock: 'US dock, Prospect Point', poncho: 0x2f6fd0, path: [[43.0866, -79.0702], [43.0846, -79.0722], [43.0822, -79.0742], [43.0806, -79.0752], [43.0799, -79.0746], [43.0806, -79.0740], [43.0826, -79.0730], [43.0848, -79.0712], [43.0866, -79.0702]] as [number, number][], phase: 0.45 },
    ];
    for (const r of routes) {
      const o = new THREE.Group(), add = (g: THREE.BufferGeometry, m: THREE.Material = mat) => { const x = new THREE.Mesh(g, m); o.add(x); return x; };
      add(ext(plan(L, B), 2.3, -0.7, 0xf4f4f0)); add(ext(plan(L + 0.12, B + 0.12), 0.55, -0.75, 0x1d2f4a)); // hull and its navy waterline
      add(ext(plan(L * 0.76, B * 0.9, -1.6), 2.5, 1.6, 0xf0f0ec)); add(ext(plan(L * 0.76 + 0.1, B * 0.9 + 0.1, -1.6), 1.05, 2.35, 0x1b2630), glass); // main cabin, windows
      add(ext(plan(L * 0.8, B * 0.94, -1.4), 0.25, 4.1, 0xd8d8d4)); add(ring(L * 0.8, B * 0.94, 0.18, -1.4, 1.0, 4.35, 0xfafaf6)); // open upper deck and its rail
      const wh = new THREE.BoxGeometry(4.2, 2.2, 5.2); wh.translate(L * 0.17, 5.45, 0); add(bake(wh, 0xf2f2ee)); const ww = new THREE.BoxGeometry(4.3, 0.8, 5.3); ww.translate(L * 0.17, 5.8, 0); add(bake(ww, 0x1b2630), glass); // wheelhouse
      const mast = new THREE.CylinderGeometry(0.08, 0.08, 3.4, 5); mast.translate(L * 0.17, 8.2, 0); add(bake(mast, 0xdddddd));
      // passengers in ponchos, mostly on the open deck and at the bow rail
      const person = bake(new THREE.CylinderGeometry(0.26, 0.36, 1.45, 6).translate(0, 0.72, 0), r.poncho), N = 86, crowd = new THREE.InstancedMesh(person, mat, N), m4 = new THREE.Matrix4(); let rs = r.phase * 1e4 + 3;
      const rnd = () => ((rs = (rs * 16807) % 2147483647) / 2147483647);
      for (let k = 0; k < N; k++) { const bow = k > 72, x = bow ? L * 0.3 + rnd() * L * 0.12 : -L * 0.39 + rnd() * L * 0.5, w = bow ? B * 0.22 * (1 - (x - L * 0.3) / (L * 0.2)) : B * 0.4, y = bow ? 1.6 : 4.35; m4.makeRotationY(rnd() * 6.28).setPosition(x, y, (rnd() * 2 - 1) * w); crowd.setMatrixAt(k, m4); }
      o.add(crowd);
      // navigation lights: red to port, green to starboard, white on the mast
      for (const [c, z, y, x] of [[0xff3a2e, -B / 2 + 0.3, 2, L * 0.17], [0x3cff7a, B / 2 - 0.3, 2, L * 0.17], [0xffffff, 0, 9.9, L * 0.17]] as [number, number, number, number][]) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), new THREE.MeshBasicMaterial({ color: c })); b.position.set(x, y, z); o.add(b); }
      // the wake: a Kelvin V and the churned trail behind the stern
      const wake = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: U.uTime, uSpeed: { value: 0 }, uLight: { value: 1 } }, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
        fragmentShader: `precision highp float; varying vec2 vUv; uniform float uTime,uSpeed,uLight;
          float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); } float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y); }
          void main(){ float x=1.-vUv.x, y=vUv.y*2.-1., arm=abs(abs(y)-x*.92-.06), q=n(vec2(x*18.+uTime*1.4,y*7.))*.6+n(vec2(x*41.+uTime*2.,y*17.))*.4;
            float v=exp(-arm*arm*160.)*(1.-x)*(.55+.6*q), core=exp(-y*y/(.006+x*.05))*pow(1.-x,1.4)*(.5+.8*q), a=clamp((v+core)*uSpeed,0.,.85);
            gl_FragColor=vec4(vec3(.93,.96,.97)*uLight,a); }` });
      const wg = new THREE.PlaneGeometry(64, 30); wg.rotateX(-Math.PI / 2); wg.translate(-L / 2 - 30, 0.32, 0); const wm = new THREE.Mesh(wg, wake); wm.renderOrder = 6; o.add(wm);
      const path = ll(r.path), len = [0]; for (let i = 1; i < path.length; i++) len.push(len[i - 1] + path[i].distanceTo(path[i - 1]));
      this.group.add(o); this.boats.push({ obj: o, path, len, total: len[len.length - 1], phase: r.phase, name: r.name, operator: r.operator, dock: r.dock, trip: 0, along: 0, speed: 0, wake });
    }
  }
  /** The boat drawn under a screen point, if any (index), for picking. */
  pickBoat(x: number, y: number, cam: THREE.Camera, W: number, H: number) {
    if (!this.on) return -1; let best = -1, bd = 1e9; const p = new THREE.Vector3();
    this.boats.forEach((b, i) => { p.copy(b.obj.position).setY(b.obj.position.y + 3).project(cam); if (p.z > 1) return; const sx = ((p.x + 1) / 2) * W, sy = ((1 - p.y) / 2) * H, r = Math.max(26, 30 / Math.max(1, this.en.mpp)), d = Math.hypot(sx - x, sy - y); if (d < r && d < bd) { bd = d; best = i; } });
    return best;
  }
  boatPos(i: number) { return this.boats[i]?.obj.position ?? null; }
  boatInfo(i: number) {
    const b = this.boats[i]; if (!b) return null; const f = b.along / b.total;
    const now = b.trip <= 0 || b.trip >= 1 ? `At the dock, ${b.trip <= 0 ? 'boarding' : 'unloading'}` : f < 0.42 ? 'Heading up the gorge to the Horseshoe Falls' : f < 0.6 ? 'Holding in the Horseshoe Falls basin, in the spray' : 'Returning to the dock';
    return { name: b.name, operator: b.operator, dock: b.dock, now, knots: b.speed / 0.5144, x: b.obj.position.x, z: b.obj.position.z };
  }

  private frame(dt: number) {
    const f = this.en.rig.focus, near = Math.hypot(f.x - CENTER.x, f.z - CENTER.y) < 14000 && this.en.rig.pose.dist < 30000;
    if (near !== this.on) { this.on = near; this.group.visible = near; if (near && !this.flowTex) this.buildFlow(); flow.uFlowBox.value.z = near ? FLOW_BOX[2] : 0; }
    if (!near) return;
    const t = this.en.time, sun = U.uSunCol.value, sky = U.uSkyCol.value; const lit = Math.min(1, (sun.x + sun.y + sun.z) / 3 * 0.3 + (sky.x + sky.y + sky.z) / 3 * 0.9 + 0.08); this.boatMat.color.setScalar(lit); const nt = U.uNight.value; this.winMat.color.setRGB(lit + nt * 5.2, lit + nt * 3.9, lit + nt * 2.4); // cabin lights at night
    // night: the falls are lit in slowly changing colours
    const hue = (t / 40) % 1; this.illum.set(0.5 + 0.5 * Math.cos(6.283 * hue), 0.5 + 0.5 * Math.cos(6.283 * (hue - 0.33)), 0.5 + 0.5 * Math.cos(6.283 * (hue - 0.67))).multiplyScalar(0.5);
    this.mistStep(Math.min(dt, 0.1));
    for (const b of this.boats) {
      const cyc = 420, k = ((t / cyc + b.phase) % 1), trip = k < 0.12 ? 0 : k > 0.88 ? 1 : (k - 0.12) / 0.76; // at the dock, then the round trip
      const s = trip * b.total; let i = 1; while (i < b.len.length - 1 && b.len[i] < s) i++;
      const a = b.path[i - 1], c = b.path[i], u = (s - b.len[i - 1]) / Math.max(1e-3, b.len[i] - b.len[i - 1]);
      b.obj.position.set(a.x + (c.x - a.x) * u, LEVEL.gorge + 0.6 + Math.sin(t * 1.3 + b.phase * 9) * 0.25, a.y + (c.y - a.y) * u);
      b.trip = trip; b.along = s; const moving = trip > 0 && trip < 1, tgt = moving ? b.total / (cyc * 0.76) : 0; b.speed += (tgt - b.speed) * Math.min(1, dt * 0.8); b.wake.uniforms.uSpeed.value = Math.min(1, b.speed / 3); b.wake.uniforms.uLight.value = lit;
      b.obj.rotation.set(Math.sin(t * 0.9 + b.phase) * 0.03, -Math.atan2(c.y - a.y, c.x - a.x), Math.sin(t * 1.1) * 0.02);
    }
  }

  /** The plume: spray thrown up where each curtain lands, buoyed by the air the falling water drags down and pushes out,
   *  rising and spreading as it slows, carried off downwind. */
  private mistStep(dt: number) {
    const wx = U.uWind.value.x, wz = U.uWind.value.y, ws = 1 + U.uWave.value * 11, M = this.mist;
    this.acc += dt * 46;
    while (this.acc > 1 && this.drops.length < 2500) {
      this.acc--; const tot = this.sources.reduce((s, q) => s + q.w, 0); let r = this.rnd() * tot, q = this.sources[0]; for (const s of this.sources) { r -= s.w; if (r <= 0) { q = s; break; } }
      const big = q.kind === 'horseshoe';
      this.drops.push({ x: q.x + (this.rnd() - 0.5) * 12, y: q.y, z: q.z + (this.rnd() - 0.5) * 12, vx: q.nx * (3 + this.rnd() * 5), vy: (big ? (this.rnd() < 0.25 ? 0.6 : 5) : 2.5) + this.rnd() * 4, vz: q.nz * (3 + this.rnd() * 5), age: 0, life: (big ? 26 : 12) + this.rnd() * 18, s0: big ? 10 : 8, s1: big ? 45 + this.rnd() * 40 : 32, a: big ? 0.07 : 0.06 });
    }
    const sun = U.uSunCol.value, sky = U.uSkyCol.value, lum = Math.min(1.25, (sun.x + sun.y + sun.z) / 3 * 0.32 + (sky.x + sky.y + sky.z) / 3 * 0.95);
    let n = 0;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const p = this.drops[i]; p.age += dt; if (p.age > p.life) { this.drops[i] = this.drops[this.drops.length - 1]; this.drops.pop(); continue; }
      const drag = Math.exp(-dt / 6); p.vx = p.vx * drag + wx * ws * (1 - drag); p.vz = p.vz * drag + wz * ws * (1 - drag); p.vy = p.vy * Math.exp(-dt / 14) + 0.25 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const k = p.age / p.life, a = p.a * Math.min(1, p.age / 1.5) * (1 - k) * (1 - k);
      if (n < 2600) { M.pos.set([p.x, p.y, p.z], n * 3); M.size[n] = p.s0 + (p.s1 - p.s0) * Math.sqrt(k); M.alpha[n] = a; M.col.set([0.9 * lum, 0.93 * lum, 0.95 * lum], n * 3); n++; }
    }
    const g = M.pts.geometry; g.setDrawRange(0, n); for (const key of ['position', 'size', 'alpha', 'color']) (g.getAttribute(key) as THREE.BufferAttribute).needsUpdate = true;
    (M.pts.material as THREE.ShaderMaterial).uniforms.uScale.value = this.en.r.domElement.height / (2 * Math.tan((this.en.rig.cam.fov * Math.PI) / 360));
  }
}
