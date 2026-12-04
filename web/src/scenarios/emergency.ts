import { toX, toZ } from '../../../shared/geo.ts';
import { DARK_SIGNAL_CAPACITY, egressTime, WALK } from './physics.ts';
import { cellXZ, RESIDENT_M2, WORKER_M2, type Exposure } from './exposure.ts';

/** Power failure and major-emergency response. Consequence and response only: who loses power, which signals go dark,
 *  who is stuck, how long an area takes to clear, where the hospitals are. It does not model the cause of an emergency. */

export interface Outage { id: string; name: string; year: string; blurb: string; lat: number; lon: number; radiusM: number; startHour: number; restoreH: [number, number][]; subwayBackH: number; heat: boolean; src: string }
export const OUTAGES: Outage[] = [
  { id: 'nb2003', name: 'Northeast blackout', year: '2003', lat: 43.70, lon: -79.40, radiusM: 30000, startHour: 16.2, heat: true, subwayBackH: 64, src: 'TTC Coupler (Sept 2003); Canadian Encyclopedia; CTV News',
    restoreH: [[0, 0], [6, 0.05], [12, 0.35], [18, 0.7], [30, 0.95], [48, 1]],
    blurb: 'All of Toronto lost power at 4:13 pm on Aug 14, 2003. All 1,773 traffic signals went dark and the subway stayed shut until full power returned; most customers had power back the next day.' },
  { id: 'west', name: 'Transformer station fire, west end', year: 'modelled', lat: 43.665, lon: -79.47, radiusM: 4500, startHour: 16.75, heat: true, subwayBackH: 2.75, src: 'CBC News',
    restoreH: [[0, 0], [1, 0.3], [2, 0.7], [3.3, 0.995], [6, 1]],
    blurb: 'Modelled on the transformer-station fire that cut 240,000 Toronto Hydro customers on an extreme-heat afternoon (34 °C). Power was back for all but 1,300 households in about three hours; shuttle buses replaced the subway meanwhile.' },
];

export interface EmMeasures { police: boolean; signalBackup: boolean; shuttles: boolean; priority: boolean; elevators: boolean; cooling: boolean }
export const EM_MEASURES: { id: keyof EmMeasures; name: string; what: string; on: boolean }[] = [
  { id: 'police', name: 'Officers at major intersections', what: 'Police and traffic agents direct the busiest dark intersections: they move far more traffic than an all-way stop.', on: false },
  { id: 'signalBackup', name: 'Battery backup for key signals', what: 'Uninterruptible power at the 200 busiest intersections keeps their signals running for several hours.', on: false },
  { id: 'shuttles', name: 'TTC shuttle buses', what: 'Buses replace the stopped subway, as TTC did in 2003: most trips still get made, slowly.', on: false },
  { id: 'priority', name: 'Restore critical sites first', what: 'Hospitals, water pumping and transit power come back first: they are restored in about half the time.', on: false },
  { id: 'elevators', name: 'Elevator rescue priority', what: 'Toronto Fire works a list of towers with people stuck in elevators, highest first.', on: false },
  { id: 'cooling', name: 'Cooling and warming centres', what: 'Open centres with backup power for seniors and people who rely on powered medical devices.', on: false },
];

/** Major hospitals, approximate positions. On backup generators while their area is dark. */
export const HOSPITALS = [
  { name: 'Toronto General', lat: 43.6593, lon: -79.3884 }, { name: 'Mount Sinai', lat: 43.6577, lon: -79.3904 }, { name: 'SickKids', lat: 43.6574, lon: -79.3876 },
  { name: "St. Michael's", lat: 43.6534, lon: -79.3778 }, { name: 'Toronto Western', lat: 43.6536, lon: -79.4054 }, { name: "St. Joseph's", lat: 43.6403, lon: -79.4503 },
  { name: 'Sunnybrook', lat: 43.7223, lon: -79.3767 }, { name: 'Michael Garron', lat: 43.6898, lon: -79.3247 }, { name: 'North York General', lat: 43.7697, lon: -79.3634 },
  { name: 'Humber River Health', lat: 43.7237, lon: -79.4885 }, { name: 'Scarborough General', lat: 43.7563, lon: -79.2464 },
];
const SIGNALS_2003 = 1773;   // all of Toronto's traffic signals in 2003 (Canadian Encyclopedia)

export interface Zone { x: number; z: number; r: number }
export const outageZone = (o: Outage): Zone => ({ x: toX(o.lon), z: toZ(o.lat), r: o.radiusM });
/** Share of customers back on at hour t of an outage (interpolated restoration curve). */
export function restored(o: Outage, t: number, m: EmMeasures, critical = false) {
  const k = critical && m.priority ? 2 : 1, tt = t * k, c = o.restoreH; if (tt <= 0) return 0;
  for (let i = 1; i < c.length; i++) if (tt <= c[i][0]) { const [a, fa] = c[i - 1], [b, fb] = c[i]; return fa + ((tt - a) / (b - a)) * (fb - fa); } return 1;
}
/** Speed of traffic inside a dark area, relative to normal: an all-way stop at every signal unless directed or backed up. */
export const darkSpeed = (m: EmMeasures) => Math.min(1, DARK_SIGNAL_CAPACITY + (m.police ? 0.25 : 0) + (m.signalBackup ? 0.1 : 0));

