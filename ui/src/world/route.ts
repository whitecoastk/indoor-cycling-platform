// Rutas del mundo 3D: catálogo de circuitos cerrados y generador de rutas al azar.
// Todo es determinista: la misma ruta y la misma distancia dan siempre el mismo punto y la
// misma pendiente, así la pendiente que se manda al rodillo coincide con lo que se ve.

import { t } from '../i18n';
export type Theme = 'isla' | 'barrio' | 'bosque' | 'desierto' | 'selva';
export type Terrain = 'llano' | 'casi llano' | 'ondulado' | 'montaña';

export const THEME_NAMES: Record<Theme, string> = {
  isla: t('Isla'), barrio: t('Barrio'), bosque: t('Bosque'), desierto: t('Desierto'), selva: t('Selva'),
};

/** Trazado en planta: radio con armónicos (k, amplitud, fase) y estiramiento en X/Z. */
interface Shape { harmonics: [number, number, number][]; sx: number; sz: number }

export interface RouteDef {
  id: string;
  name: string;
  theme: Theme;
  terrain: Terrain;
  blurb: string;
  /** Tramos: longitud en metros (múltiplo de 5) y pendiente en %. */
  segments: [number, number][];
  shape: Shape;
  /** Lago que la carretera cruza por un puente, entre estas dos distancias (m). */
  lake?: [number, number];
  /** Rutas importadas (GPX/FIT): puntos reales x, z, y cada 10 m en vez de tramos y forma. */
  track?: TrackData;
  /** Hay edificios de OpenStreetMap descargados para esta ruta (y `osm`, si ya se cargaron). */
  hasOsm?: boolean;
  osm?: OsmData;
}

/** Edificios reales junto a la ruta (`routes.osm.get`). Datos © OpenStreetMap contributors (ODbL). */
export interface OsmData {
  attribution: string;
  fetchedAt: string;
  /** h: altura (m); v: variante 0-255 para el color; p: planta x, z, x, z… en metros, como la ruta. */
  buildings: { h: number; v: number; p: number[] }[];
  /** Parques, canchas, bosques, panteones y agua (k), con su contorno p. Falta en lo descargado antes (solo edificios). */
  areas?: { k: OsmAreaKind; p: number[] }[];
  /** Ríos, canales y arroyos a cielo abierto: ancho w (m) y línea p. */
  waterways?: { k: string; w: number; p: number[] }[];
}
export type OsmAreaKind = 'park' | 'pitch' | 'wood' | 'cemetery' | 'water';

export interface TrackData {
  /** Ternas x (este), z (sur), y (altitud sobre la mínima), en metros, cada 10 m. */
  points: number[];
  /** El final vuelve a la salida: circuito. Si no, ida y vuelta con giro en cada extremo. */
  loop: boolean;
  startEle: number;
  hasElevation: boolean;
  sourceFile: string;
}

/** Ruta importada tal como la manda el núcleo (`routes.list` / `routes.get`). */
export interface ImportedRouteDto {
  info: {
    id: string; name: string; theme: Theme; sourceFile: string; importedAt: string;
    lengthM: number; climbM: number; maxGrade: number; minEle: number; maxEle: number; startEle: number;
    loop: boolean; hasElevation: boolean;
  };
  points: number[];
  osm?: boolean;
}

const imported = new Map<string, RouteDef>();
const osmData = new Map<string, OsmData>();

/** Guarda los edificios descargados de una ruta importada (o los quita con null). */
export function attachOsm(id: string, data: OsmData | null) {
  if (data) osmData.set(id, data); else osmData.delete(id);
  const def = imported.get(id);
  if (def) { def.hasOsm = !!data; def.osm = data ?? undefined; }
}

