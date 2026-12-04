import { toX, toZ } from '../../../shared/geo.ts';

/** CN Tower fire: an emergency-response model, not a model of how any attack would work.
 *  Every step is a published engineering correlation, run in 5-second steps:
 *  - fire growth: t-squared design fires (NFPA 72 / SFPE growth classes)
 *  - sprinkler activation: Alpert ceiling-jet temperature and velocity, heating a link with a response time index (RTI)
 *  - smoke filling the level: Zukoski plume entrainment into a descending smoke layer
 *  - evacuation: the tower's 6 outside elevators (58 s to the LookOut at 22 km/h) and its 1,776-step staircase
 *  - falling glass: drag + gravity + wind (power-law wind profile) from the pod, which sets the safety cordon
 *  - smoke outside: Briggs buoyant plume rise and urban dispersion widths, carried by the live wind
 *  Facts: cntower.ca (346 m LookOut, 58 s elevators at 22 km/h), Atlas Obscura (1,776 steps), CBC (no gas appliances),
 *  Yahoo/Toronto Fire Services (elevators are outside the shaft, on concrete, used to get firefighters up),
 *  Toronto Star / CP24 (Aug 16, 2017 antenna-mast fire about 480 m up, ~8 trucks, 30 responders). Assumptions are flagged. */

export const TOWER = { lon: -79.3871, lat: 43.6426, x: toX(-79.3871), z: toZ(43.6426), lookout: 346, restaurant: 351, skypod: 447, podR: 22 };
const G = 9.81, RHO = 1.2, CP = 1.0, T0 = 293;

export interface TowerFire { id: string; name: string; blurb: string; src: string; level: number; where: string; alpha: number; people: number; maxMW: number; glass: boolean }
export const TOWER_FIRES: TowerFire[] = [
  { id: 'kitchen', name: '360 Restaurant kitchen fire', where: '360 Restaurant', level: 351, alpha: 0.0469, people: 1000, maxMW: 8, glass: true,
    blurb: 'A fast-growing kitchen fire in the revolving restaurant on a busy afternoon (about 1,000 people at the top, an assumption). The tower has no gas appliances, so this is an electrical or cooking-oil fire.', src: 'CBC News (no gas appliances); NFPA 72 fast growth' },
  { id: 'antenna', name: 'Antenna mast fire (2017)', where: 'antenna mast', level: 480, alpha: 0.00293, people: 12, maxMW: 0.6, glass: false,
    blurb: 'Like Aug 16, 2017: smouldering cable insulation in the antenna mast about 480 m up, found around 4 a.m. Cleaning staff were cleared out; about 8 trucks and 30 responders; open by 8:30 a.m.', src: 'Toronto Star; CP24; Global News (Aug 2017)' },
  { id: 'major', name: 'Major incident at the pod', where: 'main pod', level: 346, alpha: 0.1876, people: 1400, maxMW: 15, glass: true,
    blurb: 'A large, very fast fire on the main observation level, whatever its cause, with windows failing. The model covers what responders face: fire, smoke, falling glass, getting people down, and the cordon on the ground.', src: 'NFPA 72 ultra-fast growth; window failure at a 300 °C hot layer' },
];

/** Damage the incident did, set by the user for the major-incident event: what responders find, not how it was caused. */
export interface TowerDamage { elevatorsOut: boolean; stairSmoke: boolean; roofFire: boolean }
export const NO_DAMAGE: TowerDamage = { elevatorsOut: false, stairSmoke: false, roofFire: false };
export interface TowerMeasures { sprinklers: boolean; elevators: boolean; cordon: boolean; [k: string]: boolean }
export const TOWER_MEASURES = [
  { id: 'sprinklers', name: 'Sprinklers work', on: true, what: 'Quick-response heads (RTI 50) open at 68 °C, then hold the fire at that size until firefighters arrive.' },
  { id: 'elevators', name: 'Evacuate by the outside elevators', on: true, what: 'The six elevators run outside the shaft on concrete, so they can keep carrying people down. Off: they are recalled and everyone walks the 1,776 steps.' },
  { id: 'cordon', name: 'Early cordon and road closures', on: true, what: 'Clear the falling-glass zone and close Bremner Blvd, Front St and the Gardiner ramps 3 minutes after the alarm, not after firefighters arrive.' },
];