export interface ZoneCount { buildings: number; tall: number; residents: number; workers: number; floor: number; cityFloor: number }
export function countZone(e: Exposure | null, z: Zone): ZoneCount {
  const out: ZoneCount = { buildings: 0, tall: 0, residents: 0, workers: 0, floor: 0, cityFloor: 0 }; if (!e) return out;
  for (let i = 0; i < e.w * e.h; i++) {
    if (!e.buildings[i]) continue; out.cityFloor += e.floor[i]; const [x, zz] = cellXZ(e, i); if ((x - z.x) ** 2 + (zz - z.z) ** 2 > z.r * z.r) continue;
    out.buildings += e.buildings[i]; out.tall += e.tall[i]; out.floor += e.floor[i]; out.residents += e.resFloor[i] / RESIDENT_M2; out.workers += (e.floor[i] - e.resFloor[i]) / WORKER_M2;
  }
  return out;
}
export interface OutageImpact { peoplePowerless: number; signalsDark: number; tallDark: number; elevatorPeople: number; hospitalsOnGen: string[]; speed: number; subway: string; vulnerable: number }
export function outageImpact(o: Outage, m: EmMeasures, zc: ZoneCount, t: number): OutageImpact {
  const on = 1 - restored(o, t, m), day = (o.startHour + t) % 24 > 7 && (o.startHour + t) % 24 < 19, people = (zc.residents + (day ? zc.workers * 0.8 : zc.workers * 0.1)) * on;
  const signals = SIGNALS_2003 * Math.min(1, zc.floor / Math.max(1, zc.cityFloor)) * on * (m.signalBackup ? (t < 6 ? 0.85 : 1) : 1);
  // elevators: about 2 cars per tower, ~40 % carrying someone at the moment power fails (average 3 riders) — first hour only
  const stuck = t < 1.5 ? zc.tall * 2 * 0.4 * 3 * (day ? 1 : 0.3) * (m.elevators ? Math.max(0, 1 - t / 0.75) : Math.max(0, 1 - t / 1.5)) : 0;
  const zone = outageZone(o), gen = HOSPITALS.filter((hp) => (toX(hp.lon) - zone.x) ** 2 + (toZ(hp.lat) - zone.z) ** 2 < zone.r ** 2 && restored(o, t, m, true) < 1).map((hp) => hp.name);
  const subway = t < o.subwayBackH && on > 0.001 ? (m.shuttles ? 'Closed, shuttle buses running' : 'Closed') : 'Running';
  return { peoplePowerless: Math.round(people), signalsDark: Math.round(signals), tallDark: Math.round(zc.tall * on), elevatorPeople: Math.round(stuck), hospitalsOnGen: gen, speed: on > 0.01 ? darkSpeed(m) : 1, subway, vulnerable: Math.round(zc.residents * 0.06 * on * (m.cooling ? 0.4 : 1)) };
}

// ── area evacuation ──
export interface EvacMeasures { openRoads: boolean; phased: boolean; shelters: boolean; responderLanes: boolean }
export const EVAC_MEASURES: { id: keyof EvacMeasures; name: string; what: string; on: boolean }[] = [
  { id: 'openRoads', name: 'Open roads to people on foot', what: 'Close streets leaving the area to cars and give the full width to pedestrians: about 3× the walking width of sidewalks alone.', on: false },
  { id: 'phased', name: 'Phased evacuation', what: 'Clear the inner ring first, then the outer: crowding at the edge stays below 1 person per m².', on: false },
  { id: 'shelters', name: 'Open reception centres', what: 'Community centres and Exhibition Place take in people who cannot go home.', on: false },
  { id: 'responderLanes', name: 'Keep lanes free for responders', what: 'One road in from each side kept clear for fire, paramedics and police.', on: false },
];
export interface EvacImpact { people: number; exits: number; widthM: number; minutes: number; walkMin: number; queueMin: number; hospitals: { name: string; km: number; min: number }[] }
export function evacuate(e: Exposure | null, z: Zone, crossings: number, hour: number, m: EvacMeasures): EvacImpact {
  const zc = countZone(e, z), day = hour > 7 && hour < 19, people = Math.round(zc.residents * (day ? 0.5 : 0.95) + zc.workers * (day ? 0.85 : 0.08));
  const exits = Math.max(2, crossings), width = exits * (m.openRoads ? 15 : 5), walk = z.r / WALK, t = egressTime(people * (m.phased ? 0.6 : 1), width, z.r);
  const hospitals = HOSPITALS.map((hp) => { const km = Math.hypot(toX(hp.lon) - z.x, toZ(hp.lat) - z.z) / 1000; return { name: hp.name, km, min: (km / (m.responderLanes ? 30 : 15)) * 60 }; }).sort((a, b) => a.km - b.km).slice(0, 3);
  return { people, exits, widthM: width, minutes: (t + (m.phased ? 300 : 0)) / 60, walkMin: walk / 60, queueMin: Math.max(0, t - walk) / 60, hospitals };
}
