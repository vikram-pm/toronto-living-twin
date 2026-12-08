import * as THREE from 'three';
import { U } from './env.ts';
import { groundMaterial } from './ground.ts';
import { buildingMaterial, depthMaterial } from './buildings.ts';
import { waterMaterial, shore } from './water.ts';
import { decodeHeight, type Sections } from './codec.ts';
import { roadRuns, type RoadTile } from './roads.ts';
import { lampMaterial, treeDepth, treeGeometry, treeMaterial, treeUniforms } from './trees.ts';
import { AREAS } from '../area.ts';
import { makeWarp, deckAt, deckHit, DECKS, type Warp } from './falls-terrain.ts';
import { cityFetch, url as appUrl } from '../net.ts';

export interface CityMeta {
  lat0: number; lon0: number; tile: number; cell: number; gx0: number; gn0: number; gw: number; gh: number; built: string; v?: string;
  tiles: Record<'g' | 'f' | 'b' | 'm' | 'l' | 't', [number, number][]>; hoods: { n: string; x: number; y: number; a: number; r: [number, number][] }[]; styles: string[];
}
type Decoded = { head: any; s: Sections; bytes: number };
interface Tile { key: string; kind: string; tx: number; ty: number; cx: number; cz: number; state: 0 | 1 | 2 | 3; objs: THREE.Object3D[]; used: number; info?: Int16Array; names?: string[]; bytes: number; wantT: number; fails: number }

/** normalized int16 -> metres */
const SC = 32767 / 16;
/** Free the CPU copy once the GPU has it; a lost context reloads the page. */
function once<T extends THREE.BufferAttribute>(a: T): T { a.onUpload(function (this: any) { this.array = null; } as any); return a; }
function geom(p: Int16Array, a: Uint8Array, i: Uint16Array | Uint32Array, r: number): THREE.BufferGeometry {
  // normalized formats only: SSCALED/USCALED have no native D3D/Metal equivalent and get converted on the CPU
  const g = new THREE.BufferGeometry();
  g.setAttribute('pos4', once(new THREE.BufferAttribute(p, 4, true)));
  g.setAttribute('attr', once(new THREE.BufferAttribute(a, 4, true))); g.setIndex(once(new THREE.BufferAttribute(i, 1)));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 40 / SC, 0), r / SC);
  return g;
}

/** Streams and level-of-details the baked city. */
export class City {
  group = new THREE.Group();
  heightData!: Float32Array; meta!: CityMeta; version = '';
  /** each baked area: its folder, grid, height texture and shore field. The first (Toronto) is the main one. */
  /** Niagara: the source index whose tiles get the falls rebuilt, and how */ private fallsSrc = -1; private warp: Warp | null = null;
  private srcs: { base: string; meta: CityMeta; version: string; height: Float32Array; tex: THREE.DataTexture; box: [number, number, number, number]; shore: { data: Uint8Array; box: number[]; tex: THREE.DataTexture } | null }[] = [];
  private tileSrc = new Map<string, number>(); private active = -1;
  private have: Record<string, Set<string>> = {};
  private tiles = new Map<string, Tile>();
  private queue: Tile[] = []; private inflight = 0; private ready: (() => void)[] = [];
  private mats = { base: groundMaterial('base'), overlay: groundMaterial('overlay'), structure: groundMaterial('structure'), far: groundMaterial('far'), farov: groundMaterial('faroverlay'), bld: buildingMaterial(false), bldFar: buildingMaterial(true), water: waterMaterial('inland'), waterFar: waterMaterial('far'), sea: waterMaterial('sea') };
  private treeGeo = [treeGeometry(1), treeGeometry(0)];
  quality = 1; showTrees = true; frame = 0; /** counts tiles built, so dependants know the city changed */ built = 0; sea!: THREE.Mesh; loadedOnce = false; pending = 0;
  /** lane centrelines of loaded ground tiles, for the 3D traffic */
  roads = new Map<string, RoadTile>();
  casters: THREE.Object3D[] = []; /** street lamps, for the water to reflect */ lights: THREE.Object3D[] = [];
  /** bytes of decoded tiles kept on the GPU */
  budget = 260e6;