/** Registra (o actualiza) una ruta importada para que `routeById` la encuentre. */
export function registerImported(dto: ImportedRouteDto): RouteDef {
  const i = dto.info;
  const perKm = i.climbM / Math.max(1, i.lengthM / 1000);
  const terrain: Terrain = perKm < 5 ? 'llano' : perKm < 10 ? 'casi llano' : perKm < 20 ? 'ondulado' : 'montaña';
  const def: RouteDef = {
    id: i.id, name: i.name, theme: i.theme, terrain,
    blurb: (i.loop ? t('Circuito importado de {0}', i.sourceFile) : t('Ida y vuelta importada de {0}', i.sourceFile))
      + (i.hasElevation ? t(' · sale a {0} m.', Math.round(i.startEle)) : t(' · sin altitud: llano.')),
    segments: [], shape: { harmonics: [], sx: 1, sz: 1 },
    track: { points: dto.points, loop: i.loop, startEle: i.startEle, hasElevation: i.hasElevation, sourceFile: i.sourceFile },
    hasOsm: !!dto.osm, osm: dto.osm ? osmData.get(i.id) : undefined,
  };
  imported.set(i.id, def);
  return def;
}

export function forgetImported(id: string) { imported.delete(id); }
export function importedRoutes(): RouteDef[] { return [...imported.values()]; }
export const isImportedId = (id?: string | null) => !!id && id.startsWith('ruta:');

const ISLAND_SHAPE: Shape = { harmonics: [[3, 0.22, 0.4], [5, 0.09, Math.PI / 2], [9, 0.05, 1]], sx: 1.15, sz: 0.85 };

/** Catálogo fijo. Los desniveles se compensan solos al construir la ruta (circuito cerrado). */
export const ROUTES: RouteDef[] = [
  {
    id: 'isla', name: t('Vuelta a la isla'), theme: 'isla', terrain: 'montaña',
    blurb: t('La subida de 2 km a la cima, bajada rápida y repechos junto al mar.'),
    segments: [[1000, 0], [1500, 5], [500, 8], [300, 0], [1200, -6], [800, 1.5], [600, -4], [1000, 0], [700, 3], [1300, -4], [600, 0]],
    shape: ISLAND_SHAPE,
  },
  {
    id: 'costa', name: t('Costa llana'), theme: 'isla', terrain: 'llano',
    blurb: t('Paseo marítimo sin cuestas, ideal para rodar en zona 2.'),
    segments: [[1500, 0], [600, 0.5], [1200, 0], [600, -0.5], [1800, 0], [500, 0.8], [700, 0], [500, -0.8], [600, 0]],
    shape: { harmonics: [[2, 0.16, 0.2], [4, 0.08, 1.3], [7, 0.04, 2]], sx: 1.3, sz: 0.75 },
  },
  {
    id: 'barrio', name: t('Barrio Las Acacias'), theme: 'barrio', terrain: 'llano',
    blurb: t('Calles de casas con jardín, faroles y autos estacionados. Corta y llana.'),
    segments: [[800, 0], [600, 0.8], [700, 0], [500, -0.8], [900, 0], [600, 1], [600, 0], [500, -1], [800, 0]],
    shape: { harmonics: [[4, 0.12, 0], [8, 0.05, 0.6]], sx: 1.05, sz: 0.95 },
  },
  {
    id: 'bosque', name: t('Bosque de los Pinos'), theme: 'bosque', terrain: 'casi llano',
    blurb: t('Casi llana entre pinos, con repechos cortos para despertar las piernas.'),
    segments: [[1500, 0], [400, 2.5], [500, -1.5], [1200, 0.5], [600, 3], [800, -2], [1500, 0], [400, 2], [700, -2.5], [2000, 0.5], [500, 3.5], [900, -2], [1500, 0], [1000, -1]],
    shape: { harmonics: [[3, 0.18, 1.1], [5, 0.1, 0.3], [11, 0.03, 2]], sx: 1.1, sz: 0.9 },
  },
  {
    id: 'lago', name: t('Bosque del Lago'), theme: 'bosque', terrain: 'ondulado', lake: [430, 545],
    blurb: t('Aldea de madera, un puente sobre el lago y repechos suaves entre robles y abetos.'),
    segments: [[900, 0], [500, 1.5], [400, -1], [700, 2.5], [300, 0], [600, -2.5], [500, 0], [400, 3.5], [500, -2], [700, 0.5], [600, -1], [400, 0]],
    shape: { harmonics: [[3, 0.14, 2.6], [5, 0.07, 1.2], [8, 0.03, 0.4]], sx: 1.1, sz: 0.92 },
  },
  {
    id: 'desierto', name: t('Desierto Rojo'), theme: 'desierto', terrain: 'llano',
    blurb: t('Larga y llana entre mesetas rojas y cactus. Para tiradas de fondo.'),
    segments: [[3000, 0], [2500, 1], [1500, 0], [2000, -1], [3000, 0], [1500, 0.5], [2500, -0.5], [2000, 0], [3000, 0]],
    shape: { harmonics: [[2, 0.2, 0.8], [3, 0.1, 2.1], [6, 0.04, 0.2]], sx: 1.25, sz: 0.8 },
  },
  {
    id: 'selva', name: t('Selva Esmeralda'), theme: 'selva', terrain: 'ondulado',
    blurb: t('Sube al templo perdido (1.5 km al 4.5 %) y vuelve entre palmeras.'),
    segments: [[1200, 0], [600, 2], [400, -1], [1500, 4.5], [300, 1], [400, 0], [1400, -4], [800, 0], [500, 2.5], [700, -2], [1500, 0], [700, -1.5], [1000, 0]],
    shape: { harmonics: [[3, 0.2, 2.4], [4, 0.08, 0.9], [9, 0.04, 0.1]], sx: 0.95, sz: 1.1 },
  },
];

