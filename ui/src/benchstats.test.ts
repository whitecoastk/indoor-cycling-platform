import { describe, expect, it } from 'vitest';
import { summarize, verdict } from './benchstats';

describe('prueba de rendimiento', () => {
  it('resume fps medios, 1 % más lentos y tirones', () => {
    const frames = [...Array(99).fill(16.7), 100];
    const r = summarize(frames, 2);
    expect(r.frames).toBe(100);
    expect(r.fps).toBe(50);
    expect(r.worstMs).toBe(100);
    expect(r.low1).toBeCloseTo(10);
    expect(r.longFrames).toBe(1);
  });
  it('sin fotogramas no divide entre cero', () => {
    expect(summarize([], 0)).toMatchObject({ fps: 0, low1: 0, worstMs: 0 });
  });
  it('el veredicto mira también los tirones', () => {
    expect(verdict(60, 55).kind).toBe('ok');
    expect(verdict(60, 25).kind).toBe('mid');
    expect(verdict(25, 20).kind).toBe('bad');
  });
});