// ── assumptions, in one place so they can be checked ──
export const ASSUME = {
  carCapacity: 16,        // people per elevator trip (assumption; the published figure is speed, not capacity)
  loadS: 60,              // loading + unloading per round trip (assumption)
  stairWidth: 0.8,        // effective stair width, m (SFPE: 1.1 m stair minus boundary layers)
  stairFlow: 1.01,        // SFPE specific flow on stairs at optimum density, persons/s per m of effective width
  stepsPerS: 1.6,         // descending pace without queueing (assumption; charity climbs up take 30-40 min)
  preMove: 120,           // s between alarm and people moving, staffed venue with PA (SFPE range 1-3 min)
  fsArrive: 384,          // s alarm to first truck: NFPA 1710 call processing + turnout + 4 min travel
  fsUp: 240,              // s for firefighters to ride up and set up an attack
  fsClimb: 2100,          // s to climb 1,776 steps with gear when the elevators are out (assumption; charity climbs unladen take 30-40 min)
  ceilingH: 3.5, floorA: 900, rSpr: 2.2, rti: 50, tAct: 68 + 273,
};

/** Alpert ceiling jet: gas temperature rise (K) and velocity (m/s) at radius r (m) under a ceiling H (m) above a fire of Q kW. */
export function ceilingJet(Q: number, H: number, r: number) {
  if (Q <= 0) return { dT: 0, U: 0 };
  const near = r / H <= 0.18, nearU = r / H <= 0.15;
  return { dT: near ? (16.9 * Q ** (2 / 3)) / H ** (5 / 3) : (5.38 * (Q / r) ** (2 / 3)) / H, U: nearU ? 0.96 * (Q / H) ** (1 / 3) : (0.195 * Q ** (1 / 3) * H ** 0.5) / r ** (5 / 6) };
}
/** Zukoski plume mass flow (kg/s) at height z above a fire with convective output Qc kW. */
export const plumeMass = (Qc: number, z: number) => 0.071 * Qc ** (1 / 3) * Math.max(0.1, z) ** (5 / 3) + 0.0018 * Qc;
/** Mean wind (m/s) at height z for a 10 m wind u10, urban power law (exponent 0.28). */
export const windAt = (u10: number, z: number) => u10 * (Math.max(2, z) / 10) ** 0.28;

/** One falling fragment, integrated with gravity and quadratic drag relative to the wind. Returns landing distance from the tower axis (m) and fall time (s). */
export function fallPath(h0: number, mass: number, area: number, cd: number, u10: number, out = 2, dt = 0.02) {
  let x = TOWER.podR, y = h0, vx = out, vy = 0, t = 0, dx = 0; const k = (0.5 * RHO * cd * area) / mass;
  while (y > 0 && t < 300) { const rx = vx - windAt(u10, y), sp = Math.hypot(rx, vy); vx += -k * sp * rx * dt; vy += (-G - k * sp * vy) * dt; x += vx * dt; y += vy * dt; t += dt; dx = x; }
  return { x: dx, t, vImpact: Math.hypot(vx, vy) };
}
/** Glass from the pod: small tempered fragments to large pieces of a pane. Worst case: falling downwind. */
export const GLASS = [{ name: 'tempered fragment', mass: 0.004, area: 2.5e-4, cd: 1.0 }, { name: 'shard', mass: 0.06, area: 0.0025, cd: 1.1 }, { name: 'piece of pane', mass: 2.4, area: 0.09, cd: 1.2 }];
/** Burning debris from a damaged pod: cladding panels and smaller burning pieces. */
export const DEBRIS = [{ name: 'cladding panel', mass: 25, area: 0.6, cd: 1.2 }, { name: 'burning fragment', mass: 1, area: 0.05, cd: 1.0 }];
export function glassCordon(level: number, u10: number, debris = false) {
  const paths = [...GLASS, ...(debris ? DEBRIS : [])].map((g) => ({ ...g, ...fallPath(level, g.mass, g.area, g.cd, u10) }));
  return { paths, radius: Math.max(150, Math.ceil((Math.max(...paths.map((p) => p.x)) * 1.5) / 25) * 25) };
}

