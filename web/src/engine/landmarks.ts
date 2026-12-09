import * as THREE from 'three';
import type { Engine } from './engine.ts';
import { Kit, kitMaterial, lampMaterial } from './niagara-kit.ts';
import { TALL } from './niagara-tall.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { DECKS } from './falls-terrain.ts';
import { DECK_RUNS, straightRun } from './roads.ts';

/** Niagara Falls' own skyline and crossings, built from published dimensions and OpenStreetMap geometry:
 *  - the Fallsview and Clifton Hill towers at their mapped heights (Hilton, Embassy Suites, Fallsview Casino, Sheraton, Marriott,
 *    Tower Hotel, Casino Tower, Rainbow Tower and the rest over 20 m), glazed with floors and bays and lit at night;
 *  - the Skylon Tower: 160 m to the tip, roof at 149 m, the three-tier head and the outside "Yellow Bug" elevators (Wikipedia);
 *  - the Rainbow Bridge: hingeless steel arch, 290 m (950 ft) span, two box ribs 17 m (56 ft) apart and 3.7 m (12 ft) deep,
 *    abutments 15 m (50 ft) above the river, deck 62 m (202 ft) over the water, 440 m (1,450 ft) overall (Wikipedia, Niagara Falls
 *    Bridge Commission history);
 *  - the Whirlpool Rapids Bridge (double-deck braced arch, rail above road) and the disused Michigan Central arch beside it;
 *  - the Whirlpool Aero Car: 540 m of cable between two Canadian points, about 60 m over the Whirlpool, shuttling end to end. */
const LL = (la: number, lo: number) => new THREE.Vector2(toX(lo), toZ(la));
const col = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const STEEL = col(0.6, 0.64, 0.62), RUST = col(0.46, 0.34, 0.27), CONC = col(0.7, 0.69, 0.65), ASPH = col(0.2, 0.2, 0.21), WHITE = col(0.9, 0.9, 0.88);

export class Landmarks {
  group = new THREE.Group(); private bugs: THREE.Object3D[] = []; private bugTop = 0; private bugBase = 0; private car = new THREE.Group(); private cable: { a: THREE.Vector3; b: THREE.Vector3; sag: number } | null = null;
  constructor(private en: Engine) {
    this.group.visible = false; en.scene.add(this.group);
    const h = (p: THREE.Vector2) => en.city.height(p.x, p.y);
    this.buildings(h); this.skylon(h);
    this.arch(h, { a: LL(43.09169, -79.06957), b: LL(43.08897, -79.06598), // midway between the two mapped carriageways
      span: 290, ribGap: 17, ribDepth: 3.7, width: 21, style: 'open', colour: STEEL, lamps: true });
    this.arch(h, { a: LL(43.109, -79.05976), b: LL(43.10941, -79.05686), span: 168, ribGap: 9, ribDepth: 3, width: 10, style: 'braced', colour: col(0.5, 0.52, 0.5), lamps: false });
    this.arch(h, { a: LL(43.10818, -79.05997), b: LL(43.10903, -79.05646), span: 195, ribGap: 9, ribDepth: 3.4, width: 9, style: 'braced', colour: RUST, lamps: false });
    this.aeroCar(h); this.skyWheel(h);
    en.onFrame.push((dt) => this.frame(dt));
  }

