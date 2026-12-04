import { describe, expect, test } from 'vitest';
import { depthDamage, manningDepth, obcRoofDesignKPa, rationalQ, roofLoadKPa, scsRunoff, snowDensity, stoppingDistance, egressTime, MU, wetCN } from '../web/src/scenarios/physics.ts';

describe('scenario physics', () => {
  test('SCS runoff: none below initial abstraction, most of a big storm on wet ground', () => {
    expect(scsRunoff(5, 80)).toBe(0);
    expect(scsRunoff(210, wetCN(80))).toBeGreaterThan(0.8 * 210 - 20);   // Hazel: ~90 % ran off saturated ground
    expect(scsRunoff(100, 98)).toBeCloseTo(94.0, 0);   // (100 − 1.04)² / (100 − 1.04 + 5.18)
  });
  test('Manning depth reproduces Hazel-scale Humber depths (~9 m reported)', () => {
    const Q = rationalQ(0.9, 10.5, 911); expect(Q).toBeGreaterThan(2000); expect(Q).toBeLessThan(2800);
    const h = manningDepth(Q, 60, 0.002, 0.05); expect(h).toBeGreaterThan(7); expect(h).toBeLessThan(12);
  });
  test('depth-damage is monotonic and capped', () => {
    let p = 0; for (let d = 0; d < 6; d += 0.1) { const v = depthDamage(d); expect(v).toBeGreaterThanOrEqual(p); p = v; }
    expect(depthDamage(10)).toBe(0.7);
  });
  test('snow: 1999-scale pack exceeds Toronto design roof load', () => {
    expect(obcRoofDesignKPa).toBeCloseTo(1.12, 2);
    expect(roofLoadKPa(1.18, snowDensity(240))).toBeGreaterThan(obcRoofDesignKPa);
    expect(roofLoadKPa(0.3, snowDensity(0))).toBeLessThan(obcRoofDesignKPa);
  });
  test('stopping distance at 50 km/h roughly triples on packed snow', () => {
    const dry = stoppingDistance(50, MU.dry), snow = stoppingDistance(50, MU.packed);
    expect(dry).toBeGreaterThan(30); expect(dry).toBeLessThan(40); expect(snow / dry).toBeGreaterThan(1.8);
  });
  test('egress time grows with crowd size', () => { expect(egressTime(20000, 40, 300)).toBeGreaterThan(egressTime(2000, 40, 300)); });
});

import { snowRun, snowSummary, SNOWSTORMS } from '../web/src/scenarios/snow.ts';
import { OUTAGES, restored } from '../web/src/scenarios/emergency.ts';
describe('scenario models', () => {
  const off = { brine: false, extraPlows: false, parkingBan: false, roofs: false, transit: false, warming: false };
  test('January 1999 snowpack passes the design roof load; one 40 cm storm does not', () => {
    const two = snowSummary(snowRun(SNOWSTORMS[1], off), off), one = snowSummary(snowRun(SNOWSTORMS[0], off), off);
    expect(two.roofsOver).toBe(true); expect(one.roofsOver).toBe(false);
  });
  test('local streets wait for the snow to stop; extra plows shorten impassable hours', () => {
    const base = snowSummary(snowRun(SNOWSTORMS[0], off), off), more = { ...off, extraPlows: true }, plus = snowSummary(snowRun(SNOWSTORMS[0], more), more);
    expect(base.impassableH.local).toBeGreaterThan(base.impassableH.expressway);
    expect(plus.impassableH.local).toBeLessThanOrEqual(base.impassableH.local);
  });
  test('2003 blackout: most power back the next day', () => {
    const m = { police: false, signalBackup: false, shuttles: false, priority: false, elevators: false, cooling: false };
    expect(restored(OUTAGES[0], 2, m)).toBeLessThan(0.1); expect(restored(OUTAGES[0], 30, m)).toBeGreaterThan(0.9);
  });
});

import { carInWater, floatDepth, impactKmh, crashKJ, crowdSpeed, MU as MU2, stoppingDistance as sd } from '../web/src/scenarios/physics.ts';
import { hazardRating } from '../web/src/scenarios/flood.ts';
describe('physics effects', () => {
  test('cars float between 30 and 60 cm, and fast shallow water slides them', () => {
    expect(floatDepth).toBeGreaterThan(0.3); expect(floatDepth).toBeLessThan(0.6);
    expect(carInWater(0.2, 2)).toBe('driving'); expect(carInWater(0.35, 0.2)).toBe('stalled'); expect(carInWater(0.4, 3)).toBe('sliding'); expect(carInWater(0.7, 0)).toBe('floating');
  });
  test('hazard rating: 1 m of fast river water is danger for all; ankle-deep still water is low', () => {
    expect(hazardRating(1, 2)).toBeGreaterThan(2); expect(hazardRating(0.15, 0)).toBeLessThan(0.75);
  });
  test('a car that stops in time on dry road hits at ~40 km/h on packed snow', () => {
    const gap = sd(50, MU2.dry) + 2; expect(impactKmh(50, MU2.dry, gap)).toBe(0);
    const v = impactKmh(50, MU2.packed, gap); expect(v).toBeGreaterThan(30); expect(v).toBeLessThan(45); expect(crashKJ(v)).toBeGreaterThan(20);
  });
  test('crowds slow down as they pack', () => { expect(crowdSpeed(0.5)).toBeGreaterThan(crowdSpeed(3)); });
});