/** Briggs plume from the fire's smoke leaving the tower: rise above the source at downwind distance x, and how far downwind it reaches street level. */
export function briggs(QcMW: number, u: number) { const F = 8.8 * Math.max(0.01, QcMW), xf = F < 55 ? 49 * F ** 0.625 : 119 * F ** 0.4; return { F, xf, rise: (x: number) => (1.6 * F ** (1 / 3) * Math.min(x, xf) ** (2 / 3)) / Math.max(1, u) }; }
const sigmaZ = (x: number) => 0.14 * x * (1 + 0.0003 * x) ** -0.5;   // Briggs urban, neutral (class D)
export const sigmaY = (x: number) => 0.16 * x * (1 + 0.0004 * x) ** -0.5;
export function smokeGround(H: number, QcMW: number, u: number) { const b = briggs(QcMW, u); for (let x = 50; x < 40000; x *= 1.05) if (sigmaZ(x) * 2.15 >= H + b.rise(x)) return x; return Infinity; }

export interface TowerStep { t: number; Q: number; Qroom: number; layer: number; jet: number; inPod: number; onStairs: number; inCars: number; down: number; untenable: boolean; glassBroken: boolean }
export interface TowerRun { steps: TowerStep[]; alarmS: number; sprinklerS: number | null; arriveS: number; attackS: number; outS: number | null; cordonS: number; innerR: number; untenableS: number | null; peakMW: number; glassS: number | null; debrisS: number | null; people: number; exposed: number; roofMW: number; cordonR: number; glass: ReturnType<typeof glassCordon>; smokeKm: number }

/** Run the incident for 90 minutes in 5 s steps. */
export function towerRun(f: TowerFire, m: TowerMeasures, people: number, u10: number, dmg: TowerDamage = NO_DAMAGE): TowerRun {
  const A = ASSUME, dt = 5, H = A.ceilingH, steps: TowerStep[] = [];
  let Q = 0, Tl = T0, layer = H, alarm: number | null = null, spr: number | null = null, untS: number | null = null, glassS: number | null = null, hold = 0, peak = 0;
  let inPod = people, stairsQ: number[] = [], inCars = 0, down = 0, nextTrip = 0, carsOut: { t: number; n: number }[] = [], outS: number | null = null;
  const arrive = () => (alarm ?? 0) + A.fsArrive, attack = () => arrive() + (dmg.elevatorsOut ? A.fsClimb : A.fsUp), cars = () => (m.elevators && !dmg.elevatorsOut ? 6 : 0), roofMW = dmg.roofFire ? 6 : 0; let exposed = 0, roofQ = 0;
  const occ = Math.min(f.level, TOWER.lookout), stairCap = A.stairFlow * A.stairWidth * (dmg.stairSmoke ? 0.5 : 1), descent = 1776 / A.stepsPerS, trip = (2 * occ) / 6.1 + A.loadS;   // people are on the pod levels even when the fire is in the mast
  for (let t = 0; t <= 5400; t += dt) {
    // fire: t-squared growth, held by sprinklers, limited by fuel/ventilation, then knocked down after firefighters start their attack
    const grow = f.alpha * t * t; if (spr == null) Q = Math.min(grow, f.maxMW * 1000); else Q = hold;
    if (alarm != null && t > attack()) Q *= Math.exp(-dt / 240);
    roofQ = roofMW * 1000 * Math.min(1, t / 60) * (alarm != null && t > attack() ? Math.exp(-(t - attack()) / 600) : 1);   // burning fuel on the roof: open-air pool fire, no sprinklers there
    peak = Math.max(peak, Q + roofQ);
    // sprinkler link heated by the ceiling jet
    const j = ceilingJet(Q, H, A.rSpr); const Tg = T0 + j.dT; if (m.sprinklers && spr == null && f.id !== 'antenna') { Tl += (Math.sqrt(j.U) / A.rti) * (Tg - Tl) * dt; if (Tl >= A.tAct) { spr = t; hold = Q; } }
    if (alarm == null && (j.dT > 13 || (f.id === 'antenna' && t > 600))) alarm = t;   // smoke detection: ~13 K rise in the ceiling jet (detector equivalent)
    // smoke layer descending in the fire level (Zukoski entrainment), vented once windows fail
    if (layer > 0.3) { const mdot = plumeMass(0.7 * Q, layer), rhoS = (RHO * T0) / Math.max(T0 + 1, T0 + j.dT * 0.5); layer = Math.max(0.3, layer - (mdot / (rhoS * A.floorA)) * dt); }
    if (untS == null && layer < 2 && f.id !== 'antenna') { untS = t; exposed = inPod; }
    if (glassS == null && f.glass && spr == null && T0 + j.dT > 573) glassS = t;   // windows fail near a 300 °C hot gas layer
    // people: start moving after the pre-movement time, by elevator (6 cars, round trips) and stairs (SFPE flow, then the descent)
    if (alarm != null && t >= alarm + A.preMove && inPod > 0) {
      const fsCars = t > arrive() ? 2 : 0, usable = Math.max(0, cars() - fsCars), wait = usable ? inPod / ((usable * A.carCapacity) / trip) : Infinity;
      const toStairs = wait > descent ? Math.min(inPod, stairCap * dt) : 0; inPod -= toStairs; stairsQ.push(...Array(Math.round(toStairs * 10)).fill(t + descent));   // take the stairs only when the elevator queue is longer than the walk down
      if (usable && t >= nextTrip) { const n = Math.min(inPod, usable * A.carCapacity); inPod -= n; inCars += n; carsOut.push({ t: t + trip / 2, n }); nextTrip = t + trip; }
    }
    carsOut = carsOut.filter((c) => (c.t <= t ? ((down += c.n), (inCars -= c.n), false) : true));
    const before = stairsQ.length; stairsQ = stairsQ.filter((x) => x > t); down += (before - stairsQ.length) / 10;
    const onStairs = stairsQ.length / 10;
    if (outS == null && people > 0 && inPod < 0.5 && onStairs < 0.5 && inCars < 0.5 && alarm != null) outS = t;
    steps.push({ t, Q: Q + roofQ, Qroom: Q, layer, jet: j.dT, inPod, onStairs, inCars, down, untenable: layer < 2, glassBroken: glassS != null && t >= glassS && t < attack() + 600 });
  }
  const glass = glassCordon(f.level, u10, dmg.roofFire), cordon = (alarm ?? 0) + (m.cordon ? 180 : A.fsArrive + 600);
  return { steps, alarmS: alarm ?? 0, sprinklerS: spr, arriveS: arrive(), attackS: attack(), outS, cordonS: cordon, untenableS: untS, peakMW: peak / 1000, glassS, debrisS: dmg.roofFire ? 60 : null, people, exposed: Math.round(exposed), roofMW, cordonR: glass.radius, innerR: f.glass ? 200 : 150, glass, smokeKm: smokeGround(f.level, (0.7 * peak) / 1000, windAt(u10, f.level)) / 1000 };
}
export const stepAt = (r: TowerRun, min: number) => r.steps[Math.max(0, Math.min(r.steps.length - 1, Math.round((min * 60) / 5)))];

