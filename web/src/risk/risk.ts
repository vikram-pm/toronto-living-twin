import * as THREE from 'three';
import type { Engine } from '../engine/engine.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { BOUNDS } from '../../../shared/model.ts';
import { h } from '../ui/dom.ts';
import { LOANS, RIVERS, SCENARIOS, type Loan, type ScenarioId } from './portfolio.ts';

type Zone = 'Don' | 'Humber' | 'Lake';
interface Row { l: Loan; x: number; z: number; ground: number; zone: Zone | null; depth: number }

const money = (v: number) => (v <= 0 ? '$0' : v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(v >= 1e8 ? 0 : 1) + 'M' : '$' + Math.round(v / 1e3) + 'K');
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0) + '%';
const segDist = (px: number, pz: number, ax: number, az: number, bx: number, bz: number) => {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz, t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L)) : 0;
  return Math.hypot(px - ax - t * dx, pz - az - t * dz);
};
const RIV = RIVERS.map((r) => ({ name: r.name, half: r.half, pts: r.line.map(([la, lo]) => [toX(lo), toZ(la)] as const), blobs: r.blobs.map(([la, lo, rad]) => [toX(lo), toZ(la), rad] as const) }));
function riverAt(x: number, z: number): 'Don' | 'Humber' | null {
  for (const r of RIV) {
    for (const [bx, bz, rad] of r.blobs) if (Math.hypot(x - bx, z - bz) < rad) return r.name;
    for (let i = 1; i < r.pts.length; i++) if (segDist(x, z, r.pts[i - 1][0], r.pts[i - 1][1], r.pts[i][0], r.pts[i][1]) < r.half) return r.name;
  }
  return null;
}

/** Climate-risk collateral twin: a sample mortgage book on the city, flood scenarios drawn on the real terrain,
 *  and a question box over the portfolio. Everything here is computed in the browser. */
