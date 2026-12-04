/** Physics and engineering formulas behind the disaster scenarios. Pure functions, SI units, each with its source.
 *  Kept free of three.js so they can be unit-tested and reused (tests/scenario-physics.test.ts). */

export const G = 9.81;

// ── Rain and runoff ──────────────────────────────────────────────────────────────────────────
/** SCS Curve Number runoff depth (mm) for rainfall P (mm). USDA NRCS TR-55: S = 25400/CN − 254, Ia = 0.2 S. */
export function scsRunoff(P: number, CN: number): number {
  const S = 25400 / CN - 254, Ia = 0.2 * S; return P <= Ia ? 0 : (P - Ia) ** 2 / (P - Ia + S);
}
/** Antecedent moisture: wet soils (AMC III, as before Hurricane Hazel) raise the curve number. Chow, Maidment & Mays (1988). */
export const wetCN = (cn2: number) => (23 * cn2) / (10 + 0.13 * cn2);
/** Area-weighted curve number for a cell with impervious fraction f (roofs and pavement CN 98, urban open space CN 74). */
export const urbanCN = (f: number) => 98 * f + 74 * (1 - f);

/** Rational method peak flow (m³/s): Q = 0.278 C i A, i in mm/h over the time of concentration, A in km². */
export const rationalQ = (C: number, iMmH: number, areaKm2: number) => 0.278 * C * iMmH * areaKm2;
/** Normal depth (m) of a wide channel from Manning's equation: h = (Q n / (B √S))^(3/5). */
export const manningDepth = (Q: number, B: number, slope: number, n: number) => ((Q * n) / (B * Math.sqrt(slope))) ** 0.6;

/** Share of a building's value lost at a flood depth (m) above its ground floor. Generic depth-damage curve after USACE (2003) and
 *  the Canadian flood damage estimation guidelines: losses rise steeply in the first metre and level off above two storeys. */
export function depthDamage(d: number): number {
  if (d <= 0.05) return 0; const P = [[0, 0], [0.3, 0.15], [0.6, 0.25], [1, 0.35], [2, 0.5], [3, 0.6], [5, 0.7]];
  for (let i = 1; i < P.length; i++) if (d <= P[i][0]) { const [a, fa] = P[i - 1], [b, fb] = P[i]; return fa + ((d - a) / (b - a)) * (fb - fa); }
  return 0.7;
}
/** Water a car can float in: about 30 cm moves a car, 60 cm floats most vehicles (Environment and Climate Change Canada guidance). */
export const carFloats = (d: number) => d >= 0.3;

// ── Snow and ice ─────────────────────────────────────────────────────────────────────────────
/** Snowpack density (kg/m³): fresh snow about 100, settling toward about 300 over several days (Wilkinson-type compaction). */
export const snowDensity = (ageH: number) => 300 - 200 * Math.exp(-ageH / 60);
/** Snow load on a flat roof (kPa) from depth (m) and density (kg/m³). */
export const roofLoadKPa = (depthM: number, rho: number) => (depthM * rho * G) / 1000;
/** Ontario Building Code design roof snow load for Toronto, a flat roof of ordinary importance: S = Is (Ss Cb Cw Cs Ca + Sr),
 *  with Toronto's Ss = 0.9 kPa and Sr = 0.4 kPa (OBC SB-1) and Cb = 0.8. ≈ 1.12 kPa. Structures carry a safety margin above this. */
export const obcRoofDesignKPa = 1 * (0.9 * 0.8 * 1 * 1 * 1 + 0.4);

/** Tyre-road friction coefficients by surface (typical values used in collision reconstruction). */
export const MU = { dry: 0.7, wet: 0.5, slush: 0.3, packed: 0.2, ice: 0.1 } as const;
export type Surface = keyof typeof MU;
/** Stopping distance (m) from speed (km/h): reaction distance plus braking v²/(2 μ g), 1.5 s perception-reaction (TAC). */
export const stoppingDistance = (kmh: number, mu: number, reactS = 1.5) => { const v = kmh / 3.6; return v * reactS + (v * v) / (2 * mu * G); };
/** Road surface from snow left on it (cm) and whether it was salted or brined. */
export function surface(cm: number, salted: boolean, tempC: number): Surface {
  if (cm < 0.5) return salted || tempC > 1 ? 'wet' : tempC < -2 ? 'ice' : 'wet';
  if (cm < 3) return salted ? 'slush' : 'packed';
  return salted ? 'slush' : 'packed';
}

// ── Crowds and traffic ───────────────────────────────────────────────────────────────────────
/** Pedestrian flow through an exit or along a street: about 1.3 persons per metre of clear width per second (SFPE Handbook). */
export const PED_FLOW = 1.3;
/** Unhurried urban walking speed (m/s). */
export const WALK = 1.2;
/** Time (s) to move N people out of an area through a total clear width (m) after walking a distance (m). */
export const egressTime = (people: number, widthM: number, distM: number) => distM / WALK + people / (PED_FLOW * Math.max(1, widthM));
/** A dark signal works as an all-way stop: its capacity falls to roughly 40–50 % of a signalized intersection (Highway Capacity Manual). */
export const DARK_SIGNAL_CAPACITY = 0.45;
