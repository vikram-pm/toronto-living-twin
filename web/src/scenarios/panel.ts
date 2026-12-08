import * as THREE from 'three';
import type { Engine } from '../engine/engine.ts';
import { U } from '../engine/env.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { h } from '../ui/dom.ts';
import { LOANS } from '../risk/portfolio.ts';
import { loadExposure, type Exposure } from './exposure.ts';
import { FLOOD_MEASURES, FloodModel, STORMS, type FloodImpact, type FloodMeasures, type FloodState } from './flood.ts';
import { CLASSES, DRY_STOP_50, SNOW_MEASURES, SNOWSTORMS, snowRun, snowSummary, type SnowHour, type SnowMeasures } from './snow.ts';
import { countZone, EM_MEASURES, EVAC_MEASURES, evacuate, HOSPITALS, OUTAGES, outageImpact, outageZone, restored, type EmMeasures, type EvacMeasures, type Zone, type ZoneCount } from './emergency.ts';
import { crashKJ, fallEquivalent, impactKmh, MU, obcRoofDesignKPa, stoppingDistance } from './physics.ts';
import { ScenarioFX } from './fx.ts';
import { HAZARD, hazardRating } from './flood.ts';
import { ASSUME, NO_DAMAGE, type TowerDamage, cordonAt, finalCordon, smokeFootprint, glassCordon, stepAt, TOWER, TOWER_FIRES, TOWER_MEASURES, towerRun, windAt, type TowerMeasures, type TowerRun } from './tower.ts';
import { TowerFX } from './towerfx.ts';
import { DEMO, DEMO_ASSUME, DEMO_EVENT, DEMO_MEASURES, demolition, type DemoMeasures } from './demolition.ts';
import { DemoFX } from './demofx.ts';

/** Disaster scenarios panel: pick an event, scrub its timeline from before to after, switch on a response plan and compare.
 *  Drives the map too: flood water on the terrain, the storm's weather, traffic that slows or stops, dark areas without power. */