// ---------- Rutas al azar ----------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function newSeed() { return 1 + Math.floor(Math.random() * 999_999); }

/** Ruta generada a partir de una semilla: la misma semilla da siempre la misma ruta. */
export function randomRoute(seed: number): RouteDef {
  const rnd = mulberry32(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length) % xs.length];
  const theme = pick(['isla', 'barrio', 'bosque', 'desierto', 'selva'] as const);
  const terrain = pick(['llano', 'llano', 'casi llano', 'casi llano', 'ondulado', 'montaña'] as const);
  const km = theme === 'barrio' ? 4 + Math.floor(rnd() * 6) : 5 + Math.floor(rnd() * 20);
  const total = km * 1000;
  const r5 = (m: number) => Math.max(5, Math.round(m / 5) * 5);
  const segs: [number, number][] = [[r5(400 + rnd() * 600), 0]];
  let used = segs[0][0];
  // En montaña, una subida larga hacia el primer tercio.
  if (terrain === 'montaña') {
    const len = r5(total * (0.12 + rnd() * 0.1));
    segs.push([r5(len * 0.6), 4 + rnd() * 2.5], [r5(len * 0.4), 6 + rnd() * 3], [200, 0]);
    used += r5(len * 0.6) + r5(len * 0.4) + 200;
  }
  let up = true;
  while (used < total - 400) {
    const len = r5(Math.min(total - used - 300, 300 + rnd() * 1700));
    let g = 0;
    if (terrain === 'llano') g = rnd() < 0.5 ? 0 : (rnd() - 0.5) * 2;
    else if (terrain === 'casi llano') g = rnd() < 0.55 ? (rnd() - 0.5) : (up ? 1 : -1) * (1.5 + rnd() * 2);
    else if (terrain === 'ondulado') g = (up ? 1 : -1) * (1 + rnd() * 4);
    else g = (up ? 1 : -1) * (0.5 + rnd() * 3) - (rnd() < 0.3 ? 2 : 0);
    if (Math.abs(g) > 1) up = !up;
    segs.push([len, Math.round(g * 10) / 10]);
    used += len;
  }
  segs.push([r5(Math.max(200, total - used)), 0]);
  // Compensa subidas y bajadas dentro de la misma longitud (más pendiente en el lado que se queda corto).
  const rise = segs.reduce((a, [l, g]) => a + (g > 0 ? l * g : 0), 0), fall = segs.reduce((a, [l, g]) => a + (g < 0 ? -l * g : 0), 0);
  if (rise > 0 && fall > 0) {
    const k = rise > fall ? rise / fall : fall / rise;
    for (const s of segs) {
      if (rise > fall && s[1] < 0) s[1] = Math.max(-9, s[1] * k);
      if (fall > rise && s[1] > 0) s[1] = Math.min(9, s[1] * k);
    }
  }
  const shape: Shape = {
    harmonics: [[2 + Math.floor(rnd() * 3), 0.08 + rnd() * 0.14, rnd() * 6], [5 + Math.floor(rnd() * 3), 0.03 + rnd() * 0.07, rnd() * 6], [9 + Math.floor(rnd() * 4), rnd() * 0.04, rnd() * 6]],
    sx: 0.85 + rnd() * 0.4, sz: 0.85 + rnd() * 0.3,
  };
  return {
    id: `azar:${seed}`, name: t('{0} al azar nº {1}', THEME_NAMES[theme], seed), theme, terrain,
    blurb: t('Generada al azar ({0}). Con la misma semilla sale siempre igual.', t(terrain)),
    segments: segs, shape,
  };
}

