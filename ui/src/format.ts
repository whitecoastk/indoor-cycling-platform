// Formato de cifras y zonas. «—» significa «sin dato» (nunca se muestra 0 si no hay dato).

import { t, locale } from './i18n';
export const NO_DATA = '—';

export function num(v: number | undefined | null, digits = 0): string {
  if (v === undefined || v === null || Number.isNaN(v)) return NO_DATA;
  return v.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** 3725 → «1:02:05»; 125 → «2:05». */
export function clock(seconds: number | undefined | null): string {
  if (seconds === undefined || seconds === null) return NO_DATA;
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Duración legible: «45 min», «1 h 20 min». */
export function duration(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

export function date(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })
    + ' · ' + d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

/** Zona de potencia (1–6) según % del FTP, modelo de Coggan. */
export function powerZone(watts: number | undefined, ftp: number): number {
  if (!watts || ftp <= 0) return 1;
  const pct = watts / ftp;
  if (pct < 0.56) return 1;
  if (pct < 0.76) return 2;
  if (pct < 0.91) return 3;
  if (pct < 1.06) return 4;
  if (pct < 1.21) return 5;
  return 6;
}

export const ZONE_NAMES = ['', t('Recuperación'), t('Resistencia'), t('Tempo'), t('Umbral'), t('VO2máx'), t('Anaeróbico')];

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
