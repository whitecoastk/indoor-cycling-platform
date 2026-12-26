import { t } from './i18n';
import type { Step } from './types';
import { powerZone } from './format';

const peakOf = (steps: Step[], ftp: number) => Math.max(ftp * 1.5, ...steps.map((s) => Math.max(s.startW ?? 0, s.endW ?? 0)));

/**
 * Perfil de un entrenamiento como SVG: un bloque por paso (trapecio si es rampa),
 * con el color de la zona de su objetivo. La altura se escala a max(150 % FTP, pico).
 * Las coordenadas usan el tiempo en segundos como eje X (viewBox), para que el HUD
 * pueda superponer el cursor y la traza real sin recalcular escalas.
 */
export function profileSvg(steps: Step[], ftp: number, opts: { height?: number; id?: string; gap?: boolean } = {}): string {
  const total = steps.reduce((a, s) => a + s.duration, 0) || 1;
  const peak = peakOf(steps, ftp);
  const h = 100;
  const y = (w: number | undefined) => h - (Math.max(0, w ?? ftp * 0.3) / peak) * h;
  const gap = opts.gap === false ? 0 : Math.max(total / 900, 0);
  const blocks = steps.map((s) => {
    const x0 = s.start + gap / 2;
    const x1 = s.start + s.duration - gap / 2;
    const free = s.startW === undefined;
    const avg = ((s.startW ?? 0) + (s.endW ?? s.startW ?? 0)) / 2;
    const z = free ? 0 : powerZone(avg, ftp);
    return `<path class="blk z${z}" d="M${x0} ${h}L${x0} ${y(s.startW)}L${x1} ${y(s.endW ?? s.startW)}L${x1} ${h}Z"/>`;
  }).join('');
  const ftpLine = `<line class="ftp-line" x1="0" x2="${total}" y1="${y(ftp)}" y2="${y(ftp)}" vector-effect="non-scaling-stroke"/>`;
  return `<svg class="profile" ${opts.id ? `id="${opts.id}"` : ''} viewBox="0 0 ${total} ${h}" preserveAspectRatio="none" role="img" aria-label="${t('Perfil del entrenamiento')}">${blocks}${ftpLine}</svg>`;
}

/** Escala vertical compartida por el perfil y la traza real del HUD. */
export function profileScale(steps: Step[], ftp: number): (w: number) => number {
  const peak = peakOf(steps, ftp);
  return (w) => 100 - (Math.min(Math.max(0, w), peak * 1.1) / peak) * 100;
}

/** Puntos «x,y» de una serie (null = sin dato: corta la línea). */
export function polyPaths(values: (number | null | undefined)[], x: (i: number) => number, y: (v: number) => number): string {
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null || v === undefined) { pen = false; return; }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  });
  return d;
}