/** Ruta por identificador; si no existe, la de la isla. */
export function routeById(id?: string | null): RouteDef {
  const m = /^azar:(\d{1,9})$/.exec(id ?? '');
  if (m) return randomRoute(Number(m[1]));
  if (isImportedId(id)) return imported.get(id!) ?? ROUTES[0];
  return ROUTES.find((r) => r.id === id) ?? ROUTES[0];
}

// ---------- Construcción ----------
export interface RouteSample { s: number; x: number; z: number; y: number; grade: number; dirX: number; dirZ: number }

export interface Route {
  def: RouteDef;
  /** Longitud del circuito en metros. */
  length: number;
  /** Muestras cada STEP metros (la última coincide con la primera). */
  samples: RouteSample[];
  step: number;
  at(s: number): RouteSample;
  /** Distancia (m) del punto más alto y su altitud. */
  summit: { s: number; y: number };
  minY: number;
  maxY: number;
  /** Desnivel positivo de una vuelta (m). */
  climbM: number;
  /** Tramo con carretera propia: en ida y vuelta, solo la ida (la vuelta pisa la misma calzada). */
  roadLength: number;
  /** Índice de la última muestra con carretera propia. */
  roadEnd: number;
  /** Distancia del giro de una ida y vuelta (null en circuitos). */
  turnS: number | null;
}

const STEP = 5;
const SMOOTH = 120; // metros para suavizar el paso de un tramo a otro

/** Añade un tramo que deshace el desnivel acumulado, para que el circuito cierre sin falsear los llanos. */
function balanced(segments: [number, number][]): [number, number][] {
  const out = segments.map(([l, g]) => [Math.max(STEP, Math.round(l / STEP) * STEP), g] as [number, number]);
  const rise = out.reduce((a, [l, g]) => a + (l * g) / 100, 0);
  if (Math.abs(rise) > 0.5) {
    const len = Math.max(200, Math.round(Math.abs(rise) / 0.03 / STEP) * STEP);
    out.push([len, (-rise / len) * 100]);
  }
  return out;
}