export class ClimateRisk {
  scenario: ScenarioId = 'record'; on = false; private opened = false; query = ''; answer = ''; picked: string | null = null; hover: string | null = null;
  private rows: Row[] = []; private match: Set<string> | null = null; private drawer: HTMLElement | null = null; private builtFor = '';
  private group = new THREE.Group(); private sheet: THREE.Mesh; private pins: THREE.InstancedMesh; private heads: THREE.InstancedMesh;
  private col = new THREE.Color(); private m4 = new THREE.Matrix4(); private v = new THREE.Vector3();
  constructor(private en: Engine, private lakeNow: () => number | null) {
    this.sheet = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0x3f8fd0, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
    this.sheet.renderOrder = 30; this.sheet.frustumCulled = false;
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 10); cyl.translate(0, 0.5, 0);
    this.pins = new THREE.InstancedMesh(cyl, new THREE.MeshBasicMaterial({ color: 0xffffff }), LOANS.length);
    this.heads = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }), LOANS.length);
    for (const m of [this.pins, this.heads]) { m.frustumCulled = false; m.renderOrder = 31; }
    this.group.add(this.sheet, this.pins, this.heads); this.group.visible = false; en.scene.add(this.group);
    en.onFrame.push(() => this.frame());
  }
  /** Water level above the lake's mean that the renderer should show, or null for the live gauge. */
  get lakeOverride(): number | null { if (!this.on) return null; const s = SCENARIOS.find((x) => x.id === this.scenario)!; return s.lake; }
  private level() { const s = SCENARIOS.find((x) => x.id === this.scenario)!; return { s, lake: s.lake ?? this.lakeNow() ?? 0 }; }

  /** Classify every loan and rebuild the flood sheet for the current scenario. */
  private compute() {
    const { s, lake } = this.level(), city = this.en.city, top = lake + s.wave;
    this.rows = LOANS.map((l) => {
      const x = toX(l.lon), z = toZ(l.lat), ground = city.height(x, z), riv = s.rivers ? riverAt(x, z) : null, wet = ground < top;
      const zone: Zone | null = riv ?? (wet ? 'Lake' : null);
      return { l, x, z, ground, zone, depth: zone === 'Lake' ? Math.max(0.1, top - ground) : riv ? 0.9 : 0 };
    });
    const key = this.scenario + ':' + top.toFixed(2) + ':' + city.hasShore; if (key === this.builtFor) return; this.builtFor = key;
    const C = 30, x0 = toX(-79.52), x1 = toX(BOUNDS.east), z0 = toZ(43.74), z1 = toZ(43.58), P: number[] = [];   // flood study area: Toronto core
    if (city.hasShore) for (let x = x0; x < x1; x += C) for (let z = z0; z < z1; z += C) {
      const cx = x + C / 2, cz = z + C / 2; if (city.isLake(cx, cz)) continue;
      const g = city.height(cx, cz), riv = s.rivers && riverAt(cx, cz), lk = g < top; if (!riv && !lk) continue;
      const y = (xx: number, zz: number) => (lk ? Math.max(top, riv ? city.height(xx, zz) + 0.9 : 0) : city.height(xx, zz) + 0.9);
      const a = [x, y(x, z), z], b = [x + C, y(x + C, z), z], c = [x + C, y(x + C, z + C), z + C], d = [x, y(x, z + C), z + C];
      P.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); this.sheet.geometry.dispose(); this.sheet.geometry = g;
  }
  private frame() {
    this.group.visible = this.on; if (!this.on) return;
    if (!this.builtFor.endsWith(':true') && this.en.city.hasShore) { this.builtFor = ''; this.compute(); if (this.drawer && !this.drawer.hidden) this.render(this.drawer); }
    const s = Math.max(1, Math.min(9, this.en.mpp / 1.6)), r = 3.2 * s, hgt = 55 * Math.min(3, s), hr = 9 * s;
    this.rows.forEach((w, i) => {
      const dim = this.match && !this.match.has(w.l.id), sel = this.picked === w.l.id || this.hover === w.l.id;
      this.col.set(dim ? 0x5d636b : w.zone ? 0xe5533d : 0x5fbf7f); if (sel) this.col.set(0xffd27a);
      this.m4.makeScale(r, hgt, r).setPosition(w.x, w.ground, w.z); this.pins.setMatrixAt(i, this.m4); this.pins.setColorAt(i, this.col);
      this.m4.makeScale(hr * (sel ? 1.35 : 1), hr * (sel ? 1.35 : 1), hr * (sel ? 1.35 : 1)).setPosition(w.x, w.ground + hgt + hr * 0.6, w.z); this.heads.setMatrixAt(i, this.m4); this.heads.setColorAt(i, this.col);
    });
    for (const m of [this.pins, this.heads]) { m.count = this.rows.length; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }
  /** Screen-space pick of a loan pin; returns its id. */
  pick(px: number, py: number, w: number, hh: number): string | null {
    if (!this.on) return null; let best: string | null = null, bd = 18;
    const s = Math.max(1, Math.min(9, this.en.mpp / 1.6)), hgt = 55 * Math.min(3, s);
    for (const r of this.rows) {
      this.v.set(r.x, r.ground + hgt, r.z).project(this.en.rig.cam); if (this.v.z > 1) continue;
      const d = Math.hypot((this.v.x * 0.5 + 0.5) * w - px, (-this.v.y * 0.5 + 0.5) * hh - py); if (d < bd) { bd = d; best = r.l.id; }
    }
    return best;
  }
  label(id: string) { const r = this.rows.find((x) => x.l.id === id); return r ? `${r.l.name} · ${money(r.l.loan)}${r.zone ? ' · flood-exposed' : ''}` : ''; }
  select(id: string, fly = true) {
    this.picked = id; const r = this.rows.find((x) => x.l.id === id);
    if (r && fly) this.en.rig.flyTo({ x: r.x, z: r.z, dist: 1300, tilt: 38 });
    if (this.drawer && !this.drawer.hidden) this.render(this.drawer);
  }
  setScenario(id: ScenarioId) { this.scenario = id; this.compute(); if (this.query) this.ask(this.query, false); this.render(this.drawer!); }

  /** Plain-language questions over the book. Rule-based: it parses the question, it does not guess. */
  ask(q: string, rerender = true) {
    this.query = q; const t = q.toLowerCase().trim(); if (!t) { this.match = null; this.answer = ''; if (rerender && this.drawer) this.render(this.drawer); return; }
    let list = this.rows.slice(); const notes: string[] = [];
    const exposedQ = /flood|expos|risk|under ?water|wet|danger|vulnerab/.test(t);
    const area: Zone | null = /humber|swansea|old mill|park lawn/.test(t) ? 'Humber' : /\bdon\b|port lands|west don|distillery|canary|corktown|bayview/.test(t) ? 'Don' : /lake|waterfront|shore|island|harbour|harbor|queens quay|ontario place/.test(t) ? 'Lake' : null;
    if (exposedQ || area) list = list.filter((r) => r.zone);
    if (area) { list = list.filter((r) => r.zone === area); notes.push(area === 'Lake' ? 'on the waterfront' : 'by the ' + area); }
    const amt = /(over|above|more than|greater than|>|at least)\s*\$?\s*(\d+(?:\.\d+)?)\s*(b|bn|billion|m|mm|million|k|thousand)?/.exec(t);
    if (amt) { const n = +amt[2] * (/^b/.test(amt[3] ?? '') ? 1e9 : /^k|^th/.test(amt[3] ?? '') ? 1e3 : 1e6); list = list.filter((r) => r.l.loan > n); notes.push('over ' + money(n)); }
    const ltv = /ltv\D{0,12}(\d{2})/.exec(t); if (ltv) { list = list.filter((r) => r.l.loan / r.l.value > +ltv[1] / 100); notes.push(`LTV above ${ltv[1]}%`); }
    const ty = (['condo', 'office', 'retail', 'rental', 'industrial', 'mixed'] as const).find((k) => t.includes(k));
    if (ty) { list = list.filter((r) => r.l.type.toLowerCase().startsWith(ty)); notes.push(ty === 'mixed' ? 'mixed use' : ty + (ty.endsWith('l') && ty !== 'retail' ? 's' : '')); }
    list.sort((a, b) => b.l.loan - a.l.loan);
    if (/largest|biggest|top|worst/.test(t)) list = list.slice(0, 5);
    const { s } = this.level(), sum = list.reduce((a, r) => a + r.l.loan, 0), book = this.rows.reduce((a, r) => a + r.l.loan, 0);
    const by = (z: Zone) => list.filter((r) => r.zone === z).length;
    if (!list.length) this.answer = exposedQ || area ? `None under "${s.name}". ${this.scenario === 'today' ? 'Today the lake is below the shoreline — try the 2019 record or the 100-year storm.' : 'Try another scenario or widen the question.'}` : 'No loans match that question.';
    else if (exposedQ || area) this.answer = `${list.length} loan${list.length > 1 ? 's' : ''} worth ${money(sum)} (${pct(sum, book)} of the book) sit in flood-exposed buildings${notes.length ? ' ' + notes.join(', ') : ''} under "${s.name}"` + (area ? '.' : `: ${[['Don', by('Don')], ['Humber', by('Humber')], ['waterfront', by('Lake')]].filter(([, n]) => n).map(([k, n]) => `${n} ${k === 'waterfront' ? 'on the' : 'by the'} ${k}`).join(', ')}.`);
    else this.answer = `${list.length} loan${list.length > 1 ? 's' : ''} worth ${money(sum)}${notes.length ? ' — ' + notes.join(', ') : ''}; ${list.filter((r) => r.zone).length} of them flood-exposed under "${s.name}".`;
    this.match = new Set(list.map((r) => r.l.id));
    if (rerender && this.drawer) this.render(this.drawer);
  }

  render(d: HTMLElement) {
    this.drawer = d; if (!this.opened) { this.opened = true; this.on = true; } this.compute();
    const { s, lake } = this.level(), book = this.rows.reduce((a, r) => a + r.l.loan, 0), exp = this.rows.filter((r) => r.zone), ex = exp.reduce((a, r) => a + r.l.loan, 0);
    const zones: Zone[] = ['Don', 'Humber', 'Lake'], zsum = (z: Zone) => exp.filter((r) => r.zone === z).reduce((a, r) => a + r.l.loan, 0);
    const list = (this.match ? this.rows.filter((r) => this.match!.has(r.l.id)) : exp).sort((a, b) => b.l.loan - a.l.loan);
    const sel = this.rows.find((r) => r.l.id === this.picked);
    const input = h('input', { type: 'search', placeholder: 'Ask: which loans sit in flood-exposed buildings?', value: this.query, 'aria-label': 'Ask the portfolio', onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') this.ask((e.target as HTMLInputElement).value); } });
    const live = this.lakeNow();
    d.replaceChildren(...([
      h('div', { class: 'dh' }, h('h2', {}, 'Which loans would flood?'), h('button', { onclick: () => { this.on = !this.on; this.render(d); } }, this.on ? 'Hide on map' : 'Show on map')),
      h('p', { class: 'quiet' }, `Sample mortgage book · ${LOANS.length} properties · ${money(book)}`),
      h('div', { class: 'chips rk-sc', role: 'group', 'aria-label': 'Flood scenario' }, ...SCENARIOS.map((x) => h('button', { class: x.id === this.scenario ? 'on' : '', 'aria-pressed': String(x.id === this.scenario), onclick: () => this.setScenario(x.id) }, x.name))),
      h('p', { class: 'rk-blurb' }, s.blurb, s.lake == null && live != null ? ` Now ${live >= 0 ? '+' : ''}${live.toFixed(2)} m vs. the long-term mean.` : ` Water at +${lake.toFixed(2)} m.`),
      h('div', { class: 'rk-big' + (ex ? ' hot' : '') }, money(ex), h('em', {}, 'exposed')),
      h('p', { class: 'rk-sub' }, `${pct(ex, book)} of the book · ${exp.length} of ${LOANS.length} properties`),
      h('div', { class: 'rk-bar' }, h('i', { style: `width:${Math.min(100, (ex / book) * 100)}%` })),
      h('ul', { class: 'rk-z' }, ...zones.map((z) => h('li', {}, h('span', {}, z === 'Lake' ? 'Waterfront & Islands' : z + ' River'), h('b', {}, money(zsum(z)))))),
      h('div', { class: 'dh' }, h('h2', {}, 'Ask the portfolio')),
      h('div', { class: 'rk-q' }, input, h('button', { class: 'pri', onclick: () => this.ask(input.value) }, 'Ask')),
      h('div', { class: 'chips rk-sug' }, ...['Which loans sit in flood-exposed buildings?', 'Exposed loans over $100M', 'Humber exposure', 'Exposed condos with LTV over 65'].map((q) => h('button', { onclick: () => { input.value = q; this.ask(q); } }, q))),
      this.answer ? h('p', { class: 'rk-ans' }, this.answer, ' ', h('button', { class: 'lk', onclick: () => { this.query = ''; this.answer = ''; this.match = null; this.render(d); } }, 'Clear')) : null,
      sel ? h('section', { class: 'rk-sel' }, h('p', { class: 'kick' }, sel.l.hood + ' · ' + sel.l.type), h('h3', {}, sel.l.name),
        h('dl', {}, ...([['Loan', money(sel.l.loan)], ['Property value', money(sel.l.value)], ['Loan-to-value', Math.round((sel.l.loan / sel.l.value) * 100) + '%'], ['Ground', sel.ground.toFixed(1) + ' m above the lake'], ['Flood status', sel.zone ? (sel.zone === 'Lake' ? `Lake flooding, ~${sel.depth.toFixed(1)} m` : `${sel.zone} River floodplain`) : 'Dry in this scenario']] as const).map(([k, v]) => h('div', { class: 'row' }, h('dt', {}, k), h('dd', { class: k === 'Flood status' && sel.zone ? 'bad' : '' }, v)))),
        h('p', { class: 'note' }, 'Across scenarios: ' + SCENARIOS.map((x) => `${x.name} ${this.statusIn(sel, x.id)}`).join(' · '))) : null,
      h('div', { class: 'dh' }, h('h2', {}, this.match ? 'Answer' : 'Exposed loans'), h('span', { class: 'quiet' }, String(list.length))),
      list.length ? h('ol', { class: 'rk-list' }, ...list.slice(0, 40).map((r) => h('li', {}, h('button', { class: r.l.id === this.picked ? 'on' : '', onclick: () => this.select(r.l.id) }, h('i', { class: r.zone ? 'hot' : '' }), h('span', {}, r.l.name, h('em', {}, `${r.l.hood} · ${r.zone ? (r.zone === 'Lake' ? 'waterfront' : r.zone) : 'dry'}`)), h('b', {}, money(r.l.loan)))))) : h('p', { class: 'quiet' }, this.scenario === 'today' ? 'Nothing flooded at today\'s lake level. Switch scenario to stress the book.' : 'No loans in this list.'),
      h('ul', { class: 'rk-leg' }, h('li', { class: 'a' }, 'Flood-exposed'), h('li', { class: 'b' }, 'Dry'), h('li', { class: 'c' }, 'Flood water')),
      h('p', { class: 'note' }, 'Loans are fictional. Flood areas are illustrative: lake flooding uses the terrain against the scenario\'s water level; river floodplains are simplified corridors, not TRCA regulatory mapping, and ignore flood protection works.'),
    ] as (HTMLElement | null)[]).filter((x): x is HTMLElement => !!x));
  }
  private statusIn(r: Row, id: ScenarioId) {
    const s = SCENARIOS.find((x) => x.id === id)!, top = (s.lake ?? this.lakeNow() ?? 0) + s.wave;
    return (s.rivers && riverAt(r.x, r.z)) || r.ground < top ? 'wet' : 'dry';
  }
}
