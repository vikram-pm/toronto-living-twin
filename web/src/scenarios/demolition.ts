import { toX, toZ } from '../../../shared/geo.ts';
import { sigmaY } from './tower.ts';

/** Planned demolition of a FICTIONAL 40-storey office tower on the rail corridor west of Spadina: how a building comes
 *  down and what the city has to manage around it. Not a model of any real building.
 *  - collapse: the upper block falls and crushes the floors below, resisted by them: net acceleration g·(1-ρ)
 *  - energy: mass from floor area × typical floor weight, released over half the height
 *  - rubble: concrete volume × bulking factor, piled over the footprint and a spread margin
 *  - dust: a ground-hugging surge spreading out like a gravity current, then a puff carried by the live wind
 *    with Briggs urban dispersion widths
 *  - exclusion zone: a rule of thumb used in planning, 1.5 × height (assumption) */
export const DEMO = { name: 'Fictional 40-storey office tower', lon: -79.3985, lat: 43.6418, x: toX(-79.3985), z: toZ(43.6418), H: 150, w: 40, d: 30, floors: 40 };
const G = 9.81;
export const DEMO_ASSUME = { resist: 0.55, floorTperM2: 1.0, concrete: 2400, bulking: 1.6, spread: 15, surgeR: 1.6, surgeTau: 18, exclusion: 1.5 };

export interface DemoMeasures { mist: boolean; wide: boolean; indoors: boolean; [k: string]: boolean }
export const DEMO_MEASURES = [
  { id: 'mist', name: 'Water misting and wetted rubble', on: true, what: 'Misting cannons on the edge of the site knock dust down; modelled as a 35 % smaller dust surge and cloud (assumption).' },
  { id: 'wide', name: 'Exclusion zone at 2 × height', on: false, what: 'Clear and close everything within 300 m instead of 225 m.' },
  { id: 'indoors', name: 'Windows-shut advisory downwind', on: true, what: 'Tell people downwind to stay inside with windows shut until the dust has passed.' },
];
export const DEMO_EVENT = { id: 'tower40', name: 'Fictional 40-storey tower', blurb: 'A planned implosion of a fictional 150 m office tower on the rail corridor west of Spadina, on a Sunday morning with the area cleared. Shows how fast it comes down, the rubble, the dust and the zone the city must close.', src: 'Generic engineering estimates; not a real building' };

export function demolition(u10: number, m: DemoMeasures = { mist: false, wide: false, indoors: false }) {
  const A = DEMO_ASSUME, D = DEMO, a = G * (1 - A.resist), T = Math.sqrt((2 * D.H) / a), vImpact = a * T;
  const mass = D.floors * D.w * D.d * A.floorTperM2 * 1000, energyGJ = (mass * G * D.H) / 2 / 1e9;
  const rubbleM3 = (mass / A.concrete) * A.bulking, pileArea = (D.w + 2 * A.spread) * (D.d + 2 * A.spread), pileMean = rubbleM3 / pileArea;
  const surgeMax = A.surgeR * D.H * (m.mist ? 0.65 : 1), exclusion = Math.round(((m.wide ? 2 : A.exclusion) * D.H) / 25) * 25;
  return {
    T, vImpact, mass, energyGJ, rubbleM3, pileMean, pilePeak: pileMean * 2, surgeMax, exclusion,
    /** Height still standing at time t (s). */
    standing: (t: number) => (t <= 0 ? D.H : Math.max(0, D.H - 0.5 * a * t * t)),
    /** Radius of the ground dust surge at time t (s). */
    surge: (t: number) => (t <= 0 ? 0 : surgeMax * (1 - Math.exp(-Math.max(0, t - T * 0.6) / A.surgeTau))),
    /** Centre of the drifting dust cloud downwind (m) and its half-width, at time t (s). */
    drift: (t: number) => { const x = Math.max(0, t - 40) * u10; return { x, w: Math.max(surgeMax, 2.15 * sigmaY(Math.max(1, x))) }; },
  };
}
export type Demo = ReturnType<typeof demolition>;