export function buildRoute(def: RouteDef = ROUTES[0]): Route {
  if (def.track) return buildTrackRoute(def, def.track);
  const segments = balanced(def.segments);
  const length = segments.reduce((a, [l]) => a + l, 0);
  const n = Math.round(length / STEP);

  // Pendiente bruta por muestra y suavizado circular (media móvil).
  const raw: number[] = [];
  for (const [l, g] of segments) for (let i = 0; i < l / STEP; i++) raw.push(g);
  const w = Math.round(SMOOTH / STEP / 2);
  const grade = raw.map((_, i) => {
    let sum = 0;
    for (let k = -w; k <= w; k++) sum += raw[(i + k + n) % n];
    return sum / (2 * w + 1);
  });

  // Altitud integrada; se reparte el pequeño error de cierre para que el circuito cierre.
  const y: number[] = [0];
  for (let i = 0; i < n; i++) y.push(y[i] + (grade[i] / 100) * STEP);
  const drift = y[n] / n;
  for (let i = 0; i <= n; i++) y[i] -= drift * i;

  // Trazado en planta: una curva cerrada con ondulaciones, escalada para medir `length`.
  // La suma de amplitudes es < 0,45, así el radio nunca se acerca a 0 y la curva no se cruza.
  const pts: [number, number][] = [];
  const R = length / (2 * Math.PI);
  for (let i = 0; i <= n; i++) {
    const th = (i / n) * Math.PI * 2;
    const r = R * (1 + def.shape.harmonics.reduce((a, [k, amp, ph]) => a + amp * Math.sin(k * th + ph), 0));
    pts.push([Math.cos(th) * r * def.shape.sx, Math.sin(th) * r * def.shape.sz]);
  }
  // Reparametriza por longitud de arco para que 1 muestra = STEP metros reales.
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const scale = length / cum[cum.length - 1];
  const samples: RouteSample[] = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const target = (i * STEP) / scale;
    while (j < cum.length - 2 && cum[j + 1] < target) j++;
    const f = (target - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    const x = (pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f) * scale;
    const z = (pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f) * scale;
    samples.push({ s: i * STEP, x, z, y: y[i], grade: grade[i % n], dirX: 0, dirZ: 1 });
  }
  for (let i = 0; i <= n; i++) {
    const a = samples[(i - 1 + n) % n], b = samples[i < n ? i + 1 : 1];
    const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 1;
    samples[i].dirX = dx / d; samples[i].dirZ = dz / d;
  }

  let summit = { s: 0, y: -Infinity }, minY = Infinity, climbM = 0;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i];
    if (p.y > summit.y) summit = { s: p.s, y: p.y };
    minY = Math.min(minY, p.y);
    if (i > 0) climbM += Math.max(0, p.y - samples[i - 1].y);
  }

  const at = (sIn: number): RouteSample => {
    const s = ((sIn % length) + length) % length;
    const i = Math.min(n - 1, Math.floor(s / STEP));
    const f = (s - i * STEP) / STEP;
    const a = samples[i], b = samples[i + 1];
    const lerp = (p: number, q: number) => p + (q - p) * f;
    const dx = lerp(a.dirX, b.dirX), dz = lerp(a.dirZ, b.dirZ), d = Math.hypot(dx, dz) || 1;
    return { s, x: lerp(a.x, b.x), z: lerp(a.z, b.z), y: lerp(a.y, b.y), grade: lerp(a.grade, b.grade), dirX: dx / d, dirZ: dz / d };
  };

  return { def, length, samples, step: STEP, at, summit, minY, maxY: summit.y, climbM, roadLength: length, roadEnd: n, turnS: null };
}

/** Muestras → ruta: estadísticas y `at(s)` periódico (la última muestra repite la primera). */
function finish(def: RouteDef, samples: RouteSample[], roadEnd: number, turnS: number | null): Route {
  const n = samples.length - 1, length = n * STEP;
  let summit = { s: 0, y: -Infinity }, minY = Infinity, climbM = 0;
  for (let i = 0; i <= n; i++) {
    const p = samples[i];
    if (i <= roadEnd && p.y > summit.y) summit = { s: p.s, y: p.y };
    minY = Math.min(minY, p.y);
    if (i > 0) climbM += Math.max(0, p.y - samples[i - 1].y);
  }
  const at = (sIn: number): RouteSample => {
    const s = ((sIn % length) + length) % length;
    const i = Math.min(n - 1, Math.floor(s / STEP));
    const f = (s - i * STEP) / STEP;
    const a = samples[i], b = samples[i + 1];
    const lerp = (p: number, q: number) => p + (q - p) * f;
    const dx = lerp(a.dirX, b.dirX), dz = lerp(a.dirZ, b.dirZ), d = Math.hypot(dx, dz) || 1;
    return { s, x: lerp(a.x, b.x), z: lerp(a.z, b.z), y: lerp(a.y, b.y), grade: lerp(a.grade, b.grade), dirX: dx / d, dirZ: dz / d };
  };
  return { def, length, samples, step: STEP, at, summit, minY, maxY: summit.y, climbM, roadLength: roadEnd * STEP, roadEnd, turnS };
}

