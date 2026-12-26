import { expect, test } from 'vitest';
import { buildRoute, mergePasses, registerImported } from './route';

/** Un punto cada 20 m, como los que manda el servidor. Ida por una calle recta en cuesta y vuelta por la misma, con el error típico del GPS, y un tramo final aparte. */
function noisyTrack() {
  const points: number[] = [], out = (x: number, z: number, e: number) => points.push(x, z, e);
  for (let x = 0; x <= 2000; x += 20) out(x, 0, x * 0.03);
  for (let a = 1; a < 6; a++) out(2000 + Math.sin((a / 6) * Math.PI) * 60, 30 - Math.cos((a / 6) * Math.PI) * 30, 60);
  for (let x = 2000; x >= 600; x -= 20) out(x, x > 1900 ? 60 * ((x - 1900) / 100) + 5 : 5 + Math.sin(x / 70) * 2, x * 0.03 + 1);
  for (let z = 20; z <= 800; z += 20) out(600 - z * 0.4, z, 19);
  return points;
}

test('mergePasses deja las dos pasadas por la misma calle una sobre otra, sin tocar distancia ni pendiente', () => {
  const info = { id: 'ruta:prueba', name: 'Prueba', theme: 'barrio', sourceFile: 'p.gpx', loop: true, hasElevation: true, startEle: 0, lengthM: 4500, climbM: 60 };
  const route = buildRoute(registerImported({ info, points: noisyTrack() } as unknown as Parameters<typeof registerImported>[0]));
  const before = route.samples.map((p) => ({ s: p.s, grade: p.grade })), length = route.length;
  const same = mergePasses(route), S = route.samples;
  expect(same.filter(Boolean).length).toBeGreaterThan(80);
  same.forEach((v, i) => {
    if (!v) return;
    const first = S.filter((_, k) => k < i - 40 && !same[k]).reduce((a, q) => { const d = Math.hypot(q.x - S[i].x, q.z - S[i].z); return d < a.d ? { d, y: q.y } : a; }, { d: Infinity, y: 0 });
    expect(first.d).toBeLessThan(2.6); // las muestras van cada 5 m
    expect(Math.abs(first.y - S[i].y)).toBeLessThan(0.6);
  });
  expect(route.length).toBe(length);
  expect(S.map((p) => ({ s: p.s, grade: p.grade }))).toEqual(before);
});