  private buildings(h: (p: THREE.Vector2) => number) {
    const k = new Kit(), pal = [col(0.8, 0.75, 0.66), col(0.86, 0.86, 0.84), col(0.64, 0.66, 0.68), col(0.66, 0.56, 0.46), col(0.55, 0.62, 0.68)];
    TALL.forEach(([ht, mn, ll, name], bi) => {
      let pts = ll.map(([la, lo]) => LL(la, lo)); if (pts.length < 3) return;
      if (THREE.ShapeUtils.isClockWise(pts)) pts = pts.reverse();
      const g = Math.min(...pts.map(h)), y0 = g + mn, y1 = g + ht, c = pal[(bi * 7 + name.length) % pal.length], glazed = ht - mn > 12 ? 1 : 0.5;
      let u = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length], l = a.distanceTo(b);
        k.quad(V(a.x, y0, a.y), V(a.x, y1, a.y), V(b.x, y1, b.y), V(b.x, y0, b.y), c, [[u, mn, glazed], [u, ht, glazed], [u + l, ht, glazed], [u + l, mn, glazed]]); u += l;
      }
      const tri = THREE.ShapeUtils.triangulateShape(pts, []), roof = c.clone().multiplyScalar(0.72);
      for (const [i, j, l] of tri) { const n = k.P.length / 3; for (const p of [pts[i], pts[l], pts[j]]) { k.P.push(p.x, y1, p.y); k.N.push(0, 1, 0); k.C.push(roof.r, roof.g, roof.b); k.F.push(0, 0, 0); } k.I.push(n, n + 1, n + 2); }
    });
    const m = new THREE.Mesh(k.geometry(), kitMaterial(new THREE.Vector3(0.16, 0.27, 0.32), 3.3, 2.4)); m.renderOrder = 7; this.group.add(m);
  }

  private skylon(h: (p: THREE.Vector2) => number) {
    const p = LL(43.08528, -79.07972), g = h(p), k = new Kit(), c = V(p.x, g, p.y);
    const prof: [number, number, number?][] = [[5.4, 0], [5.4, 3], [4.9, 40], [4.4, 100], [4.4, 112], [8, 114.5], [12.8, 117], [14.6, 119.5], [14.6, 125.5, 1], [13.6, 127], [13.6, 128.2], [15.2, 129.5], [15.2, 135.5, 1], [14, 137], [12.6, 138], [12.6, 142.5, 1], [11, 144], [8, 146], [5, 148], [2, 149], [0.01, 149.2]];
    k.lathe(c, prof, (i) => (i < 5 ? CONC : i === 9 || i === 10 ? col(0.55, 0.55, 0.55) : WHITE), 48);
    k.beam(V(c.x, g + 149, c.z), V(c.x, g + 160, c.z), 0.9, 0.9, col(0.85, 0.3, 0.25));
    // the elevator rails up the north-west face (the "back" of the tower, away from the falls)
    const dir = new THREE.Vector2(-0.6, -0.8).normalize();
    for (const s of [-1, 0, 1]) { const a = Math.atan2(dir.y, dir.x) + s * 0.42, ox = Math.cos(a) * 5.6, oz = Math.sin(a) * 5.6; k.beam(V(c.x + ox, g + 1, c.z + oz), V(c.x + ox, g + 114, c.z + oz), 0.5, 0.5, col(0.45, 0.45, 0.45)); }
    const m = new THREE.Mesh(k.geometry(), kitMaterial(new THREE.Vector3(0.2, 0.3, 0.34), 3, 2.2)); this.group.add(m);
    this.bugBase = g + 2; this.bugTop = g + 112;
    for (const s of [-1, 0, 1]) {
      const b = new Kit(), a = Math.atan2(dir.y, dir.x) + s * 0.42; b.box(V(0, 2, 0), 2.6, 4, 2.4, col(0.98, 0.8, 0.1)); b.box(V(0, 3.1, 0), 2.7, 1.2, 2.5, col(0.15, 0.17, 0.2));
      const o = new THREE.Mesh(b.geometry(), kitMaterial()); o.position.set(c.x + Math.cos(a) * 7.2, g, c.z + Math.sin(a) * 7.2); o.rotation.y = -a; o.userData.ph = (s + 1) / 3; this.group.add(o); this.bugs.push(o);
    }
  }

  /** A deck arch across the gorge. 'open': ribs carrying spandrel columns to the deck (Rainbow). 'braced': a trussed arch whose
   *  web runs up to a two-level deck (Whirlpool Rapids, Michigan Central). */
  private arch(h: (p: THREE.Vector2) => number, o: { a: THREE.Vector2; b: THREE.Vector2; span: number; ribGap: number; ribDepth: number; width: number; style: 'open' | 'braced'; colour: THREE.Color; lamps: boolean }) {
    const k = new Kit(), lamps = new Kit(), L = o.a.distanceTo(o.b), ax = new THREE.Vector2().subVectors(o.b, o.a).normalize(), sd = new THREE.Vector2(-ax.y, ax.x), M = new THREE.Vector2().addVectors(o.a, o.b).multiplyScalar(0.5);
    const at = (t: number, s: number, y: number) => V(M.x + ax.x * t + sd.x * s, y, M.y + ax.y * t + sd.y * s);
    const deck = Math.max(h(o.a), h(o.b)) + 0.4; DECKS.push({ ax: o.a.x, az: o.a.y, bx: o.b.x, bz: o.b.y, w: o.width, y: deck }); if (o.lamps) DECK_RUNS.push(straightRun(o.a.x, o.a.y, o.b.x, o.b.y, deck, o.width - 1.2, 4)); /* traffic across the deck */ let water = 1e9; for (let t = -o.span / 3; t <= o.span / 3; t += 10) water = Math.min(water, h(new THREE.Vector2(M.x + ax.x * t, M.y + ax.y * t)));
    const half = o.span / 2, spring = Math.min(water + 15, deck - 25), crown = deck - (o.style === 'open' ? 4.6 : 10), archY = (t: number) => spring + (crown - spring) * (1 - (t / half) ** 2);
    const ribs = [-o.ribGap / 2, o.ribGap / 2], seg = 36;
    // arch ribs and their lateral bracing
    for (const s of ribs) for (let i = 0; i < seg; i++) { const t0 = -half + (i / seg) * o.span, t1 = -half + ((i + 1) / seg) * o.span; k.beam(at(t0, s, archY(t0)), at(t1, s, archY(t1)), 1.8, o.ribDepth, o.colour); }
    for (let i = 0; i <= seg; i += 2) { const t = -half + (i / seg) * o.span, y = archY(t); k.beam(at(t, ribs[0], y), at(t, ribs[1], y), 0.6, 0.9, o.colour); if (i + 2 <= seg) { const t2 = -half + ((i + 2) / seg) * o.span, y2 = archY(t2); k.beam(at(t, ribs[0], y), at(t2, ribs[1], y2), 0.35, 0.5, o.colour); k.beam(at(t, ribs[1], y), at(t2, ribs[0], y2), 0.35, 0.5, o.colour); } }
    // spandrels: columns from rib to deck, or a braced web for the trussed arches
    const panels = o.style === 'open' ? 20 : 14, pw = o.span / panels, under = deck - 1.6;
    for (let i = 1; i < panels; i++) {
      const t = -half + i * pw, y = archY(t) + o.ribDepth / 2;
      for (const s of ribs) { if (under - y > 1) k.beam(at(t, s, y), at(t, s, under), 0.9, 0.9, o.colour); if (o.style === 'braced' && i + 1 < panels) { const t2 = t + pw; k.beam(at(t, s, y), at(t2, s, under), 0.4, 0.5, o.colour); k.beam(at(t, s, under), at(t2, s, archY(t2) + o.ribDepth / 2), 0.4, 0.5, o.colour); } }
      if (under - y > 10) { const m = (y + under) / 2; k.beam(at(t, ribs[0], m), at(t, ribs[1], m), 0.5, 0.7, o.colour); }
      k.beam(at(t, ribs[0] - 2, under + 0.2), at(t, ribs[1] + 2, under + 0.2), 0.6, 1, o.colour); // floor beam
    }
    if (o.style === 'braced') { const low = deck - 9; k.beam(at(-half, -o.width / 2 + 1, low), at(half, -o.width / 2 + 1, low), 0.8, 1.2, o.colour); k.beam(at(-half, o.width / 2 - 1, low), at(half, o.width / 2 - 1, low), 0.8, 1.2, o.colour); k.beam(at(-half, 0, low - 0.3), at(half, 0, low - 0.3), o.width - 1, 0.5, CONC); }
    // abutments
    for (const t of [-half, half]) k.box(at(t, 0, spring - 4), 8, 10, o.ribGap + 6, CONC, Math.atan2(-ax.y, ax.x));
    // end walls: where the deck stands above the bank it lands on, a concrete abutment closes the gap down to the ground
    for (const sgn of [-1, 1]) { const e = at(sgn * (L / 2 - 4), 0, 0), g = h(new THREE.Vector2(e.x, e.z)); if (deck - g > 0.8) k.box(at(sgn * (L / 2 - 4), 0, (deck - 0.5 + g - 2) / 2), 8, deck - 0.5 - (g - 2), o.width + 1, CONC, Math.atan2(-ax.y, ax.x)); }
    // approach piers outside the arch
    for (const sgn of [-1, 1]) for (let t = half + 15; t < L / 2 - 6; t += 15) { const p = at(sgn * t, 0, 0), g = h(new THREE.Vector2(p.x, p.z)); if (under - g < 2) continue; for (const s of ribs) k.beam(at(sgn * t, s, g - 1), at(sgn * t, s, under), 1.6, 1.6, CONC); }
    // deck: slab, edge girders, parapets, median, lane lines, lamps
    k.beam(at(-L / 2, 0, deck - 0.5), at(L / 2, 0, deck - 0.5), o.width, 1, ASPH);
    for (const s of [-o.width / 2, o.width / 2]) { k.beam(at(-L / 2, s, deck - 1.6), at(L / 2, s, deck - 1.6), 0.6, 2.2, o.colour); k.beam(at(-L / 2, s * 0.98, deck + 0.55), at(L / 2, s * 0.98, deck + 0.55), 0.35, 1.1, CONC); }
    if (o.style === 'open') {
      k.beam(at(-L / 2, 0, deck + 0.35), at(L / 2, 0, deck + 0.35), 0.6, 0.7, CONC);
      for (const s of [-4.3, 4.3, -7.4, 7.4]) for (let t = -L / 2 + 2; t < L / 2 - 4; t += 9) k.beam(at(t, s, deck + 0.02), at(t + 3, s, deck + 0.02), 0.15, 0.05, WHITE);
    }
    if (o.lamps) for (let t = -L / 2 + 10; t < L / 2; t += 29) for (const s of [-o.width / 2 + 0.6, o.width / 2 - 0.6]) { k.beam(at(t, s, deck), at(t, s, deck + 9), 0.25, 0.25, col(0.3, 0.32, 0.32)); lamps.box(at(t, s * 0.92, deck + 9), 1.2, 0.4, 0.6, WHITE); }
    this.group.add(new THREE.Mesh(k.geometry(), kitMaterial()));
    if (lamps.P.length) this.group.add(new THREE.Mesh(lamps.geometry(), lampMaterial()));
  }

  private aeroCar(h: (p: THREE.Vector2) => number) {
    const s = LL(43.118021, -79.068819), n = LL(43.122915, -79.068424), k = new Kit(), red = col(0.78, 0.16, 0.12), yel = col(0.96, 0.78, 0.15);
    const ys = h(s) + 12, yn = h(n) + 12, a = V(s.x, ys, s.y), b = V(n.x, yn, n.y), dir = new THREE.Vector3().subVectors(b, a).setY(0).normalize(), side = new THREE.Vector3(-dir.z, 0, dir.x);
    let water = 1e9; for (let t = 0.3; t <= 0.7; t += 0.05) water = Math.min(water, h(new THREE.Vector2(s.x + (n.x - s.x) * t, s.y + (n.y - s.y) * t)));
    const sag = Math.max(4, (ys + yn) / 2 - (water + 62)); this.cable = { a, b, sag };
    // the stations' steel towers
    for (const [p, g] of [[a, h(s)], [b, h(n)]] as const) for (const sg of [-1, 1]) k.beam(V(p.x + side.x * sg * 4, g, p.z + side.z * sg * 4), V(p.x + side.x * sg * 1.6, p.y + 1, p.z + side.z * sg * 1.6), 0.7, 0.7, col(0.25, 0.27, 0.28));
    // six track ropes on catenaries
    const at = (t: number, o: number, dy = 0) => V(a.x + (b.x - a.x) * t + side.x * o, a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t) + dy, a.z + (b.z - a.z) * t + side.z * o);
    for (const o of [-1.5, -0.9, -0.3, 0.3, 0.9, 1.5]) for (let i = 0; i < 40; i++) k.beam(at(i / 40, o), at((i + 1) / 40, o), 0.06, 0.06, col(0.15, 0.15, 0.15));
    this.group.add(new THREE.Mesh(k.geometry(), kitMaterial()));
    // the car: carriage on the ropes, hanger, open gondola with its red hull and yellow canopy
    const c = new Kit(); c.box(V(0, 0, 0), 6, 1, 3.6, col(0.25, 0.26, 0.27)); c.beam(V(0, -0.5, 0), V(0, -5, 0), 0.4, 0.4, col(0.25, 0.26, 0.27));
    c.box(V(0, -6.2, 0), 5.6, 0.6, 3, yel); c.box(V(0, -8.4, 0), 6.2, 2.2, 3.4, red); for (const x of [-2.8, 2.8]) for (const z of [-1.5, 1.5]) c.beam(V(x, -7.3, z), V(x, -6.2, z), 0.15, 0.15, WHITE);
    this.car.add(new THREE.Mesh(c.geometry(), kitMaterial())); this.car.rotation.y = -Math.atan2(dir.z, dir.x); this.group.add(this.car);
  }

  /** The Niagara SkyWheel on Clifton Hill: a 53 m (175 ft) observation wheel with 42 enclosed gondolas, ringed with LEDs at night. */
  private wheel = new THREE.Group(); private gondolas: THREE.Object3D[] = [];
  private skyWheel(h: (p: THREE.Vector2) => number) {
    const p = LL(43.09082, -79.07559), g = h(p), R = 25, hub = g + 28, k = new Kit(), led = new Kit(), yaw = 0.9;
    const base = new THREE.Group(); base.position.set(p.x, 0, p.y); base.rotation.y = yaw; this.group.add(base);
    for (const sz of [-3.5, 3.5]) for (const sx of [-1, 1]) k.beam(V(sx * 14, g, sz * 1.6), V(0, hub, sz), 1.1, 1.1, WHITE);
    base.add(new THREE.Mesh(k.geometry(), kitMaterial()));
    const w = new Kit(), seg = 84;
    for (const sz of [-2.6, 2.6]) for (let i = 0; i < seg; i++) { const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2; w.beam(V(Math.cos(a0) * R, Math.sin(a0) * R, sz), V(Math.cos(a1) * R, Math.sin(a1) * R, sz), 0.5, 0.7, WHITE, V(0, 0, 1)); led.beam(V(Math.cos(a0) * (R + 0.45), Math.sin(a0) * (R + 0.45), sz), V(Math.cos(a1) * (R + 0.45), Math.sin(a1) * (R + 0.45), sz), 0.18, 0.18, WHITE, V(0, 0, 1)); }
    for (let i = 0; i < 21; i++) { const a = (i / 21) * Math.PI * 2; for (const sz of [-2.6, 2.6]) w.beam(V(0, 0, sz * 0.4), V(Math.cos(a) * R, Math.sin(a) * R, sz), 0.12, 0.12, col(0.8, 0.8, 0.8), V(0, 0, 1)); }
    w.beam(V(0, 0, -3.6), V(0, 0, 3.6), 2, 2, col(0.4, 0.42, 0.44));
    this.wheel.add(new THREE.Mesh(w.geometry(), kitMaterial()), new THREE.Mesh(led.geometry(), lampMaterial()));
    this.wheel.position.set(0, hub, 0); base.add(this.wheel);
    const gk = new Kit(); gk.box(V(0, -2.2, 0), 2.8, 2.6, 2.4, col(0.85, 0.2, 0.2)); gk.box(V(0, -1.9, 0), 2.9, 1.2, 2.5, col(0.18, 0.24, 0.3)); const gg = gk.geometry(), gm = kitMaterial();
    for (let i = 0; i < 42; i++) { const o = new THREE.Mesh(gg, gm); o.userData.a = (i / 42) * Math.PI * 2; base.add(o); this.gondolas.push(o); }
    (this.wheel.userData as any).hub = hub; (this.wheel.userData as any).R = R;
  }
  private frame(_dt: number) {
    const f = this.en.rig.focus, near = Math.hypot(f.x - 24900, f.z - 61000) < 16000 && this.en.rig.pose.dist < 40000; this.group.visible = near; if (!near) return;
    const t = this.en.time, rot = (t / 600) * Math.PI * 2, hub = this.wheel.userData.hub, R = this.wheel.userData.R; // about ten minutes a turn
    this.wheel.rotation.z = rot; for (const o of this.gondolas) { const a = o.userData.a + rot; o.position.set(Math.cos(a) * (R + 1.5), hub + Math.sin(a) * (R + 1.5), 0); }
    for (const b of this.bugs) { const ph = (t / 130 + b.userData.ph) % 1, k = ph < 0.4 ? ph / 0.4 : ph < 0.5 ? 1 : ph < 0.9 ? 1 - (ph - 0.5) / 0.4 : 0, e = k * k * (3 - 2 * k); b.position.y = this.bugBase + (this.bugTop - this.bugBase) * e; } // 52 s a trip, then a wait
    if (this.cable) { const { a, b, sag } = this.cable, ph = (t % 600) / 600, k = ph < 0.05 ? 0 : ph < 0.45 ? (ph - 0.05) / 0.4 : ph < 0.55 ? 1 : ph < 0.95 ? 1 - (ph - 0.55) / 0.4 : 0, u = k * k * (3 - 2 * k); this.car.position.set(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u - sag * 4 * u * (1 - u) - 0.4, a.z + (b.z - a.z) * u); }
  }
}