/** Pasos (de STEP m) que dura el giro de 180° al final de una ida y vuelta. */
const TURN_STEPS = 4;

/**
 * Ruta a partir de un recorrido real. Circuito: se cierra con un tramo recto hasta la salida.
 * Ida y vuelta: ida, giro de 180° sin moverse del sitio (el carril derecho dibuja el semicírculo),
 * la misma carretera al revés y otro giro en la salida; así la distancia sigue siendo periódica.
 */
function buildTrackRoute(def: RouteDef, tr: TrackData): Route {
  const P = tr.points, m = P.length / 3;
  type Pt = { x: number; z: number; y: number };
  const fwd: Pt[] = [];
  for (let i = 0; i < m; i++) {
    const a = { x: P[i * 3], z: P[i * 3 + 1], y: P[i * 3 + 2] };
    fwd.push(a);
    if (i < m - 1) fwd.push({ x: (a.x + P[i * 3 + 3]) / 2, z: (a.z + P[i * 3 + 4]) / 2, y: (a.y + P[i * 3 + 5]) / 2 });
  }
  if (tr.loop) {
    const a = fwd[fwd.length - 1], b = fwd[0], k = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / STEP));
    for (let j = 1; j < k; j++) fwd.push({ x: a.x + (b.x - a.x) * j / k, z: a.z + (b.z - a.z) * j / k, y: a.y + (b.y - a.y) * j / k });
  }
  const nF = fwd.length;
  const idx = (i: number) => tr.loop ? (i + nF) % nF : Math.max(0, Math.min(nF - 1, i));
  // Pendiente: diferencia central ±10 m y media móvil de ~60 m. Dirección: vecinos ±1.
  const raw = fwd.map((_, i) => (fwd[idx(i + 2)].y - fwd[idx(i - 2)].y) / (tr.loop ? 4 * STEP : Math.max(STEP, (idx(i + 2) - idx(i - 2)) * STEP)) * 100);
  const grade = raw.map((_, i) => { let s = 0, c = 0; for (let k = -6; k <= 6; k++) { const j = idx(i + k); s += raw[j]; c++; } return s / c; });
  const dir = fwd.map((_, i) => {
    const a = fwd[idx(i - 1)], b = fwd[idx(i + 1)], dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 1;
    return [dx / d, dz / d] as [number, number];
  });
  const S: RouteSample[] = [];
  const push = (p: Pt, g: number, dx: number, dz: number) => S.push({ s: S.length * STEP, x: p.x, z: p.z, y: p.y, grade: g, dirX: dx, dirZ: dz });
  fwd.forEach((p, i) => push(p, grade[i], dir[i][0], dir[i][1]));
  let roadEnd = S.length, turnS: number | null = null;
  if (!tr.loop) {
    roadEnd = nF - 1;
    const turn = (p: Pt, [dx, dz]: [number, number]) => {
      // Gira hacia la izquierda: d·cos θ + izquierda·sin θ, con izquierda = (dirZ, −dirX).
      for (let k = 1; k <= TURN_STEPS; k++) {
        const th = (k / (TURN_STEPS + 1)) * Math.PI;
        push(p, 0, dx * Math.cos(th) + dz * Math.sin(th), dz * Math.cos(th) - dx * Math.sin(th));
      }
    };
    turnS = (nF - 1) * STEP;
    turn(fwd[nF - 1], dir[nF - 1]);
    for (let i = nF - 1; i >= 0; i--) push(fwd[i], -grade[i], -dir[i][0], -dir[i][1]);
    turn(fwd[0], [-dir[0][0], -dir[0][1]]);
  }
  const first = S[0];
  S.push({ ...first, s: S.length * STEP });
  return finish(def, S, roadEnd, turnS);
}

