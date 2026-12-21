// Cálculos de la prueba de rendimiento (sin DOM, para poder probarlos).
import { t } from './i18n';

/** Resumen de una lista de duraciones de fotograma (ms). */
export function summarize(frameMs: number[], seconds: number) {
  const sorted = [...frameMs].sort((a, b) => a - b);
  const p99 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))] : 0;
  return {
    frames: frameMs.length,
    fps: seconds > 0 ? frameMs.length / seconds : 0,
    low1: p99 > 0 ? 1000 / p99 : 0,
    worstMs: sorted.length ? sorted[sorted.length - 1] : 0,
    longFrames: frameMs.filter((x) => x > 50).length,
  };
}

/** Veredicto para entrenar (no para presumir): lo que importa es que no dé tirones. */
export function verdict(fps: number, low1: number): { label: string; kind: 'ok' | 'mid' | 'bad' } {
  if (fps >= 50 && low1 >= 35) return { label: t('Fluido'), kind: 'ok' };
  if (fps >= 30 && low1 >= 20) return { label: t('Aceptable'), kind: 'mid' };
  return { label: t('Bajo: conviene bajar el detalle'), kind: 'bad' };
}
