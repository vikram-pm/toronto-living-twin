import { expect, test } from 'vitest';
import { demolition } from '../web/src/scenarios/demolition.ts';
test('a 150 m tower comes down in about 8 s, slower than free fall, and leaves a rubble pile', () => {
  const d = demolition(5); expect(d.T).toBeGreaterThan(Math.sqrt((2 * 150) / 9.81)); expect(d.T).toBeLessThan(12);
  expect(d.standing(0)).toBe(150); expect(d.standing(d.T + 0.1)).toBe(0); expect(d.pileMean).toBeGreaterThan(3); expect(d.pileMean).toBeLessThan(20);
});
test('misting shrinks the dust; a wider zone grows the exclusion; wind carries the cloud', () => {
  const a = demolition(5), b = demolition(5, { mist: true, wide: true, indoors: false });
  expect(b.surgeMax).toBeLessThan(a.surgeMax); expect(b.exclusion).toBeGreaterThan(a.exclusion); expect(demolition(10).drift(200).x).toBeGreaterThan(a.drift(200).x);
});