/**
 * Rutas reales que pasan dos veces por la misma calle: el GPS las separa unos metros y saldrían dos carreteras encimadas.
 * Apoya cada pasada en la primera y dice qué muestras repiten calle. Solo cambia lo que se dibuja, no distancia ni pendiente.
 */
export function mergePasses(route: Route): boolean[] {
  const S = route.samples, end = Math.min(S.length - 1, route.roadEnd), C = 40, NEAR = 16, APART = 40, RAMP = 12;
  const cells = new Map<string, number[]>(), hit: ({ x: number; z: number; y: number } | null)[] = [];
  for (let i = 0; i < end; i++) {
    const p = S[i], cx = Math.floor(p.x / C), cz = Math.floor(p.z / C);
    let best = NEAR * NEAR, j = -1;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const k of cells.get(`${cx + a},${cz + b}`) ?? []) {
      const q = S[k], d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
      if (d < best && i - k > APART && end - i + k > APART && Math.abs(q.dirX * p.dirX + q.dirZ * p.dirZ) > 0.8) { best = d; j = k; }
    }
    if (j < 0) {
      hit.push(null);
      const key = `${cx},${cz}`, l = cells.get(key);
      if (l) l.push(i); else cells.set(key, [i]);
    } else {
      const q = S[j], t = (p.x - q.x) * q.dirX + (p.z - q.z) * q.dirZ;
      hit.push({ x: q.x + q.dirX * t, z: q.z + q.dirZ * t, y: q.y + (S[t < 0 ? Math.max(0, j - 1) : j + 1].y - q.y) * Math.min(1, Math.abs(t) / STEP) });
    }
  }
  const same = hit.map(() => false), moved: number[] = [];
  for (let i = 0; i < end; i++) {
    if (!hit[i]) continue;
    let k = i; while (k < end && hit[k]) k++;
    for (let n = i; n < k; n++) { // entra y sale poco a poco de la otra pasada
      const e = Math.min(1, (Math.min(n - i, k - 1 - n) + 1) / RAMP), w = e * e * (3 - 2 * e), h = hit[n]!, p = S[n];
      p.x += (h.x - p.x) * w; p.z += (h.z - p.z) * w; p.y += (h.y - p.y) * w;
      same[n] = e === 1; moved.push(n);
    }
    i = k;
  }
  for (const n of moved) {
    const a = S[Math.max(0, n - 1)], b = S[Math.min(end, n + 1)], d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d > 0.5) { S[n].dirX = (b.x - a.x) / d; S[n].dirZ = (b.z - a.z) / d; }
  }
  return same;
}

/** Próxima subida desde `s`: dónde empieza, cuánto mide y su pendiente media. Null si no hay ninguna seria. */
export function nextClimb(route: Route, s: number): { inM: number; lengthM: number; avgGrade: number } | null {
  let start = -1;
  for (let d = 0; d < route.length; d += route.step) {
    const g = route.at(s + d).grade;
    if (start < 0 && g >= 2.5) start = d;
    if (start >= 0 && g < 1) {
      const lengthM = d - start;
      const rise = route.at(s + d).y - route.at(s + start).y;
      if (lengthM >= 300) return { inM: start, lengthM, avgGrade: (rise / lengthM) * 100 };
      start = -1;
    }
  }
  return null;
}

/** Trazo SVG del perfil (viewBox 0 0 1000 100) para listas y HUD. */
export function elevationPath(r: Route, every = 4): string {
  const span = Math.max(30, r.maxY - r.minY); // las llanas no se dibujan como montañas
  const pts = r.samples.filter((_, i) => i % every === 0)
    .map((p) => `${((p.s / r.length) * 1000).toFixed(1)} ${(92 - ((p.y - r.minY) / span) * 80).toFixed(1)}`);
  return `M0 100L${pts.join('L')}L1000 100Z`;
}