type Kind = 'flood' | 'snow' | 'power' | 'tower' | 'demo';
const mmss = (s: number | null) => (s == null ? '—' : s < 60 ? Math.round(s) + ' s' : Math.floor(s / 60) + ' min' + (s % 60 >= 1 && s < 600 ? ' ' + Math.round(s % 60) + ' s' : ''));
const money = (v: number) => (v >= 1e9 ? '$' + (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? '$' + Math.round(v / 1e6) + 'M' : '$' + Math.round(v / 1e3) + 'K');
const num = (v: number) => (v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e4 ? Math.round(v / 1e3) + 'K' : Math.round(v).toLocaleString('en-CA'));
const hrs = (t: number) => (t < 0 ? `${-t} h before` : t === 0 ? 'Hour 0' : t < 48 ? `Hour ${t}` : `Day ${Math.floor(t / 24) + 1}, hour ${t % 24}`);
const PLAY = 'M8 5.5v13l11-6.5z', PAUSE = 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z';
const ico = (d: string) => { const n = 'http://www.w3.org/2000/svg', e = document.createElementNS(n, 'svg'); e.setAttribute('viewBox', '0 0 24 24'); e.setAttribute('aria-hidden', 'true'); const q = document.createElementNS(n, 'path'); q.setAttribute('d', d); e.append(q); return e; };
const defaults = <T extends { id: string; on: boolean }>(l: T[]) => Object.fromEntries(l.map((m) => [m.id, m.on])) as any;
const none = <T extends { id: string; on: boolean }>(l: T[], keep: string[] = []) => Object.fromEntries(l.map((m) => [m.id, keep.includes(m.id) ? m.on : false])) as any;

/** Side-by-side braking test at 50 km/h: one car on dry pavement, one on the current surface, a stopped car ahead placed
 *  just beyond the dry stopping distance. Kinematics: 1.5 s reaction at constant speed, then deceleration μ g. */
function brakeTest(mu: number, surf: string): HTMLElement {
  const v0 = 50, v = v0 / 3.6, gap = stoppingDistance(v0, MU.dry) + 2, hit = impactKmh(v0, mu, gap), W = 340, H = 92, sx = (W - 30) / (gap + 6);
  const cv = h('canvas', { width: String(W * 2), height: String(H * 2), style: `width:${W}px;height:${H}px`, 'aria-label': 'Braking test animation' }) as HTMLCanvasElement, g = cv.getContext('2d')!;
  const pos = (t: number, m: number) => { if (t < 1.5) return v * t; const tau = t - 1.5, a = m * 9.81, ts = v / a; const tt = Math.min(tau, ts); return v * 1.5 + v * tt - 0.5 * a * tt * tt; };
  const t0 = performance.now(), loop = () => { if (!cv.isConnected) return; const t = ((performance.now() - t0) / 1000) % 7.5; g.setTransform(2, 0, 0, 2, 0, 0); g.clearRect(0, 0, W, H);
    for (const [row, m, label] of [[0, MU.dry, 'Dry (μ 0.7)'], [1, mu, `${surf} (μ ${mu})`]] as const) {
      const y = 20 + row * 40; g.fillStyle = '#f2eee512'; g.fillRect(10, y - 9, W - 20, 22); g.fillStyle = '#f2eee580'; g.font = '10px system-ui'; g.fillText(label, 12, y - 12 + 0);
      const wall = 14 + gap * sx; g.fillStyle = '#8e9296'; g.fillRect(wall, y - 6, 4.6 * sx, 14);   // the stopped car ahead
      let x = pos(t, m); const crash = x > gap; if (crash) x = gap; g.fillStyle = crash ? '#e5533d' : row ? '#f2b134' : '#9fe0a8'; g.fillRect(14 + x * sx - 4.6 * sx, y - 6, 4.6 * sx, 14);
      if (crash && Math.floor(t * 4) % 2) { g.fillStyle = '#ffb59e'; g.fillText('impact', wall - 38, y + 22); }
    }
    requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  const txt = hit > 0 ? `On ${surf.toLowerCase()} the same driver hits the stopped car at ${Math.round(hit)} km/h: ${Math.round(crashKJ(hit))} kJ, like a car dropped from ${fallEquivalent(hit).toFixed(1)} m. Stopping distance ${Math.round(stoppingDistance(v0, mu))} m vs ${Math.round(stoppingDistance(v0, MU.dry))} m dry.` : `Stops in time: ${Math.round(stoppingDistance(v0, mu))} m to stop, the car ahead is ${Math.round(gap)} m away.`;
  return h('div', { class: 'sc-brake' }, h('b', {}, 'Collision test at 50 km/h'), cv, h('p', { class: hit > 0 ? 'hot' : '' }, txt));
}

export class Scenarios {
  kind: Kind = 'flood'; active = false; t = 0; playing = false; picking = false;
  storm = STORMS[0]; fm: FloodMeasures = defaults(FLOOD_MEASURES);
  snow = SNOWSTORMS[0]; sm: SnowMeasures = defaults(SNOW_MEASURES);
  outage = OUTAGES[0]; em: EmMeasures = defaults(EM_MEASURES); powerMode: 'outage' | 'evac' = 'outage';
  tfire = TOWER_FIRES[0]; tm: TowerMeasures = defaults(TOWER_MEASURES); tpeople = TOWER_FIRES[0].people; tdmg: TowerDamage = { ...NO_DAMAGE }; dm: DemoMeasures = defaults(DEMO_MEASURES); dfx: DemoFX; wind = { mps: 4, dir: 230 }; tfx: TowerFX; private trun: TowerRun | null = null; private trunKey = ''; private tEvacStarted = false; private tEvacR = 0;
  evacAt = { x: toX(-79.3806), z: toZ(43.6453) }; evacR = 400; vm: EvacMeasures = defaults(EVAC_MEASURES);
  private ex: Exposure | null = null; private flood: FloodModel | null = null; private fstate: FloodState | null = null; private building = false;
  private snowH: SnowHour[] = []; private zc: ZoneCount | null = null; private cmp: any = null; private cmpKey = ''; private drawer: HTMLElement | null = null;
  private group = new THREE.Group(); fx: ScenarioFX; tf = 0; private sA: FloodState | null = null; private sB: FloodState | null = null; private sKey = ''; private lastMesh = 0;
  private ring = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xe5533d })); private dirty = true; private last = 0;
  constructor(private en: Engine) {
    this.fx = new ScenarioFX(en); this.tfx = new TowerFX(en); this.dfx = new DemoFX(en); this.ring.frustumCulled = false; this.group.add(this.ring); en.scene.add(this.group);
    en.onFrame.push((dt) => this.frame(dt));
  }

  // ── hooks the rest of the app reads ──
  /** Weather to show instead of the live observation, while a storm scenario runs. */
  weather(): Record<string, unknown> | null {
    if (!this.active) return null;
    if (this.kind === 'flood') { const r = this.rainRate(); return r > 0.05 ? { wx: 'rain', precipMmH: r, rainMmH: r, cloud: 1, visibilityM: Math.max(1500, 12000 / (1 + r / 8)), windMps: this.storm.id === 'hazel' ? 20 : 9, tempC: 14 } : this.t > 0 ? { cloud: 0.8, wx: 'cloudy' } : null; }
    if (this.kind === 'snow') { const x = this.snowH[Math.max(0, Math.min(this.snowH.length - 1, this.t))]; if (!x || this.t < 0) return null; return { wx: x.rate > 0 ? 'snow' : 'cloudy', snowMmH: x.rate * 4, precipMmH: x.rate, cloud: x.rate > 0 ? 0.95 : 0.6, snowDepthM: x.pack / 100, tempC: this.snow.tempC, visibilityM: x.rate > 0 ? Math.max(400, 9000 / (1 + x.rate * 2)) : 16000, windMps: x.rate > 1.4 ? 11 : 5 }; }
    return null;
  }
  /** Lake level for the renderer, metres above the long-term mean. */
  lake(): number | null { if (!this.active || this.kind !== 'flood') return null; return this.storm.lake + (this.t > 0 ? this.storm.wave * Math.exp(-(((this.t - this.storm.hours * 0.6) / this.storm.hours) ** 2) * 2) : 0); }
  /** Street traffic factor at a point: 1 normal, smaller slower, −1 closed. */
  road(x: number, z: number, mat: number): number {
    if (!this.active) return 1;
    if (this.kind === 'flood' && this.fstate && this.flood) { const d = this.flood.at(this.fstate, x, z); return d >= 0.3 ? -1 : d > 0.1 ? 0.4 : 1; }
    if (this.kind === 'snow') { const s = this.snowH[Math.max(0, Math.min(this.snowH.length - 1, this.t))]; if (!s || this.t < 0) return 1; const c = mat === 32 ? s.cls.expressway : mat === 31 ? s.cls.arterial : s.cls.local; return c.cover >= 25 ? -1 : c.speed; }
    if (this.kind === 'demo') { const z0 = this.zone()!; return (x - z0.x) ** 2 + (z - z0.z) ** 2 < z0.r * z0.r ? -1 : 1; }
    if (this.kind === 'tower') { const z0 = this.zone(); return z0 && (x - z0.x) ** 2 + (z - z0.z) ** 2 < z0.r * z0.r ? -1 : 1; }
    if (this.kind === 'power') { const z0 = this.zone(); if (!z0) return 1; if ((x - z0.x) ** 2 + (z - z0.z) ** 2 > z0.r * z0.r) return 1; if (this.powerMode === 'evac') return this.vm.openRoads ? -1 : 0.3; const on = 1 - restored(this.outage, this.t, this.em); return on > 0.02 ? 0.45 + (this.em.police ? 0.25 : 0) + (this.em.signalBackup ? 0.1 : 0) : 1; }
    return 1;
  }
  private zone(): Zone | null { if (this.kind === 'demo') return { x: DEMO.x, z: DEMO.z, r: this.demo().exclusion }; if (this.kind === 'tower') { const r = this.tower(); const cr = cordonAt(r, this.t * 60); return cr ? { x: TOWER.x, z: TOWER.z, r: cr } : null; } if (this.kind !== 'power') return null; return this.powerMode === 'evac' ? { x: this.evacAt.x, z: this.evacAt.z, r: this.evacR } : outageZone(this.outage); }
  /** A click on the map while choosing where an emergency is. */
  pick(x: number, z: number) { if (!this.picking) return false; this.picking = false; this.evacAt = { x, z }; this.dirty = true; this.en.rig.flyTo({ x, z, dist: Math.max(1600, this.evacR * 4.5) }, 1.2); this.cmpKey = ''; this.rerender(); return true; }

  private range(): [number, number] {
    if (this.kind === 'demo') return [-30, 600];
    if (this.kind === 'tower') return [0, 90];
    if (this.kind === 'flood') return [-6, Math.ceil(this.storm.hours + this.storm.after)];
    if (this.kind === 'snow') return [-6, this.snowH.length - 1];
    return this.powerMode === 'evac' ? [0, 0] : [-2, this.outage.id === 'nb2003' ? 72 : 8];
  }
  /** Hours when the event itself is happening (rain falling, snow falling, power out), for the band on the timeline. */
  private window(): [number, number] {
    if (this.kind === 'demo') return [0, Math.ceil(this.demo().T)];
    if (this.kind === 'tower') { const r = this.tower(); return [0, Math.min(90, Math.ceil((r.attackS + 720) / 60))]; }
    if (this.kind === 'flood') return [0, this.storm.hours];
    if (this.kind === 'snow') { const b = this.snow.bursts; return [Math.min(...b.map((x) => x[0])), Math.max(...b.map((x) => x[0] + x[1]))]; }
    return [0, this.outage.id === 'nb2003' ? 30 : 4];
  }
  private phase() {
    if (this.kind === 'demo') { const d = this.demo(), t = this.t; return t < 0 ? 'zone cleared, roads closed' : t <= d.T ? 'collapsing' : t < d.T + 60 ? 'dust surge spreading along the streets' : 'dust drifting downwind'; }
    if (this.kind === 'tower') { const r = this.tower(), s = this.t * 60; return s < r.alarmS ? 'fire growing, not yet detected' : s < r.alarmS + ASSUME.preMove ? 'alarm: staff start moving people' : s < r.arriveS ? 'evacuating, firefighters on the way' : s < r.attackS ? (this.tdmg.elevatorsOut ? 'firefighters climbing the stairs' : 'firefighters riding up') : r.outS != null && s > r.outS ? 'everyone down; firefighting' : 'firefighting, evacuation continues'; } const [w0, w1] = this.window(), t = this.t, ev = this.kind === 'flood' ? 'rain' : this.kind === 'snow' ? 'snowfall' : 'outage';
    return t < w0 ? `before the ${ev}` : t <= w1 ? `${ev} under way` : `${t - w1} h after the ${ev} ends`; }
  private paintTrack(sl: HTMLInputElement) { const [a, b] = this.range(), [w0, w1] = this.window(), pc = (v: number) => ((Math.min(b, Math.max(a, v)) - a) / Math.max(1, b - a)) * 100;
    const st = (sl.parentElement ?? sl).style; st.setProperty('--p', pc(this.t) + '%'); st.setProperty('--w0', pc(w0) + '%'); st.setProperty('--w1', pc(w1) + '%'); }
  private demo(m: DemoMeasures = this.dm) { return demolition(this.wind.mps, m); }
  private lab(t: number) { if (this.kind === 'demo') return t < 0 ? `${-t} s before` : t === 0 ? 'Collapse starts' : t < 60 ? `${t} s` : `${Math.floor(t / 60)} min ${String(t % 60).padStart(2, '0')} s`; return this.kind === 'tower' ? (t === 0 ? 'Ignition' : `Minute ${t}`) : hrs(t); }
  /** The tower incident, re-run when the event, plan, people or wind change (wind rounded so it doesn't re-run every gust). */
  private tower(m: TowerMeasures = this.tm): TowerRun { const u = Math.round(this.wind.mps), key = JSON.stringify([this.tfire.id, m, this.tpeople, u, this.tdmg]); if (m !== this.tm) return towerRun(this.tfire, m, this.tpeople, u, this.tdmg); if (key !== this.trunKey || !this.trun) { this.trunKey = key; this.trun = towerRun(this.tfire, m, this.tpeople, u, this.tdmg); } return this.trun; }
  private rainRate() { if (!this.flood || this.t <= 0) return 0; return Math.max(0, this.flood.rain(this.storm, this.t + 0.5) - this.flood.rain(this.storm, Math.max(0, this.t - 0.5))); }

  private async ensure() {
    if (!this.ex) this.ex = await loadExposure(this.en.city.version);
    if (this.kind === 'flood' && !this.flood && !this.building) { this.building = true; this.rerender(); await new Promise((r) => setTimeout(r, 30)); const f = new FloodModel(this.en.city, this.ex); f.build(); this.flood = f; this.building = false; this.dirty = true; this.rerender(); }
    if (this.kind === 'snow' && !this.snowH.length) this.snowH = snowRun(this.snow, this.sm);
  }
  private frame(dt: number) {
    this.group.visible = this.active; const D = U.uDark.value as THREE.Vector4;
    if (!this.active) { D.w = 0; this.fx.hide(); return; }
    if (this.playing) { const [a, b] = this.range(), rate = this.kind === 'demo' ? (this.tf < 40 ? 1 : 12) : this.kind === 'tower' ? 1.5 : this.kind === 'snow' && b > 100 ? 8 : 2.2; this.tf += dt * rate; if (this.tf >= b) { this.tf = b; this.playing = false; this.t = b; this.dirty = true; this.rerender(); return; } const nt = Math.floor(this.tf); if (nt !== this.t) { this.t = nt; this.dirty = true; this.rerender(true); } }
    else this.tf = this.t;
    // flood: water between the two hourly states around the current moment, so it rises and falls smoothly
    if (this.kind === 'flood' && this.flood) {
      const key = JSON.stringify([this.storm.id, this.fm]) + ':' + this.t;
      if (key !== this.sKey) { this.sKey = key; this.sA = this.flood.state(this.storm, this.fm, this.t); this.sB = this.flood.state(this.storm, this.fm, this.t + 1); }
      const now = performance.now(); if (this.dirty || (this.playing && now - this.lastMesh > 120)) { this.lastMesh = now; this.fstate = FloodModel.lerp(this.sA!, this.sB!, this.playing ? this.tf - this.t : 0); this.fx.waterMesh(this.flood, this.fstate); }
      if (this.fstate) this.fx.floodCars(this.flood, this.fstate, this.storm.id + JSON.stringify(this.fm) + Math.round(this.en.rig.focus.x / 2000) + ':' + Math.round(this.en.rig.focus.z / 2000), Math.min(dt, 0.1));
    } else this.fx.water.visible = false;
    if (this.kind === 'snow' && this.t >= 0) { const x = this.snowH[Math.min(this.snowH.length - 1, this.t)]; if (x) this.fx.snowCrashes(Math.min(5, (x.cls.arterial.stop / stoppingDistance(50, MU.dry)) ** 1.2), this.snow.id + ':' + Math.round(x.cls.arterial.stop / 5)); }
    if (this.kind === 'tower') { const r = this.tower(); this.tfx.update(dt, r, this.tfire, this.tm, this.playing ? this.tf : this.t, this.wind, this.tdmg);
      const z = this.zone(); if (z && this.tEvacR !== z.r) this.tEvacStarted = false; if (z && !this.tEvacStarted && this.ex) { this.tEvacStarted = true; this.tEvacR = z.r; const c = evacuate(this.ex, z, this.crossings(z), new Date().getHours(), { openRoads: true, phased: false, shelters: true, responderLanes: true }), ex = this.exitPoints(z); this.fx.startEvac(z, c.people, ex, c.widthM / Math.max(1, ex.length)); }
      if (!z && this.tEvacStarted) { this.tEvacStarted = false; this.tEvacR = 0; this.fx.walkers = []; }
      if (this.fx.walkers.length) { this.fx.stepEvac(z ?? { x: TOWER.x, z: TOWER.z, r: 1 }, Math.min(dt, 0.1) * 20); this.fx.drawWalkers(); } }
    else this.tfx.hide();
    if (this.kind === 'demo') this.dfx.update(this.demo(), this.playing ? this.tf : this.t, this.wind); else this.dfx.hide();
    if (this.kind === 'power' && this.powerMode === 'evac' && this.fx.walkers.length) { const z = this.zone()!; this.fx.stepEvac(z, Math.min(dt, 0.1) * 20); this.fx.drawWalkers(); if (this.fx.evacRunning || this.playing) this.rerender(true); }
    this.fx.flush();
    if (!this.dirty) return; this.dirty = false;
    // dark area and its edge
    const z = this.zone(); const on = this.kind === 'power' && this.powerMode === 'outage' ? 1 - restored(this.outage, this.t, this.em) : 0;
    D.set(z?.x ?? 0, z?.z ?? 0, z?.r ?? 0, on > 0.02 ? 1 : 0);
    this.ring.visible = !!z; if (z) { const P: number[] = []; for (let i = 0; i < 256; i++) { const a = (i / 256) * Math.PI * 2, x = z.x + Math.cos(a) * z.r, zz = z.z + Math.sin(a) * z.r; P.push(x, Math.max(0, this.en.city.height(x, zz)) + 4, zz); } this.ring.geometry.dispose(); this.ring.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); (this.ring.material as THREE.LineBasicMaterial).color.set(this.powerMode === 'evac' || this.kind === 'tower' || this.kind === 'demo' ? 0xe5533d : 0xf2b134); }
  }

  // ── before/after with and without the plan ──
  private compare(): any {
    const key = JSON.stringify([this.kind, this.tdmg, this.tpeople, this.tfire.id, this.tm, Math.round(this.wind.mps), this.storm.id, this.fm, this.snow.id, this.sm, this.outage.id, this.em, this.powerMode, this.evacAt, this.evacR, this.vm, !!this.flood, !!this.ex]);
    if (key === this.cmpKey) return this.cmp; this.cmpKey = key;
    if (this.kind === 'flood') {
      if (!this.flood) return (this.cmp = null);
      const [a, b] = this.range(), base: FloodMeasures = none(FLOOD_MEASURES, ['portLands']), peak = (m: FloodMeasures) => { let best: FloodImpact | null = null, bt = 0; for (let t = 1; t <= b; t += b > 30 ? 2 : 1) { const i = this.flood!.impact(this.flood!.state(this.storm, m, t), m); if (!best || i.damage > best.damage) { best = i; bt = t; } } return { ...best!, at: bt }; };
      void a; const p0 = peak({ ...base, portLands: this.fm.portLands }), p1 = peak(this.fm);
      return (this.cmp = { rows: [['Area under water', p0.areaKm2.toFixed(1) + ' km²', p1.areaKm2.toFixed(1) + ' km²'], ['Buildings with 30 cm+ of water', num(p0.buildings), num(p1.buildings)], ['Residents on flooded floors', num(p0.residents), num(p1.residents)], ['People in fast river water over 1 m', num(p0.lifeRisk), num(p1.lifeRisk)], ['Vehicles caught at flooded hot spots', num(p0.trapped), num(p1.trapped)], ['Building damage (estimate)', money(p0.damage), money(p1.damage)]], v: [p0.damage, p1.damage], peakAt: p0.at });
    }
    if (this.kind === 'demo') {
      const off: DemoMeasures = none(DEMO_MEASURES), d0 = this.demo(off), d1 = this.demo(), hr = 9, zz = (r: number) => ({ x: DEMO.x, z: DEMO.z, r }), p0 = evacuate(this.ex, zz(d0.exclusion), this.crossings(zz(d0.exclusion)), hr, { openRoads: true, phased: false, shelters: true, responderLanes: true }), p1 = evacuate(this.ex, zz(d1.exclusion), this.crossings(zz(d1.exclusion)), hr, { openRoads: true, phased: false, shelters: true, responderLanes: true });
      const reach = (d: ReturnType<typeof demolition>) => Math.round((d.drift(300).x + d.drift(300).w) / 10) * 10;
      return (this.cmp = { p1, rows: [['Exclusion zone', d0.exclusion + ' m', d1.exclusion + ' m'], ['People moved out first', num(p0.people), num(p1.people)], ['Dust surge along the ground', Math.round(d0.surgeMax) + ' m', Math.round(d1.surgeMax) + ' m'], ['Dust reach after 5 minutes', reach(d0) + ' m', reach(d1) + ' m'], ['Windows-shut advisory downwind', 'none', this.dm.indoors ? 'to ' + (Math.round(reach(d1) / 100) / 10).toFixed(1) + ' km' : 'none']] });
    }
    if (this.kind === 'tower') {
      const r0 = this.tower(none(TOWER_MEASURES)), r1 = this.tower(), z = (r: TowerRun) => ({ x: TOWER.x, z: TOWER.z, r: finalCordon(r) }), hr = new Date().getHours(), e1 = evacuate(this.ex, z(r1), this.crossings(z(r1)), hr, { openRoads: true, phased: false, shelters: true, responderLanes: true });
      const peakUp = (r: TowerRun) => r.steps.reduce((a, s) => Math.max(a, s.onStairs), 0);
      return (this.cmp = { e1, rows: [['Sprinklers open', r0.sprinklerS == null ? 'never' : mmss(r0.sprinklerS), r1.sprinklerS == null ? 'never' : mmss(r1.sprinklerS)], ['Peak fire size', r0.peakMW.toFixed(1) + ' MW', r1.peakMW.toFixed(1) + ' MW'], ['Fire level untenable (smoke below 2 m)', r0.untenableS == null ? 'no' : mmss(r0.untenableS), r1.untenableS == null ? 'no' : mmss(r1.untenableS)],
        ['Windows fail, glass falls', r0.glassS == null ? 'no' : mmss(r0.glassS), r1.glassS == null ? 'no' : mmss(r1.glassS)], ['Most people on the stairs at once', num(peakUp(r0)), num(peakUp(r1))], ['Last person down', r0.outS == null ? '> 90 min' : mmss(r0.outS), r1.outS == null ? '> 90 min' : mmss(r1.outS)], ['Ground cordon in place', mmss(r0.cordonS), mmss(r1.cordonS)], ['Cordon radius (people moved out)', finalCordon(r0) + ' m (' + num(evacuate(this.ex, z(r0), this.crossings(z(r0)), hr, { openRoads: true, phased: false, shelters: true, responderLanes: true }).people) + ')', finalCordon(r1) + ' m (' + num(e1.people) + ')']] });
    }
    if (this.kind === 'snow') {
      const off: SnowMeasures = none(SNOW_MEASURES), s0 = snowSummary(snowRun(this.snow, off), off), s1 = snowSummary(snowRun(this.snow, this.sm), this.sm);
      return (this.cmp = { rows: [['Hours local streets impassable (15 cm+)', s0.impassableH.local + ' h', s1.impassableH.local + ' h'], ['Hours arterials impassable', s0.impassableH.arterial + ' h', s1.impassableH.arterial + ' h'], ['Worst stopping distance at 50 km/h', Math.round(s0.worstStop) + ' m', Math.round(s1.worstStop) + ' m'], ['Collision risk vs dry roads (model)', '×' + s0.collisionRisk.toFixed(1) + ' avg, ×' + s0.worstRisk.toFixed(1) + ' worst', '×' + s1.collisionRisk.toFixed(1) + ' avg, ×' + s1.worstRisk.toFixed(1) + ' worst'], ['Peak roof load (design ' + obcRoofDesignKPa.toFixed(2) + ' kPa)', s0.peakRoof.toFixed(2) + ' kPa', s1.peakRoof.toFixed(2) + ' kPa'], ['TTC surface slowdown at worst', Math.round(s0.transitSlow * 100) + ' %', Math.round(s1.transitSlow * 100) + ' %']] });
    }
    if (this.powerMode === 'evac') {
      const off: EvacMeasures = none(EVAC_MEASURES), z = this.zone()!, n = this.crossings(z), hr = new Date().getHours(), e0 = evacuate(this.ex, z, n, hr, off), e1 = evacuate(this.ex, z, n, hr, this.vm);
      return (this.cmp = { e0, e1, rows: [['People to move', num(e0.people), num(e1.people)], ['Walking width out', Math.round(e0.widthM) + ' m', Math.round(e1.widthM) + ' m'], ['Time to clear the area', Math.round(e0.minutes) + ' min', Math.round(e1.minutes) + ' min'], ['Ambulance to nearest hospital', Math.round(e0.hospitals[0]?.min ?? 0) + ' min', Math.round(e1.hospitals[0]?.min ?? 0) + ' min']] });
    }
    this.zc ??= countZone(this.ex, outageZone(this.outage)); const zc = this.zc, off: EmMeasures = none(EM_MEASURES), [, b] = this.range();
    const sum = (m: EmMeasures) => { let ph = 0, el = 0, vul = 0, sp = 1, sig = 0; for (let t = 0; t <= b; t += 0.25) { const i = outageImpact(this.outage, m, zc, t); ph += i.peoplePowerless * 0.25; el = Math.max(el, i.elevatorPeople); vul = Math.max(vul, i.vulnerable); sp = Math.min(sp, i.speed); sig = Math.max(sig, i.signalsDark); } return { ph, el, vul, sp, sig }; };
    const o0 = sum(off), o1 = sum(this.em);
    return (this.cmp = { rows: [['Person-hours without power', num(o0.ph), num(o1.ph)], ['Signals dark at peak', num(o0.sig), num(o1.sig)], ['Traffic speed in the dark area', Math.round(o0.sp * 100) + ' %', Math.round(o1.sp * 100) + ' %'], ['People stuck in elevators (first hour)', num(o0.el), num(o1.el)], ['Vulnerable residents without cooling', num(o0.vul), num(o1.vul)]] });
  }
  /** Streets leaving an area: road runs that cross its edge, counted from the loaded street network. */
  private crossings(z: Zone) { let n = 0; for (const rt of this.en.city.roads.values()) for (const r of rt.runs) { if (r.mat < 30) continue; for (let i = 0; i + 1 < r.n; i++) { const a = Math.hypot(r.x[i] - z.x, r.z[i] - z.z) - z.r, b = Math.hypot(r.x[i + 1] - z.x, r.z[i + 1] - z.z) - z.r; if (a * b < 0) n++; } } return Math.max(4, Math.round(n / 2)); }

  private brakeKey = ''; private brakeEl: HTMLElement | null = null;
  private brakeBox(mu: number, surf: string) { const k = mu + surf; if (k !== this.brakeKey || !this.brakeEl) { this.brakeKey = k; this.brakeEl = brakeTest(mu, surf[0].toUpperCase() + surf.slice(1)); } return this.brakeEl; }
  /** Area of water in each flood-hazard class, and the residents living in "danger for most/all" water. */
  private hazardBox(s: FloodState) {
    const f = this.flood!, area = [0, 0, 0, 0]; for (let c = 0; c < s.depth.length; c++) { if (s.depth[c] < 0.1) continue; const hr = hazardRating(s.depth[c], s.vel[c]); area[HAZARD.findIndex(([lim]) => hr < lim)] += (f.cell * f.cell) / 1e6; }
    return h('div', { class: 'sc-haz' }, h('label', {}, h('input', { type: 'checkbox', checked: this.fx.hazard, onchange: (e: Event) => this.fx.setHazard((e.target as HTMLInputElement).checked) }), h('b', {}, 'Show hazard to people'), h('span', { class: 'quiet' }, ' depth × speed (DEFRA FD2320)')),
      h('ul', {}, ...HAZARD.map(([, name, col], i) => h('li', {}, h('i', { style: 'background:' + col }), h('span', {}, name), h('b', {}, area[i].toFixed(2) + ' km²')))));
  }
  private carBox() { const c = this.fx.carCounts, n = c.stalled + c.sliding + c.floating; return h('p', { class: 'quiet' }, n ? `Cars in this view caught by water: ${c.stalled} stalled (30 cm+), ${c.sliding} pushed by the current, ${c.floating} afloat (≈45 cm floats a mid-size car).` : 'Cars in this view: no road under 30 cm of water yet.'); }
  private startEvac() { const z = this.zone(); if (!z) return; const c = this.cmp?.e1 ?? evacuate(this.ex, z, this.crossings(z), new Date().getHours(), this.vm), ex = this.exitPoints(z); this.fx.startEvac(z, c.people, ex, (c.widthM / Math.max(1, ex.length))); this.active = true; this.rerender(); }
  /** Where streets cross the area's edge: the ways out. */
  private exitPoints(z: Zone) { const out: { x: number; z: number }[] = []; for (const rt of this.en.city.roads.values()) for (const r of rt.runs) { if (r.mat < 30) continue; for (let i = 0; i + 1 < r.n; i++) { const a = Math.hypot(r.x[i] - z.x, r.z[i] - z.z) - z.r, b = Math.hypot(r.x[i + 1] - z.x, r.z[i + 1] - z.z) - z.r; if (a * b < 0) { const k = a / (a - b); const p = { x: r.x[i] + (r.x[i + 1] - r.x[i]) * k, z: r.z[i] + (r.z[i + 1] - r.z[i]) * k }; if (out.every((o) => Math.hypot(o.x - p.x, o.z - p.z) > 40)) out.push(p); } } } if (out.length < 4) for (let i = 0; i < 4; i++) out.push({ x: z.x + Math.cos(i * Math.PI / 2) * z.r, z: z.z + Math.sin(i * Math.PI / 2) * z.r }); return out; }

  // ── panel ──
  private rerender(soft = false) { const d = this.drawer; if (d && !d.hidden && d.classList.contains('d-scen')) { if (soft) this.updateNow(d); else this.render(d); } }
  render(d: HTMLElement) {
    this.drawer = d; void this.ensure().then(() => { if (this.cmpKey === '') this.rerender(); });
    const [a, b] = this.range(); this.t = Math.max(a, Math.min(b, this.t));
    const tab = (k: Kind, label: string) => h('button', { class: k === this.kind ? 'on' : '', 'aria-pressed': String(k === this.kind), onclick: () => { if (k === 'demo' && this.kind !== 'demo') { this.active = true; this.t = -10; this.en.rig.flyTo({ x: DEMO.x - 220, z: DEMO.z + 60, dist: 1700, tilt: 30, az: 320 }, 2); } if (k === 'tower' && this.kind !== 'tower') { this.active = true; this.en.rig.flyTo({ x: TOWER.x - 260, z: TOWER.z + 120, dist: 2900, tilt: 24 }, 2); } this.kind = k; this.t = 0; this.cmpKey = ''; this.dirty = true; void this.ensure().then(() => this.render(d)); this.render(d); } }, label);
    const ev = this.kind === 'demo' ? [[DEMO_EVENT.id, DEMO_EVENT.name, true, () => {}] as const] : this.kind === 'tower' ? TOWER_FIRES.map((f) => [f.id, f.name, f.id === this.tfire.id, () => { this.tfire = f; this.tpeople = f.people; this.tdmg = { ...NO_DAMAGE, roofFire: f.id === 'major' }; this.tfx.reset(); }] as const) : this.kind === 'flood' ? STORMS.map((s) => [s.id, `${s.name}`, s.id === this.storm.id, () => { this.storm = s; }] as const) : this.kind === 'snow' ? SNOWSTORMS.map((s) => [s.id, s.name, s.id === this.snow.id, () => { this.snow = s; this.snowH = snowRun(s, this.sm); }] as const) : [...OUTAGES.map((o) => [o.id, o.name, this.powerMode === 'outage' && o.id === this.outage.id, () => { this.outage = o; this.powerMode = 'outage'; this.zc = null; }] as const), ['evac', 'Evacuate an area', this.powerMode === 'evac', () => { this.powerMode = 'evac'; this.en.rig.flyTo({ x: this.evacAt.x, z: this.evacAt.z, dist: Math.max(1600, this.evacR * 4.5) }, 1.2); }] as const];
    const sel = this.kind === 'demo' ? DEMO_EVENT : this.kind === 'tower' ? this.tfire : this.kind === 'flood' ? this.storm : this.kind === 'snow' ? this.snow : this.powerMode === 'evac' ? null : this.outage;
    const list = this.kind === 'demo' ? DEMO_MEASURES : this.kind === 'tower' ? TOWER_MEASURES : this.kind === 'flood' ? FLOOD_MEASURES : this.kind === 'snow' ? SNOW_MEASURES : this.powerMode === 'evac' ? EVAC_MEASURES : EM_MEASURES, mv: any = this.kind === 'demo' ? this.dm : this.kind === 'tower' ? this.tm : this.kind === 'flood' ? this.fm : this.kind === 'snow' ? this.sm : this.powerMode === 'evac' ? this.vm : this.em;
    const cmp = this.compare();
    d.replaceChildren(...([
      h('div', { class: 'dh' }, h('h2', {}, 'What if disaster struck?'), h('button', { onclick: () => { this.active = !this.active; this.playing = false; this.dirty = true; this.render(d); } }, this.active ? 'End scenario' : 'Run on the map')),
      h('div', { class: 'chips sc-tabs', role: 'tablist' }, tab('flood', 'Flood'), tab('snow', 'Snowstorm'), tab('power', 'Power & emergency'), tab('tower', 'CN Tower fire'), tab('demo', 'Demolition')),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Event' }, ...ev.map(([id, name, on, f]) => h('button', { class: on ? 'on' : '', 'aria-pressed': String(on), onclick: () => { f(); this.t = 0; this.cmpKey = ''; this.dirty = true; this.active = true; this.render(d); } }, name))),
      sel ? h('p', { class: 'rk-blurb' }, sel.blurb, h('em', { class: 'quiet' }, ' Source: ' + sel.src + '.')) : h('p', { class: 'rk-blurb' }, 'An emergency that requires clearing an area — a gas leak, a building fire, a security incident. ', h('button', { class: 'lk', onclick: () => { this.picking = true; this.active = true; this.render(d); } }, this.picking ? 'Click the map…' : 'Choose a spot on the map'), ' · radius ', h('input', { type: 'range', min: '150', max: '1500', step: '50', value: String(this.evacR), 'aria-label': 'Evacuation radius', oninput: (e: Event) => { this.evacR = +(e.target as HTMLInputElement).value; this.dirty = true; this.cmpKey = ''; this.render(d); } }), ` ${this.evacR} m`),
      this.kind === 'tower' ? h('label', { class: 'sc-ppl' }, h('span', {}, 'People at the top'), h('input', { type: 'range', min: '0', max: '2000', step: '10', value: String(this.tpeople), 'aria-label': 'People at the top', oninput: (e: Event) => { this.tpeople = +(e.target as HTMLInputElement).value; const o = (e.target as HTMLElement).nextElementSibling; if (o) o.textContent = num(this.tpeople); }, onchange: () => { this.cmpKey = ''; this.dirty = true; this.render(d); } }), h('b', {}, num(this.tpeople))) : null,
      this.kind === 'tower' && this.tfire.id === 'major' ? h('fieldset', { class: 'sc-dmg' }, h('legend', {}, 'Damage responders find'), ...([['roofFire', 'Burning fuel on the pod roof, debris falling'], ['elevatorsOut', 'Elevators out of service'], ['stairSmoke', 'Smoke in the stairwell (half the flow)']] as const).map(([k, label]) => h('label', {}, h('input', { type: 'checkbox', checked: this.tdmg[k], onchange: (e: Event) => { this.tdmg = { ...this.tdmg, [k]: (e.target as HTMLInputElement).checked }; this.tfx.reset(); this.cmpKey = ''; this.dirty = true; this.render(d); } }), h('span', {}, label)))) : null,
      this.building ? h('p', { class: 'quiet' }, 'Analysing the terrain: depressions, catchments and river beds…') : null,
      b > a ? h('div', { class: 'sc-time' }, h('button', { class: 'sc-play', 'aria-label': this.playing ? 'Pause' : 'Play', title: this.playing ? 'Pause' : 'Play', onclick: () => { if (!this.playing && this.t >= b) { this.t = a; this.tf = a; } this.playing = !this.playing; this.active = true; this.dirty = true; this.render(d); } }, ico(this.playing ? PAUSE : PLAY)),
        h('div', { class: 'sc-track' }, h('input', { type: 'range', min: String(a), max: String(b), step: '1', value: String(this.t), 'aria-label': 'Time in the scenario', 'aria-valuetext': this.lab(this.t) + ', ' + this.phase(),
          oninput: (e: Event) => { const el = e.target as HTMLInputElement; if (this.playing) { this.playing = false; const pb = d.querySelector('.sc-play'); pb?.replaceChildren(ico(PLAY)); pb?.setAttribute('aria-label', 'Play'); } this.t = +el.value; this.tf = this.t; this.active = true; this.dirty = true; this.updateNow(d); } }),
          h('div', { class: 'sc-band', 'aria-hidden': 'true' }), h('div', { class: 'sc-ticks', 'aria-hidden': 'true' }, h('span', {}, this.lab(a)), h('span', {}, this.lab(b)))),
        h('div', { class: 'sc-tlab' }, h('b', { class: 'sc-t' }, this.lab(this.t)), h('span', { class: 'sc-ph' }, this.phase()), h('span', { class: 'sc-key' }, h('i'), this.kind === 'flood' ? 'rain' : this.kind === 'snow' ? 'snowfall' : this.kind === 'tower' ? 'fire burning' : this.kind === 'demo' ? 'collapse' : 'outage'))) : null,
      h('div', { class: 'sc-now' }),
      h('div', { class: 'dh' }, h('h2', {}, 'Response plan')),
      h('ul', { class: 'sc-plan' }, ...list.map((m) => h('li', {}, h('label', {}, h('input', { type: 'checkbox', checked: !!mv[m.id], onchange: (e: Event) => { mv[m.id] = (e.target as HTMLInputElement).checked; if (this.kind === 'snow') this.snowH = snowRun(this.snow, this.sm); this.cmpKey = ''; this.dirty = true; this.render(d); } }), h('b', {}, m.name)), h('p', {}, m.what)))),
      cmp ? h('div', { class: 'dh' }, h('h2', {}, this.kind === 'flood' ? 'At the worst moment' : 'Over the whole event'), h('span', { class: 'quiet' }, 'no response → your plan')) : null,
      cmp ? h('table', { class: 'sc-cmp' }, h('tbody', {}, ...cmp.rows.map(([k, v0, v1]: string[]) => h('tr', {}, h('th', {}, k), h('td', {}, v0), h('td', { class: v0 !== v1 ? 'better' : '' }, v1))))) : null,
      h('p', { class: 'note' }, this.kind === 'flood' ? 'Physics: SCS curve-number runoff on 40 m terrain cells, storm sewers draining 20 mm/h (45 with upgrades), water pooling in the terrain’s depressions up to their spill level; Don and Humber peaks by the rational method and Manning’s equation along the valley floor; lake level plus wave run-up. Damage uses a generic depth-damage curve at about $2,500 per m² of floor. Screening estimates, not TRCA regulatory flood mapping.'
        : this.kind === 'demo' ? `Physics: the upper floors fall and crush the ones below, which resist about ${Math.round(DEMO_ASSUME.resist * 100)} % of gravity; mass from ${DEMO_ASSUME.floorTperM2} t per m² of floor; rubble at ${DEMO_ASSUME.bulking}× the volume of the concrete; a ground dust surge up to ${DEMO_ASSUME.surgeR}× the height, then a puff on the live wind with urban dispersion widths; exclusion zone ${DEMO_ASSUME.exclusion}× height (rule of thumb). A fictional building; the method of bringing it down is not modelled.`
        : this.kind === 'tower' ? `Physics: t-squared design fire (NFPA growth rate α = ${this.tfire.alpha} kW/s²); sprinkler link heated by the Alpert ceiling jet (RTI ${ASSUME.rti}, 68 °C); smoke layer filling a ${ASSUME.floorA} m² level by Zukoski plume entrainment; elevators 6 × ${ASSUME.carCapacity} people at 6.1 m/s (car capacity assumed); stairs at SFPE flow ${ASSUME.stairFlow} p/s/m over ${ASSUME.stairWidth} m and ${ASSUME.stepsPerS} steps/s down 1,776 steps; glass falling with drag in a power-law wind; smoke as a Briggs plume with urban dispersion. Firefighters arrive at the NFPA 1710 target; ambulance times are straight-line distance × 1.4 at 30 km/h. Burning debris uses the same drag-and-wind fall as the glass. Response and consequences only.`
        : this.kind === 'snow' ? 'Physics: plowing follows the City of Toronto’s published service levels (start depth and round time per road class); road surface sets tyre friction (dry 0.7, slush 0.3, packed 0.2, ice 0.1) and stopping distance with a 1.5 s reaction time; roof load is the snowpack’s weight as it settles, against the Ontario Building Code design load for Toronto. Collision risk is a model estimate that grows with stopping distance.'
        : 'Dark signals work as all-way stops (about 45 % of normal capacity, Highway Capacity Manual); people from the exposure grid (about 40 m² of home per resident, 25 m² of workspace per worker); walking out at 1.2 m/s with 1.3 people per metre of width per second (SFPE). Hospital positions are approximate. Consequences and response only.'),
    ] as (HTMLElement | null)[]).filter((x): x is HTMLElement => !!x));
    this.updateNow(d);
  }
  /** The live numbers at the current hour: cheap enough to refresh while the timeline plays. */
  private updateNow(d: HTMLElement) {
    const box = d.querySelector('.sc-now'), tl = d.querySelector('.sc-t'), sl = d.querySelector('.sc-time input') as HTMLInputElement | null; if (tl) tl.textContent = this.lab(this.t); const ph = d.querySelector('.sc-ph'); if (ph) ph.textContent = this.phase(); if (sl) { sl.value = String(this.t); sl.setAttribute('aria-valuetext', this.lab(this.t) + ', ' + this.phase()); this.paintTrack(sl); } if (!box) return;
    const tile = (label: string, v: string, hot = false) => h('div', { class: 'sc-tile' + (hot ? ' hot' : '') }, h('b', {}, v), h('span', {}, label));
    let kids: HTMLElement[] = [];
    if (this.kind === 'flood' && this.flood) {
      const s = this.flood.state(this.storm, this.fm, this.t), i = this.flood.impact(s, this.fm), rain = this.flood.rain(this.storm, Math.max(0, this.t)), don = this.flood.riverAt(this.storm, 'Don', this.t);
      const loans = LOANS.filter((l) => this.flood!.at(s, toX(l.lon), toZ(l.lat)) > 0.1), lv = loans.reduce((a, l) => a + l.loan, 0);
      kids = [h('div', { class: 'sc-tiles' }, tile('rain so far', Math.round(rain) + ' mm'), tile('Don River depth', don.toFixed(1) + ' m', don > 3), tile('buildings flooded', num(i.buildings), i.buildings > 0), tile('damage so far', money(i.damage), i.damage > 1e7)),
        h('ul', { class: 'sc-hot' }, ...i.hot.map((x) => h('li', { class: x.depth >= 0.3 ? 'hot' : '' }, h('span', {}, x.name), h('b', {}, x.depth >= 0.1 ? x.depth.toFixed(1) + ' m' : 'dry')))),
        h('p', { class: 'quiet' }, `Peak flows: Don ${Math.round(this.flood.peakFlow(this.storm, 'Don'))} m³/s, Humber ${Math.round(this.flood.peakFlow(this.storm, 'Humber'))} m³/s. Sample loan book in water: ${money(lv)} (${loans.length} loans).`),
        this.hazardBox(s), this.carBox()];
    } else if (this.kind === 'demo') {
      const dd = this.demo(), t = this.t, ht = dd.standing(t), dr = dd.drift(t), p1 = this.cmp?.p1;
      kids = ([h('div', { class: 'sc-tiles' }, tile('still standing', Math.round(ht) + ' m of ' + DEMO.H, t > 0 && ht > 0), tile('comes down in', dd.T.toFixed(1) + ' s'), tile('top hits at', Math.round(dd.vImpact * 3.6) + ' km/h'), tile('energy released', dd.energyGJ.toFixed(0) + ' GJ')),
        h('p', { class: 'quiet' }, `About ${num(dd.mass / 1000)} t of building (${DEMO.floors} floors of ${DEMO.w}×${DEMO.d} m) leaves ${num(dd.rubbleM3)} m³ of rubble, piled about ${dd.pileMean.toFixed(0)} m deep on average and ${dd.pilePeak.toFixed(0)} m at the middle.`),
        h('p', { class: 'quiet' }, t <= 0 ? `Exclusion zone ${dd.exclusion} m: roads inside are closed${p1 ? ` and about ${num(p1.people)} people are moved out beforehand (weekday-morning density; a Sunday would be fewer)` : ''}.` : t < dd.T * 0.6 ? 'Dust: none yet; the surge starts when the upper floors reach the ground.' : `Dust: surge out to ${Math.round(dd.surge(t))} m along the streets; the cloud is ${Math.round(dr.x)} m downwind and about ${Math.round(dr.w * 2)} m wide (wind from ${Math.round(this.wind.dir)}° at ${this.wind.mps.toFixed(0)} m/s).`)] as (HTMLElement | null)[]).filter((x): x is HTMLElement => !!x);
    } else if (this.kind === 'tower') {
      const r = this.tower(), st = stepAt(r, this.t), s = this.t * 60, fp = st.Q > 20 ? smokeFootprint(this.tfire.level, (0.7 * st.Q) / 1000, windAt(this.wind.mps, this.tfire.level)) : null, g = glassCordon(this.tfire.level, Math.round(this.wind.mps)), worst = g.paths.reduce((a, p) => (p.x > a.x ? p : a)), c = this.cmp?.e1, ev = this.fx.evacStats;
      const log: [number | null, string][] = [[0, `Fire starts: ${this.tfire.where}, ${this.tfire.level} m up` + (this.tdmg.roofFire ? '; burning fuel on the roof, debris falling' : '')], [r.alarmS, 'Detected; alarm and PA announcement'], [r.sprinklerS, `Sprinklers open at ${(r.steps[Math.round(r.sprinklerS! / 5)]?.Qroom / 1000).toFixed(1)} MW and hold the fire`], [r.alarmS + ASSUME.preMove, 'People start moving: ' + (this.tdmg.elevatorsOut ? 'stairs only, elevators out of service' : this.tm.elevators ? 'elevators and stairs' : 'stairs only, elevators recalled')],
        [r.untenableS, 'Smoke below head height on the fire level; people move to other levels'], [r.glassS, `Windows fail: glass starts falling; cordon widened to ${r.cordonR} m`], [r.debrisS, 'Burning debris starts falling from the pod'], [r.cordonS, `Ground cordon: ${cordonAt(r, r.cordonS)} m ${cordonAt(r, r.cordonS) > r.innerR ? 'around the fall zone' : 'responder perimeter'}, roads closed`], [r.arriveS, 'First fire trucks arrive'], [r.attackS, this.tdmg.elevatorsOut ? 'Firefighters reach the fire after climbing 1,776 steps with their gear' : 'Firefighters reach the fire by elevator and attack it'], [r.arriveS + 60, `Paramedics stage upwind; ${num(r.exposed)} people were still at the top when smoke reached head height`], [r.outS, 'Last person down']];
      kids = ([h('div', { class: 'sc-tiles' }, tile('fire size', st.Q >= 1000 ? (st.Q / 1000).toFixed(1) + ' MW' : Math.round(st.Q) + ' kW', st.Q > 1000), tile('still at the top', num(st.inPod), st.inPod > 0 && s > r.alarmS), tile('on stairs / in elevators', num(st.onStairs) + ' / ' + num(st.inCars)), tile('down safely', num(st.down) + ' of ' + num(r.people))),
        h('div', { class: 'dh' }, h('h2', {}, 'Incident report'), h('span', { class: 'quiet' }, 'from ignition')),
        h('ol', { class: 'sc-log' }, ...log.filter(([t]) => t != null).sort((a, b) => a[0]! - b[0]!).map(([t, txt]) => h('li', { class: t! <= s ? 'done' : '' }, h('time', {}, mmss(t!)), h('span', {}, txt)))),
        h('p', { class: 'quiet' }, `Falling glass at ${Math.round(this.wind.mps)} m/s wind: a ${worst.name} from ${this.tfire.level} m takes ${worst.t.toFixed(0)} s to fall, hits at ${Math.round(worst.vImpact * 3.6)} km/h and can land ${Math.round(worst.x)} m from the tower. ` + (r.glassS != null || r.debrisS != null ? `Glass or debris falls in this run, so the cordon grows to ${r.cordonR} m.` : `No windows fail in this run; if they did, the cordon would grow from ${r.innerR} m to ${r.cordonR} m.`) + ` Smoke ` + (fp ? `reaches street level ${(fp.from / 1000).toFixed(1)}–${(fp.to / 1000).toFixed(1)} km downwind (purple band: keep windows shut, stay indoors)` : 'stays aloft right now') + ` · wind from ${Math.round(this.wind.dir)}°, ${windAt(this.wind.mps, this.tfire.level).toFixed(0)} m/s at the pod.`),
        c ? h('p', { class: 'quiet' }, `Inside the cordon: about ${num(c.people)} people in ${c.exits} streets out` + (this.fx.walkers.length ? ` · clearing now: ${num(ev.out)} out, ${num(ev.inside)} inside.` : '; they are walked out when the cordon goes up.')) : null,
        h('ul', { class: 'sc-hot' }, ...HOSPITALS.map((x) => ({ ...x, km: Math.hypot(toX(x.lon) - TOWER.x, toZ(x.lat) - TOWER.z) / 1000 })).sort((a, b) => a.km - b.km).slice(0, 3).map((x) => h('li', {}, h('span', {}, x.name), h('b', {}, x.km.toFixed(1) + ' km · ~' + Math.max(3, Math.round(((x.km * 1.4) / 30) * 60)) + ' min by ambulance'))))] as (HTMLElement | null)[]).filter((x): x is HTMLElement => !!x);
    } else if (this.kind === 'snow' && this.snowH.length) {
      const x = this.snowH[Math.max(0, this.t)];
      if (this.t < 0 || !x) kids = [h('p', { class: 'quiet' }, 'Before the storm: dry roads, stopping distance at 50 km/h ' + Math.round(DRY_STOP_50) + ' m.')];
      else kids = [h('div', { class: 'sc-tiles' }, tile('snow on the ground', Math.round(x.pack) + ' cm'), tile('falling now', x.rate.toFixed(1) + ' cm/h'), tile('roof load', x.roofKPa.toFixed(2) + ' kPa', x.roofKPa > obcRoofDesignKPa), tile('stopping at 50 km/h', Math.round(x.cls.arterial.stop) + ' m', x.cls.arterial.stop > DRY_STOP_50 * 1.6)),
        h('table', { class: 'sc-cls' }, h('tbody', {}, h('tr', {}, h('th', {}, 'Road'), h('th', {}, 'Snow on it'), h('th', {}, 'Surface'), h('th', {}, 'Stop'), h('th', {}, 'Speed')), ...CLASSES.map((c) => { const v = x.cls[c]; return h('tr', { class: v.cover >= 15 ? 'hot' : '' }, h('td', {}, c[0].toUpperCase() + c.slice(1)), h('td', {}, v.cover.toFixed(0) + ' cm'), h('td', {}, v.surf + ' (μ ' + v.mu + ')'), h('td', {}, Math.round(v.stop) + ' m'), h('td', {}, Math.round(v.speed * 100) + ' %')); }))),
        this.brakeBox(x.cls.arterial.mu, x.cls.arterial.surf)];
    } else if (this.kind === 'power') {
      if (this.powerMode === 'evac') { const c = this.cmp?.e1, fx = this.fx, st = fx.evacStats, live = fx.walkers.length > 0;
        kids = c ? ([h('div', { class: 'sc-tiles' }, tile('people inside', num(c.people), true), tile('streets out', String(c.exits)), tile('time to clear (formula)', Math.round(c.minutes) + ' min', c.minutes > 30), tile('walk to the edge', Math.round(c.walkMin) + ' min')),
          h('div', { class: 'sc-run' }, h('button', { class: 'pri', onclick: () => this.startEvac() }, live ? 'Restart evacuation' : 'Start evacuation'),
            live ? h('span', {}, `T+${st.minutes.toFixed(1)} min · ${num(st.out)} out · ${num(st.inside)} inside · ${num(st.queued)} queueing at exits`) : h('span', { class: 'quiet' }, 'Walkers head for the nearest street out at crowd speed (SFPE) and queue at each exit\u2019s flow limit. 20× speed.')),
          live ? h('p', { class: 'quiet' }, `Each figure is ${st.peopleEach} people. ${fx.evacRunning ? '' : 'Everyone is out: simulated ' + st.minutes.toFixed(0) + ' min vs ' + Math.round(c.minutes) + ' min by formula.'}`) : null,
          h('ul', { class: 'sc-hot' }, ...c.hospitals.map((x: any) => h('li', {}, h('span', {}, x.name), h('b', {}, x.km.toFixed(1) + ' km · ' + Math.round(x.min) + ' min'))))] as (HTMLElement | null)[]).filter((x): x is HTMLElement => !!x) : []; }
      else { this.zc ??= countZone(this.ex, outageZone(this.outage)); const i = outageImpact(this.outage, this.em, this.zc, Math.max(0, this.t)), before = this.t < 0;
        kids = before ? [h('p', { class: 'quiet' }, `Before: ${num(this.zc.residents + this.zc.workers)} people live or work in this area, in ${num(this.zc.buildings)} buildings (${num(this.zc.tall)} of 20 m or more).`)] : [h('div', { class: 'sc-tiles' }, tile('people without power', num(i.peoplePowerless), i.peoplePowerless > 0), tile('signals dark', num(i.signalsDark), i.signalsDark > 0), tile('traffic speed', Math.round(i.speed * 100) + ' %', i.speed < 0.7), tile('subway', i.subway, i.subway !== 'Running')),
          h('p', { class: 'quiet' }, (i.elevatorPeople ? `About ${num(i.elevatorPeople)} people stuck in elevators. ` : '') + (i.hospitalsOnGen.length ? `On backup generators: ${i.hospitalsOnGen.join(', ')}.` : 'All hospitals on the grid.'))]; }
    }
    box.replaceChildren(...kids);
  }
}
export { HOSPITALS };
