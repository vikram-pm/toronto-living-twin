import { expect, test } from 'vitest';
import { ceilingJet, fallPath, glassCordon, towerRun, TOWER_FIRES } from '../web/src/scenarios/tower.ts';

const plan = { sprinklers: true, elevators: true, cordon: true }, none = { sprinklers: false, elevators: false, cordon: false };

test('Alpert ceiling jet: 1 MW under 3.5 m is a few hundred kelvin near the plume', () => {
  const j = ceilingJet(1000, 3.5, 0.5); expect(j.dT).toBeGreaterThan(200); expect(j.dT).toBeLessThan(400);
  expect(ceilingJet(1000, 3.5, 3).dT).toBeLessThan(j.dT);
});
test('glass falls ~20 s from the LookOut and drifts further in stronger wind', () => {
  const a = fallPath(346, 2.4, 0.09, 1.2, 5), b = fallPath(346, 2.4, 0.09, 1.2, 12);
  expect(a.t).toBeGreaterThan(12); expect(b.x).toBeGreaterThan(a.x); expect(glassCordon(346, 12).radius).toBeGreaterThan(glassCordon(346, 4).radius);
});
test('sprinklers hold the kitchen fire small and keep the windows intact', () => {
  const f = TOWER_FIRES[0], r1 = towerRun(f, plan, 1000, 5), r0 = towerRun(f, none, 1000, 5);
  expect(r1.sprinklerS).not.toBeNull(); expect(r1.peakMW).toBeLessThan(2); expect(r1.glassS).toBeNull();
  expect(r0.peakMW).toBeGreaterThan(5); expect(r0.glassS).not.toBeNull();
});
test('the outside elevators get everyone down sooner than the stairs alone', () => {
  const f = TOWER_FIRES[0], a = towerRun(f, plan, 1000, 5), b = towerRun(f, none, 1000, 5);
  expect(a.outS!).toBeLessThan(b.outS!); expect(a.steps.at(-1)!.down).toBeCloseTo(1000, -1);
});
test('damage: no elevators and a smoky stairwell slow the evacuation; a roof fire adds debris to the cordon', () => {
  const f = TOWER_FIRES[2], base = towerRun(f, plan, 1400, 5), hurt = towerRun(f, plan, 1400, 5, { elevatorsOut: true, stairSmoke: true, roofFire: true });
  expect(hurt.outS ?? 1e9).toBeGreaterThan(base.outS!); expect(hurt.peakMW).toBeGreaterThan(base.peakMW); expect(hurt.cordonR).toBeGreaterThanOrEqual(base.cordonR);
});
