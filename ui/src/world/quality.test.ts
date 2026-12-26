import { expect, it } from 'vitest';
import { frameGate } from './quality';

const drawn = (hz: number, cap: number) => {
  const due = frameGate(cap);
  let n = 0;
  for (let i = 0; i < hz * 10; i++) if (due(5000 + (i * 1000) / hz)) n++;
  return n / 10;
};

it('limita a 60 de media en cualquier pantalla y no frena las más lentas', () => {
  for (const hz of [120, 144, 145, 240]) expect(Math.abs(drawn(hz, 60) - 60)).toBeLessThan(1);
  expect(drawn(60, 60)).toBe(60);
  expect(drawn(50, 60)).toBe(50);
  expect(drawn(145, 0)).toBe(145);
});