  private workers: Worker[] = []; private jobs = new Map<number, { ok: (d: Decoded) => void; no: (e: unknown) => void }>(); private jid = 0;
  private decode(url: string): Promise<Decoded> {
    if (!this.workers.length) for (let i = 0; i < Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 1)); i++) { const w = new Worker(new URL('./tile.worker.ts', import.meta.url), { type: 'module' }); w.onmessage = (e) => { const j = this.jobs.get(e.data.id); this.jobs.delete(e.data.id); if (e.data.error) j?.no(e.data.error); else j?.ok(e.data); }; this.workers.push(w); }
    return new Promise((ok, no) => { const id = ++this.jid; this.jobs.set(id, { ok, no }); this.workers[id % this.workers.length].postMessage({ id, url: new URL(appUrl(url), location.href).href }); });
  }
  private async loadSrc(base: string) {
    const meta: CityMeta = await (await cityFetch(base + '/meta.json', { cache: 'no-cache' })).json(), version = meta.v ?? meta.built, m = meta;
    const h = decodeHeight(await (await cityFetch(base + '/height.bin?v=' + version)).arrayBuffer(), m.gw, m.gh), height = new Float32Array(h.length), tex16 = new Uint16Array(m.gw * m.gh);
    for (let r = 0; r < m.gh; r++) for (let c = 0; c < m.gw; c++) height[r * m.gw + c] = h[r * m.gw + c] / 16;
    let warp: Warp | null = null;
    if (/niagara/.test(base)) { // the falls: the bake levels the river through them, so rebuild the step from the mapped crests and rims
      const o = height.slice(), at = (x: number, z: number) => { const c = Math.min(m.gw - 1, Math.max(0, Math.round((x - m.gx0) / m.cell))), r = Math.min(m.gh - 1, Math.max(0, Math.round((-z - m.gn0) / m.cell))); return o[r * m.gw + c]; };
      warp = makeWarp(at);
      for (let r = 0; r < m.gh; r++) { const z = -(m.gn0 + r * m.cell); for (let c = 0; c < m.gw; c++) { const x = m.gx0 + c * m.cell, k = r * m.gw + c, y = o[k]; height[k] = Math.max(warp.ground(x, z, y), warp.water(x, z, y)); } }
      (warp as any).orig = at;
    }
    for (let r = 0; r < m.gh; r++) for (let c = 0; c < m.gw; c++) tex16[(m.gh - 1 - r) * m.gw + c] = THREE.DataUtils.toHalfFloat(height[r * m.gw + c]);
    const tex = new THREE.DataTexture(tex16, m.gw, m.gh, THREE.RedFormat, THREE.HalfFloatType); tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
    const z0 = -(m.gn0 + (m.gh - 1) * m.cell), box: [number, number, number, number] = [m.gx0 - m.cell / 2, z0 - m.cell / 2, m.gw * m.cell, m.gh * m.cell];
    let shoreF = null; try {
      const b = await (await cityFetch(base + '/shore.bin?v=' + version)).arrayBuffer(), [x, z, w, hh, nw, nh] = new Float32Array(b, 0, 6);
      const st = new THREE.DataTexture(new Uint8Array(b, 24), nw, nh, THREE.RedFormat); st.minFilter = st.magFilter = THREE.LinearFilter; st.wrapS = st.wrapT = THREE.ClampToEdgeWrapping; st.needsUpdate = true;
      shoreF = { data: new Uint8Array(b, 24), box: [x, z, w, hh, nw, nh], tex: st };
    } catch { /* sea still renders, without depth tint */ }
    const i = this.srcs.push({ base, meta, version, height, tex, box, shore: shoreF }) - 1;
    if (warp) { this.fallsSrc = i; this.warp = warp; }
    for (const [k, v] of Object.entries(meta.tiles)) { const set = (this.have[k] ??= new Set()); for (const [x, y] of v) { set.add(`${x}_${y}`); this.tileSrc.set(`${k}${x}_${y}`, i); } }
  }
  /** Which area's grid holds this point (the main one when none does). */
  private srcAt(x: number, z: number) { for (let i = 0; i < this.srcs.length; i++) { const m = this.srcs[i].meta, n = -z; if (x >= m.gx0 && x <= m.gx0 + (m.gw - 1) * m.cell && n >= m.gn0 && n <= m.gn0 + (m.gh - 1) * m.cell) return i; } return 0; }
  /** Point the shaders at the area the camera is over: its height texture, its edge, its shore. */
  private use(i: number) {
    if (i === this.active) return; this.active = i; const s = this.srcs[i];
    this.heightData = s.height; U.uHeight.value = s.tex; U.uHeightBox.value.set(...s.box);
    if (s.shore) { this.shoreData = s.shore.data; this.shoreBox = s.shore.box; shore.uShore.value = s.shore.tex; shore.uShoreBox.value.set(s.shore.box[0], s.shore.box[1], s.shore.box[2], s.shore.box[3]); } else this.shoreData = null;
  }
  async init(onProgress: (s: string) => void) {
    onProgress('terrain');
    await this.loadSrc(AREAS[0].base); this.meta = this.srcs[0].meta; this.version = this.srcs[0].version;
    await Promise.all(AREAS.slice(1).map((a) => this.loadSrc(a.base).catch(() => { /* that area is not installed on this server */ })));
    this.use(0);
    const sg = new THREE.PlaneGeometry(260000, 260000, 1, 1); sg.rotateX(-Math.PI / 2); { const a = sg.getAttribute('position'), q = new Float32Array(a.count * 4); for (let i = 0; i < a.count; i++) q.set([a.getX(i), a.getY(i), a.getZ(i), 0], i * 4); sg.setAttribute('pos4', new THREE.BufferAttribute(q, 4)); }
    this.sea = new THREE.Mesh(sg, this.mats.sea); this.sea.frustumCulled = false; this.sea.renderOrder = 9; /* after the land, so hidden water costs nothing */ this.group.add(this.sea);
  }
  height(x: number, z: number): number {
    const s = this.srcs[this.srcAt(x, z)], m = s.meta, fx = Math.min(Math.max((x - m.gx0) / m.cell, 0), m.gw - 1.001), fn = Math.min(Math.max((-z - m.gn0) / m.cell, 0), m.gh - 1.001), i = fx | 0, j = fn | 0, a = fx - i, b = fn - j, H = s.height, o = j * m.gw + i;
    return (H[o] * (1 - a) + H[o + 1] * a) * (1 - b) + (H[o + m.gw] * (1 - a) + H[o + m.gw + 1] * a) * b;
  }
  waterInView = true; private shoreData: Uint8Array | null = null; private shoreBox = [0, 0, 1, 1, 1, 1];
  get hasShore(): boolean { return !!this.shoreData; }
  /** true where the point is open lake (the shore field's distance to land is above zero); false on land or before the field loads */
  isLake(x: number, z: number): boolean { const d = this.shoreData; if (!d) return false; const [x0, z0, w, h, nw, nh] = this.shoreBox, c = Math.floor(((x - x0) / w) * nw), r = Math.floor(((z - z0) / h) * nh); if (c < 0 || r < 0 || c >= nw || r >= nh) return false; return d[r * nw + c] > 6; } private ray = new THREE.Raycaster();
  /** Is open sea on screen? Tested at a few points against the shore raster. */
  private seaInView(cam: THREE.PerspectiveCamera) {
    const d = this.shoreData; if (!d) return true; const [x0, z0, w, h, nw, nh] = this.shoreBox, v = new THREE.Vector2(), p = new THREE.Vector3();
    for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) { this.ray.setFromCamera(v.set((i + 0.5) / 3 - 1, (j + 0.5) / 2 - 1), cam); const r = this.ray.ray; if (r.direction.y > -0.02) continue; p.copy(r.origin).addScaledVector(r.direction, -r.origin.y / r.direction.y); const u = Math.floor(((p.x - x0) / w) * nw), q = Math.floor(((p.z - z0) / h) * nh); if (u < 0 || q < 0 || u >= nw || q >= nh || d[q * nw + u] > 0) return true; }
    return false;
  }
  /** Rebuild the falls in a Niagara tile's own vertices: ground and roads follow the carved gorge, water takes its two levels, trees move with the ground. */
  private warpTile(t: Tile, s: Sections) {
    const w = this.warp!, S = t.kind === 'f' || t.kind === 'l' ? 4000 : 1000; if (!w.any(t.cx - S / 2, t.cz - S / 2, t.cx + S / 2, t.cz + S / 2)) return;
    const orig = (w as any).orig as (x: number, z: number) => number;
    const each = (p: Int16Array | undefined, f: (x: number, z: number, y: number) => number) => { if (!p) return; for (let i = 0; i < p.length; i += 4) { const x = t.cx + p[i] / 16, z = t.cz + p[i + 2] / 16, y = p[i + 1] / 16, ny = f(x, z, y); if (ny !== y) p[i + 1] = Math.max(-32767, Math.min(32767, Math.round(ny * 16))); } };
    // the baked bridges' own structures, skirts and footprints would hang from the modelled decks to the water: cut them out
    const cull = (pk: string, ik: string, drop: (xs: number[], zs: number[], ys: number[]) => boolean) => {
      const p = s[pk] as Int16Array | undefined, ix = s[ik] as Uint16Array | Uint32Array | undefined; if (!p || !ix || !DECKS.length) return; const keep: number[] = []; let cut = 0;
      for (let i = 0; i < ix.length; i += 3) { const xs: number[] = [], zs: number[] = [], ys: number[] = []; for (let k = 0; k < 3; k++) { const o = ix[i + k] * 4; xs.push(t.cx + p[o] / 16); ys.push(p[o + 1] / 16); zs.push(t.cz + p[o + 2] / 16); } if (drop(xs, zs, ys)) { cut++; continue; } keep.push(ix[i], ix[i + 1], ix[i + 2]); }
      if (cut) s[ik] = ix instanceof Uint32Array ? new Uint32Array(keep) : new Uint16Array(keep);
    };
    const onDeck = (xs: number[], zs: number[], m: number) => xs.some((x, k) => deckAt(x, zs[k], m) !== null);
    if (t.kind === 'g' || t.kind === 'f') { cull('sp', 'si', (xs, zs) => onDeck(xs, zs, 8));
      // roads at a deck: one running along it is the bridge's own road and rides up onto the deck; one crossing under it
      // (River Road, the plaza lanes) stays on the ground and is hidden where the deck covers it, instead of being pulled into a ramp
      cull('op', 'oi', (xs, zs) => { let hit = null; for (let k = 0; k < 3 && !hit; k++) hit = deckHit(xs[k], zs[k], 1); if (!hit) return false; let bx = 0, bz = 0, bl = 0; for (let k = 0; k < 3; k++) { const ex = xs[(k + 1) % 3] - xs[k], ez = zs[(k + 1) % 3] - zs[k], el = Math.hypot(ex, ez); if (el > bl) { bl = el; bx = ex / el; bz = ez / el; } } return Math.abs(bx * hit.ux + bz * hit.uz) < 0.8; }); }
    if (t.kind === 'b' || t.kind === 'm' || t.kind === 'l') cull('p', 'i', (xs, zs) => onDeck(xs, zs, 8));
    if (t.kind === 'g' || t.kind === 'f') { each(s.bp, w.ground); each(s.op, (x, z, y) => { const gy = y + w.ground(x, z, orig(x, z)) - orig(x, z), d = deckAt(x, z, 1); return d !== null && d > gy + 0.3 ? d + 0.12 : gy; });
      cull('op', 'oi', (xs, zs, ys) => onDeck(xs, zs, 14) && Math.max(...ys) - Math.min(...ys) > 2.5); // any ramp left at a deck's edge each(s.sp, (x, z, y) => { const d = deckAt(x, z); return d !== null ? d - 1.2 : y; }); each(s.wp, w.water);
      // the water's own triangles that now span the drop would show as a sloping sheet behind the curtain: drop them
      if (s.wp && s.wi) { const p = s.wp as Int16Array, ix = s.wi as Uint16Array | Uint32Array, keep: number[] = []; let cut = 0; for (let i = 0; i < ix.length; i += 3) { const a = p[ix[i] * 4 + 1], b = p[ix[i + 1] * 4 + 1], c = p[ix[i + 2] * 4 + 1]; if (Math.max(a, b, c) - Math.min(a, b, c) > 6 * 16 && Math.min(a, b, c) < 40 * 16 && Math.max(a, b, c) > 74 * 16) { cut++; continue; } keep.push(ix[i], ix[i + 1], ix[i + 2]); } if (cut) s.wi = ix instanceof Uint32Array ? new Uint32Array(keep) : new Uint16Array(keep); } }
    else if (t.kind === 't') each(s.t, (x, z, y) => { const o = orig(x, z); return y + w.ground(x, z, o) - o; });
  }
  /** Scene objects for a loaded tile, hidden until chosen. */
  private build(t: Tile, d: Decoded) {
    const { head, s } = d; t.bytes = d.bytes;
    if (this.warp && this.tileSrc.get(t.key) === this.fallsSrc) this.warpTile(t, s);
    const add = (o: THREE.Mesh, order: number, cast = false) => {
      o.position.set(t.cx, 0, t.cz); o.scale.setScalar(SC); o.renderOrder = order; o.matrixAutoUpdate = false; o.updateMatrix(); o.visible = false; if (cast) { o.userData.cast = true; o.userData.depth = depthMaterial; }
      this.group.add(o); t.objs.push(o); o.updateMatrixWorld(true);
    };
    const masked = (o: THREE.Mesh, which: 'gmask' | 'bmask') => { o.onBeforeRender = (_r, _s, _c, _g, mat: any) => { if (!mat.uniforms?.uMaskLo) return; mat.uniforms.uMaskLo.value = (t as any)[which] ?? 0; mat.uniformsNeedUpdate = true; }; };
    const R = t.kind === 'f' || t.kind === 'l' ? 2900 : 740;
    if (t.kind === 'g') {
      if (s.bp) add(new THREE.Mesh(geom(s.bp, s.ba, s.bi, R), this.mats.base), 0);
      if (s.wp) { add(new THREE.Mesh(geom(s.wp, s.wa, s.wi, R), this.mats.water), 4); (t as any).wet = Math.abs(this.height(t.cx, t.cz) - 2) < 6; }
      if (s.op) { try { this.roads.set(t.key, { cx: t.cx, cz: t.cz, runs: roadRuns(s.op, s.oa, t.cx, t.cz) }); } catch { /* traffic is optional */ } add(new THREE.Mesh(geom(s.op, s.oa, s.oi, R), this.mats.overlay), 1); }
      if (s.sp) add(new THREE.Mesh(geom(s.sp, s.sa, s.si, R + 500), this.mats.structure), 6, true);
    } else if (t.kind === 'f') {
      if (s.bp) { const o = new THREE.Mesh(geom(s.bp, s.ba, s.bi, R), this.mats.far); masked(o, 'gmask'); add(o, 0); }
      if (s.wp) { const o = new THREE.Mesh(geom(s.wp, s.wa, s.wi, R), this.mats.waterFar); masked(o, 'gmask'); add(o, 4); }
      if (s.op) { const o = new THREE.Mesh(geom(s.op, s.oa, s.oi, R), this.mats.farov); masked(o, 'gmask'); add(o, 1); }
    } else if (t.kind === 'b' || t.kind === 'm') {
      const o = new THREE.Mesh(geom(s.p, s.a, s.i, R + 200), this.mats.bld); add(o, 7, true); if (t.kind === 'b') { t.info = s.info.slice(); t.names = head.names; }
    } else if (t.kind === 'l') { const o = new THREE.Mesh(geom(s.p, s.a, s.i, R), this.mats.bldFar); masked(o, 'bmask'); add(o, 7, true); }
    else if (t.kind === 't') {
      if (s.t) {
        const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', this.treeGeo[0].getAttribute('position')); g.setAttribute('inst', once(new THREE.InstancedBufferAttribute(s.t, 4, true))); g.instanceCount = s.t.length / 4; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20, 0), R);
        const o = new THREE.Mesh(g, treeMaterial); o.position.set(t.cx, 0, t.cz); o.renderOrder = 8; o.visible = false; o.matrixAutoUpdate = false; o.updateMatrix(); o.userData.cast = true; o.userData.depth = treeDepth; o.userData.n = s.t.length / 4; this.group.add(o); t.objs.push(o); o.updateMatrixWorld(true);
      }
      if (s.l) {
        const g = new THREE.BufferGeometry(); g.setAttribute('position', once(new THREE.BufferAttribute(s.l, 4, true))); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20 / SC, 0), R / SC);
        const o = new THREE.Points(g, lampMaterial); o.position.set(t.cx, 0, t.cz); o.scale.setScalar(SC); o.renderOrder = 30; o.visible = false; o.matrixAutoUpdate = false; o.updateMatrix(); o.userData.lamp = true; this.group.add(o); t.objs.push(o); o.updateMatrixWorld(true);
      }
    }
  }
  private get(kind: string, tx: number, ty: number): Tile | null {
    const k = `${tx}_${ty}`; if (!this.have[kind]?.has(k)) return null;
    const key = kind + k; let t = this.tiles.get(key);
    if (!t) { const S = kind === 'f' || kind === 'l' ? 4000 : 1000; t = { key, kind, tx, ty, cx: tx * S + S / 2, cz: -(ty * S + S / 2), state: 0, objs: [], used: 0, bytes: 0, wantT: 0, fails: 0 }; this.tiles.set(key, t); }
    return t;
  }
  private want(t: Tile | null, pri: number) { if (!t) return; t.used = this.frame; t.wantT = pri; if (t.state === 0) { t.state = 1; this.queue.push(t); } }
  private pump() {
    if (this.queue.length > 1) this.queue.sort((a, b) => a.wantT - b.wantT);
    while (this.inflight < 10 && this.queue.length) {
      const t = this.queue.shift()!;
      if (this.frame - t.used > 90) { t.state = 0; continue; }
      this.inflight++;
      this.decode(((s) => `${s.base}/${t.kind}/${t.tx}_${t.ty}.bin?v=${s.version}`)(this.srcs[this.tileSrc.get(t.key) ?? 0]))
        .then((d) => this.ready.push(() => { this.build(t, d); t.state = 2; this.built++; }))
        .catch(() => { t.fails++; setTimeout(() => { t.state = 0; }, Math.min(30000, 1000 * 2 ** t.fails)); })
        .finally(() => { this.inflight--; });
    }
  }
  private show(t: Tile | null, on: boolean) { if (t && t.state === 2) for (const o of t.objs) o.visible = on; }

  /** Choose levels for this frame. `dist` is camera distance to each tile in metres. */
  update(cam: THREE.PerspectiveCamera, frustum: THREE.Frustum, focus: THREE.Vector3, budgetMs = 5) {
    this.frame++;
    const end = performance.now() + budgetMs; while (this.ready.length && performance.now() < end) this.ready.shift()!();
    const pxScale = Math.tan((cam.fov * Math.PI) / 360) * 2, q = this.quality, sph = new THREE.Sphere();
    const NEAR_G = (3300 * q) / pxScale, FULL = (2100 * q) / pxScale, MID = (6400 * q) / pxScale, TREE = (2700 * q) / pxScale, TREE1 = (1000 * q) / pxScale; let water = false;
    for (const t of this.tiles.values()) if (t.state === 2) for (const o of t.objs) o.visible = false;
    const gmask = new Map<string, number>(), bmask = new Map<string, number>(); this.casters.length = 0; this.lights.length = 0;
    const cp = cam.position; let miss = 0;
    this.use(this.srcAt(focus.x, focus.z)); const am = this.srcs[this.active].meta;
    const X0 = Math.floor(am.gx0 / 1000), X1 = X0 + Math.ceil((am.gw - 1) / 32) + 1, Y0 = Math.floor(am.gn0 / 1000), Y1 = Y0 + Math.ceil((am.gh - 1) / 32) + 1;
    // near tiles in a window around the focus
    const reach = Math.ceil(Math.min(MID, cp.distanceTo(focus) * 2.2) / 1000) + 1, fx = Math.floor(focus.x / 1000), fy = Math.floor(-focus.z / 1000), rr = Math.min(reach, 20);
    for (let ty = Math.max(Y0, fy - rr); ty <= Math.min(Y1 - 1, fy + rr); ty++) for (let tx = Math.max(X0, fx - rr); tx <= Math.min(X1 - 1, fx + rr); tx++) {
      const cx = tx * 1000 + 500, cz = -(ty * 1000 + 500), d = Math.max(1, Math.hypot(cp.x - cx, cp.y, cp.z - cz) - 500);
      if (d > MID) continue;
      sph.center.set(cx, 60, cz); sph.radius = 800; const vis = frustum.intersectsSphere(sph); sph.radius = 1500; const nearVis = vis || frustum.intersectsSphere(sph);
      if (!nearVis) continue;
      const pk = `${Math.floor(tx / 4)}_${Math.floor(ty / 4)}`, bit = 2 ** ((((ty % 4) + 4) % 4) * 4 + (((tx % 4) + 4) % 4)), pri = d + (vis ? 0 : 1e5);
      if (d < NEAR_G) { const g = this.get('g', tx, ty); if (g) { this.want(g, pri); if (g.state === 2) { if (vis) { this.show(g, true); if ((g as any).wet) water = true; } gmask.set(pk, (gmask.get(pk) ?? 0) + bit); } else if (vis) miss++; } }
      const full = d < FULL, b = full ? this.get('b', tx, ty) : null, m = this.get('m', tx, ty); this.want(b, pri + 50); let shown: Tile | null = null;
      if (b && b.state === 2) shown = b; else { this.want(m, pri + 20); if (m && m.state === 2) shown = m; else if (full === false) { const b2 = this.tiles.get(`b${tx}_${ty}`); if (b2?.state === 2) shown = b2; } if (vis && (full ? b : m && !shown)) miss++; }
      if (shown) { shown.used = this.frame; bmask.set(pk, (bmask.get(pk) ?? 0) + bit); for (const o of shown.objs) { o.visible = vis; this.casters.push(o); } }
      const gt = this.tiles.get(`g${tx}_${ty}`); if (gt?.state === 2 && d < NEAR_G) for (const o of gt.objs) if (o.userData.cast) this.casters.push(o);
      if (d < TREE && this.showTrees) { const t = this.get('t', tx, ty); this.want(t, pri + 400); if (t?.state === 2) for (const o of t.objs) { if (o.userData.lamp) { o.visible = vis && U.uLamps.value > 0.02; if (U.uLamps.value > 0.02) this.lights.push(o); } else { o.visible = vis; const g = (o as THREE.Mesh).geometry as THREE.InstancedBufferGeometry, src = this.treeGeo[d < TREE1 ? 0 : 1].getAttribute('position'); if (g.getAttribute('position') !== src) g.setAttribute('position', src); const k = Math.min(1, Math.max(0.22, 1.25 - d / TREE)); g.instanceCount = Math.round(o.userData.n * k * (0.4 + 0.6 * Math.min(1, q))); if (d < TREE * 0.6) this.casters.push(o); } } }
    }
    for (const kind of ['f', 'l'] as const) for (const k of this.have[kind] ?? []) {
      const [tx, ty] = k.split('_').map(Number), cx = tx * 4000 + 2000, cz = -(ty * 4000 + 2000); sph.center.set(cx, 60, cz); sph.radius = 3000;
      const full = (kind === 'f' ? gmask : bmask).get(k) ?? 0; if (!frustum.intersectsSphere(sph)) continue;
      const d = Math.hypot(cp.x - cx, cp.y, cp.z - cz), t = this.get(kind, tx, ty)!; this.want(t, d * 0.5 + (kind === 'l' ? 3000 : 0)); (t as any).gmask = (t as any).bmask = full;
      if (t.state === 2 && full < 65535) { for (const o of t.objs) { o.visible = true; if (kind === 'l' && d < MID * 1.6) this.casters.push(o); } } else if (t.state !== 2) miss++;
    }
    // Distant terrain and skyline are small. Once the first view is in, fetch all of it so no flight ever outruns the ground.
    if (this.loadedOnce && q >= 0.7 && this.queue.length === 0 && this.inflight < 3) for (const kind of ['f', 'l'] as const) { let n = 0; for (const k of this.have[kind]) { const [tx, ty] = k.split('_').map(Number), t = this.get(kind, tx, ty)!; if (t.state === 0 && n++ < 2) this.want(t, 9e5); else if (t.state !== 0) t.used = this.frame; } }
    this.waterInView = water || this.seaInView(cam);
    this.pending = miss + this.ready.length; if (!this.loadedOnce && miss === 0 && this.frame > 5) this.loadedOnce = true;
    this.pump(); if (this.frame % 120 === 0) this.evict();
    this.sea.position.set(0, U.uTide.value, 0);
    treeUniforms.uKeep.value = 1;
  }
  private evict() {
    const list = [...this.tiles.values()].filter((t) => t.state === 2 && t.kind !== 'f' && t.kind !== 'l').sort((a, b) => a.used - b.used); let bytes = list.reduce((s, t) => s + t.bytes, 0); const cap = this.budget * Math.min(1, this.quality);
    for (const t of list) { if (bytes < cap || this.frame - t.used < 240) break; bytes -= t.bytes; for (const o of t.objs) { this.group.remove(o); (o as THREE.Mesh).geometry.dispose(); } t.objs = []; t.state = 0; t.info = undefined; this.roads.delete(t.key); }
  }
  /** March a ray through building boxes of loaded tiles. Returns the first building hit; its id is the tile and the record's place in it. */
  pick(ray: THREE.Ray): { id: string; name: string; x: number; z: number; base: number; top: number; box: [number, number, number, number]; point: THREE.Vector3 } | null {
    let best: any = null, bt = Infinity; const o = ray.origin, d = ray.direction;
    for (const t of this.tiles.values()) {
      if (!t.info || t.state !== 2 || this.frame - t.used > 5) continue;
      const hit = new THREE.Sphere(new THREE.Vector3(t.cx, 60, t.cz), 820); if (!ray.intersectsSphere(hit)) continue;
      const I = t.info; for (let k = 0; k < I.length; k += 7) {
        const x0 = t.cx + I[k] / 4, z1 = t.cz - I[k + 1] / 4, x1 = t.cx + I[k + 2] / 4, z0 = t.cz - I[k + 3] / 4, y0 = I[k + 4] / 4, y1 = I[k + 5] / 4; let lo = 0, hi = bt;
        let a = (x0 - o.x) / d.x, b = (x1 - o.x) / d.x; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); a = (z0 - o.z) / d.z; b = (z1 - o.z) / d.z; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); a = (y0 - o.y) / d.y; b = (y1 - o.y) / d.y; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
        if (lo <= hi && lo < bt) { bt = lo; best = { id: `${t.key}:${k / 7}`, name: t.names?.[I[k + 6]] ?? '', x: (x0 + x1) / 2, z: (z0 + z1) / 2, base: y0, top: y1, box: [x0, z0, x1, z1], point: o.clone().addScaledVector(d, lo) }; }
      }
    }
    return best;
  }
  /** Where a ray meets the ground (or water). */
  ground(ray: THREE.Ray, out = new THREE.Vector3()): THREE.Vector3 | null {
    if (ray.direction.y > -0.01) return null; let y = 10;
    for (let i = 0; i < 5; i++) { const t = (y - ray.origin.y) / ray.direction.y; out.copy(ray.origin).addScaledVector(ray.direction, t); y = Math.max(0, this.height(out.x, out.z)); }
    return out;
  }
  stats() { let n = 0, b = 0; for (const t of this.tiles.values()) if (t.state === 2) { n++; b += t.bytes; } return { tiles: n, mb: Math.round(b / 1e6), queue: this.queue.length, pending: this.pending }; }
}