/** Where the smoke reaches street level: from the touchdown distance out to where it has thinned to 30 % of its
 *  touchdown concentration (Gaussian plume with ground reflection, Briggs urban widths). Returns a downwind band (m). */
export function smokeFootprint(H: number, QcMW: number, u: number) {
  const b = briggs(QcMW, u), c = (x: number) => { const sy = sigmaY(x), sz = sigmaZ(x), he = H + b.rise(x); return (2 * Math.exp(-(he * he) / (2 * sz * sz))) / (Math.PI * u * sy * sz); };
  const x0 = smokeGround(H, QcMW, u); if (!isFinite(x0)) return null; let peak = 0, xp = x0; for (let x = x0; x < 40000; x *= 1.05) { const v = c(x); if (v > peak) { peak = v; xp = x; } }
  let x1 = xp; while (x1 < 40000 && c(x1) > peak * 0.3) x1 *= 1.05; return { from: x0, peakAt: xp, to: x1, width: (x: number) => 2.15 * sigmaY(x) };
}

/** Cordon radius at time s: none before it goes up, a 200 m responder perimeter, widened to the glass-fall distance once windows fail. */
const fallS = (r: TowerRun) => Math.min(r.glassS ?? Infinity, r.debrisS ?? Infinity);
export const cordonAt = (r: TowerRun, s: number) => (s < r.cordonS ? 0 : s >= fallS(r) ? r.cordonR : r.innerR);
export const finalCordon = (r: TowerRun) => (isFinite(fallS(r)) ? r.cordonR : r.innerR);
