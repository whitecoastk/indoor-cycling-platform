// Mundo 3D low poly: el terreno, la carretera del circuito, el paisaje de cada tema (isla,
// barrio, bosque, desierto, selva), arcos, hitos kilométricos, pelotón de bots con rebufo, liebre,
// gente, coches y pájaros, y confeti.
// Solo dibuja: los datos del entrenamiento (potencia, cadencia, distancia) llegan de fuera y
// nunca se inventan aquí.
import { t, locale } from '../i18n';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildRoute, mergePasses, routeById, type Route, type RouteSample, type Theme } from './route';
import { LOOKS, Rider, isShared, mat, nameTag, type RiderLook } from './rider';
import { bridge, buildForest, type Forest, type ForestCtx } from './bosque';
import { WALLS, buildCity, createCars, streetPlan } from './ciudad';
import { LOT_MODELS, deer, driveway, hasGarage, lighthouse, lotDepth, lotProps, mesa, mushroom, onLot, pieceMats, ruin, temple, waterTower, type Lot } from './lugares';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import { AIR, SUN, createFinish, createKit, seaMaterial, stream } from './realista';
import { frameGate } from './quality';
import { BIKE_LEN, LANE, chooseLane, draftFor, gapOnLoop, makeBot, rosterFor, steadySpeed, stepBots, type Bot, type Draft, type Mover } from './peloton';

export interface WorldInput {
  distanceM: number;     // distancia de la actividad (de la física del núcleo)
  speedKmh: number;
  cadence?: number;
  power?: number;
  ftp: number;
  paused: boolean;
}

export interface World {
  route: Route;
  /** Posición actual en el circuito (m) y pendiente bajo la bici (%). */
  readonly position: { s: number; grade: number; lap: number };
  input(i: WorldInput): void;
  celebrate(): void;
  onEvent?: (e: 'summit' | 'lap') => void;
  /** Rebufo del ciclista propio ahora mismo (factor del CdA, 1 = sin rebufo) y a rueda de quién. */
  readonly draft: { factor: number; leader: string | null; gapM: number };
  /** Liebre: ciclista a ritmo fijo (W/kg sobre tu peso). null la quita. */
  setPacer(wkg: number | null): void;
  /** Distancia a la liebre (m, positiva si va delante), o null si no hay. */
  readonly pacer: { wkg: number; gapM: number } | null;
  /** Lo que costó dibujar el último fotograma y la tarjeta gráfica (para la prueba de rendimiento). */
  stats(): { calls: number; triangles: number; gpu: string; width: number; height: number; pixelRatio: number };
  resize(): void;
  dispose(): void;
}

export interface WorldOptions {
  name: string; reducedMotion: boolean; routeId?: string | null; look?: RiderLook;
  /** Para repartir bots a tu nivel y calcular la liebre. */
  ftp?: number; weightKg?: number;
  /** Aspecto realista; si no, el de bloques de siempre. */
  hd?: boolean;
  /** Tope de fotogramas por segundo (0 = sin tope, para la prueba de rendimiento). */
  fpsCap?: number;
}

// ---------- Ruido determinista para el terreno ----------
function hash(x: number, z: number) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise(x: number, z: number) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x: number, z: number) {
  let f = 0, amp = 0.5, fr = 1;
  for (let o = 0; o < 4; o++) { f += amp * noise(x * fr, z * fr); amp *= 0.5; fr *= 2.03; }
  return f;
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------- Estilo de cada tema ----------
interface Style {
  sky: [string, string, string];
  fog: number; fogNear: number; fogFar: number;
  hemi: [number, number]; sunColor: number;
  /** Agua alrededor (mar, lago, río) o suelo lejano del mismo color que el terreno. */
  water: boolean; far: number;
  peak: number; hills: number; outerHills: number;
  ground: (h: number, base: number, slope: number, n: number) => number;
  road: { asphalt: number; edge: number | null; center: number | null; half: number };
  clouds: number;
}

const pick = (xs: number[], n: number) => xs[Math.floor(n * xs.length) % xs.length];

const STYLES: Record<Theme, Style> = {
  isla: {
    sky: ['#4aa3ff', '#a9dcff', '#e6f6ff'], fog: 0xcbe9ff, fogNear: 250, fogFar: 1500,
    hemi: [0xdff1ff, 0x5d7a3a], sunColor: 0xfff3d6, water: true, far: 0x2f8fd8,
    peak: 260, hills: 70, outerHills: 45,
    ground: (h, base, slope, n) => h < base + 2.5 ? 0xe9d8a6 : h - base > 215 ? 0xf4f6fb
      : slope > 0.75 || h - base > 155 ? (n > 0.5 ? 0x8a8f9c : 0x777d8a) : pick([0x6cc551, 0x5db347, 0x7fd35d, 0x4fa63f], n),
    road: { asphalt: 0x4b5160, edge: 0xeef1f6, center: 0xf5c518, half: 4.2 }, clouds: 40,
  },
  barrio: {
    sky: ['#5aa9ff', '#b6e0ff', '#eef8ff'], fog: 0xd6ecff, fogNear: 160, fogFar: 900,
    hemi: [0xe6f3ff, 0x6a8a4a], sunColor: 0xfff1d0, water: false, far: 0x6fbf55,
    peak: 0, hills: 10, outerHills: 14,
    ground: (_h, _b, slope, n) => slope > 0.6 ? 0x8a8f9c : pick([0x7cc95a, 0x72c052, 0x86d264, 0x6db84e], n),
    road: { asphalt: 0x50566a, edge: 0xdfe3ea, center: 0xffffff, half: 4.6 }, clouds: 30,
  },
  bosque: {
    sky: ['#5f9fd6', '#b9d9ec', '#e3efe9'], fog: 0xc4dccf, fogNear: 110, fogFar: 850,
    hemi: [0xd8ecdf, 0x3e5a2c], sunColor: 0xffefd0, water: true, far: 0x2f6f8f,
    peak: 120, hills: 60, outerHills: 35,
    ground: (h, base, slope, n) => h < base + 2 ? 0xa89a72 : slope > 0.7 ? (n > 0.5 ? 0x6f7466 : 0x5f6658)
      : pick([0x3f8a3c, 0x4a9a44, 0x357a33, 0x55a24a, 0x6b8f3a], n),
    road: { asphalt: 0x4a4e57, edge: 0xd9dccf, center: 0xf0c430, half: 3.8 }, clouds: 25,
  },
  desierto: {
    sky: ['#3f8fe0', '#9cc8ec', '#f6dfb4'], fog: 0xf1d9ad, fogNear: 300, fogFar: 2300,
    hemi: [0xfff1dc, 0xb08a52], sunColor: 0xffe8c0, water: false, far: 0xe2bd7c,
    peak: 0, hills: 16, outerHills: 26,
    ground: (_h, _b, slope, n) => slope > 0.55 ? (n > 0.5 ? 0xc0623a : 0xb0552f) : pick([0xe9c27a, 0xdcb06a, 0xf0cf8a, 0xe4b874], n),
    road: { asphalt: 0x5a5452, edge: 0xe8d6b0, center: 0xf5c518, half: 4.2 }, clouds: 8,
  },
  selva: {
    sky: ['#3d9bd6', '#9fd6e6', '#dff2e6'], fog: 0xb4dcc2, fogNear: 90, fogFar: 950,
    hemi: [0xdaf2e0, 0x2f5a2a], sunColor: 0xfff0c8, water: true, far: 0x2a9d8f,
    peak: 150, hills: 55, outerHills: 30,
    ground: (h, base, slope, n) => h < base + 2 ? 0x8a6a45 : slope > 0.7 ? (n > 0.5 ? 0x5d6b4c : 0x4c5a3e)
      : pick([0x2f9a3f, 0x23883a, 0x3aac46, 0x1f7a35, 0x4cb84f], n),
    road: { asphalt: 0x9b6b45, edge: null, center: null, half: 3.6 }, clouds: 30,
  },
};

/** Carretera más cercana: distancia, altitud y si el punto queda dentro del circuito. */
function nearestRoad(route: Route, x: number, z: number) {
  const S = route.samples, end = Math.min(S.length, route.roadEnd + 1);
  // Rejilla gruesa y luego fina: las rutas importadas largas tienen decenas de miles de muestras.
  const k = Math.max(6, Math.ceil(end / 900));
  let best = Infinity, bi = 0;
  for (let i = 0; i < end; i += k) {
    const d = (S[i].x - x) ** 2 + (S[i].z - z) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  for (let i = Math.max(0, bi - k); i < Math.min(end, bi + k + 1); i++) {
    const d = (S[i].x - x) ** 2 + (S[i].z - z) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  const p = S[bi];
  const inside = !route.def.track && x * x + z * z < p.x * p.x + p.z * p.z; // en rutas reales no hay «isla»
  return { d: Math.sqrt(best), y: p.y, inside, s: p.s };
}

function bannerTexture(text: string, bg: string, fg: string, w = 512, h = 96, font = 56) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = fg; g.font = `800 ${font}px "Barlow Semi Condensed", system-ui, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function arch(route: Route, s: number, text: string, bg: string, fg: string, postM: THREE.Material = mat(0x1d2433)) {
  const p = route.at(s);
  const g = new THREE.Group();
  const half = 5.5;
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 6, 0.5), postM);
    post.position.set(side * half, 3, 0); post.castShadow = true;
    g.add(post);
  }
  const face = () => new THREE.MeshBasicMaterial({ map: bannerTexture(text, bg, fg) });
  const banner = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 0.5, 1.6, 0.3), [postM, postM, postM, postM, face(), face()]);
  banner.position.y = 6.2;
  g.add(banner);
  g.position.set(p.x, p.y, p.z);
  g.rotation.y = Math.atan2(p.dirX, p.dirZ);
  return g;
}

// ---------- Piezas con color por vértice, unidas en una sola geometría (para instanciar) ----------
type Part = { geo: THREE.BufferGeometry; color: number };
function part(geo: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): Part {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
  return { geo: g, color };
}
function merged(parts: Part[]): THREE.BufferGeometry {
  const col = new THREE.Color();
  const geos = parts.map(({ geo, color }) => {
    col.setHex(color);
    const n = geo.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.toArray(arr, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'color'].includes(k)) geo.deleteAttribute(k);
    return geo;
  });
  const out = mergeGeometries(geos)!;
  geos.forEach((g) => g.dispose());
  return out;
}

// ---------- Bots: la lógica (potencia, rebufo, carriles) vive en peloton.ts ----------
interface BotView { bot: Bot; rider: Rider; crank: number; spin: number; shade?: boolean }
const PACER_LOOK: RiderLook = { jersey: 0xff8c1a, shorts: 0x111827, skin: 0xd9a27a, helmet: 0xff8c1a, bike: 0x111827, rims: 0xff8c1a, accent: 0xffffff };
function botLook(rnd: () => number): RiderLook {
  const one = (xs: number[]) => xs[Math.floor(rnd() * xs.length) % xs.length];
  const rims = one([0xffffff, 0xf5c518, 0x111827, 0xff4d6d, 0x4fd1c5]);
  return {
    jersey: one([0x3cc26f, 0xff6b5e, 0x4fd1c5, 0xa855f7, 0x2b6cff, 0xe63946, 0xffffff, 0x1d2433, 0x8ecae6, 0xffb703]),
    shorts: one([0x1d2433, 0x111827, 0x26303f, 0x2b3a55]), skin: one([0xf1c7a0, 0xe8b48a, 0xc68b5e, 0x8d5a3b, 0x5c3a24]),
    helmet: one([0xffffff, 0x111827, 0xf5c518, 0xff6b5e, 0x4fd1c5]), bike: one([0xf2f2f2, 0x111827, 0x2b6cff, 0xe63946, 0x3cc26f]), rims, accent: rims,
  };
}

export function createWorld(canvas: HTMLCanvasElement, opts: WorldOptions): World {
  const route = buildRoute(routeById(opts.routeId));
  const theme = route.def.theme;
  // Realista. Con edificios de OpenStreetMap, además, ciudad de verdad (calles, banquetas, fachadas), sea cual sea el tema.
  const hd = !!opts.hd, real = !!route.def.track, city = hd && !!route.def.osm?.buildings.length;
  const same = hd && real ? mergePasses(route) : undefined;
  const air = AIR[city && theme === 'barrio' ? 'ciudad' : theme];
  const ST: Style = hd ? { ...STYLES[theme], fog: air.fog, fogNear: air.fogNear, fogFar: air.fogFar, hemi: air.hemi, sunColor: air.sunColor, clouds: 0 } : STYLES[theme];
  const seaY = route.minY - (ST.water ? 7 : 2.5);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !hd, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 2; skyCanvas.height = 256;
  const sg = skyCanvas.getContext('2d')!;
  const grad = sg.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, ST.sky[0]); grad.addColorStop(0.65, ST.sky[1]); grad.addColorStop(1, ST.sky[2]);
  sg.fillStyle = grad; sg.fillRect(0, 0, 2, 256);
  const sky = new THREE.CanvasTexture(skyCanvas);
  sky.colorSpace = THREE.SRGBColorSpace;
  scene.background = sky;
  scene.fog = new THREE.Fog(ST.fog, ST.fogNear, ST.fogFar);

  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, hd ? Math.max(900, ST.fogFar + 150) : 2600);
  const kit = hd ? createKit(renderer) : null, finish = hd ? createFinish(renderer, scene, camera) : null;
  let forest: Forest | null = null;
  const streams: ((x: number, z: number) => void)[] = [];
  scene.add(new THREE.HemisphereLight(ST.hemi[0], ST.hemi[1], hd ? 2.2 : 1.6));
  const sun = hd ? new SunLight(ST.sunColor, 9) : new THREE.DirectionalLight(ST.sunColor, 2.2);
  sun.castShadow = true;
  const cielo = kit?.tex(air.sky);
  if (kit && cielo) {
    // Sombras en dos tramos: finas cerca y hasta 180 m, donde se desvanecen. Y cielo real con nubes.
    sun.position.copy(SUN);
    sun.shadow.mapSize.set(3072, 3072);
    sun.shadow.camera.far = 180;
    sun.shadow.normalBias = 0.05; sun.shadow.bias = -0.00017;
    cielo.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = cielo; scene.backgroundRotation.y = Math.atan2(SUN.z, SUN.x) + 0.63;
    renderer.info.autoReset = false; // cada fotograma son varias pasadas
  } else {
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 160 });
    scene.add((sun as THREE.DirectionalLight).target);
  }
  scene.add(sun);

  const rnd = (() => { let s = 1234567 + route.length; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

  // ---------- Terreno ----------
  let flat = ST.road.half + (hd && !city && theme === 'barrio' ? 34 : 10); // en el barrio, llano hasta detrás de las casas
  const sea = kit && cielo && theme === 'isla' && !real ? seaMaterial(kit, rnd, cielo, scene.backgroundRotation.y) : null;
  // Lago que la carretera cruza por un extremo: disco de borde irregular, a un lado de la cuerda del puente.
  const lake = route.def.lake ? (() => {
    const [a0, a1] = route.def.lake, m = route.at((a0 + a1) / 2), r = (a1 - a0) * 0.76, off = (a1 - a0) * 0.42;
    const x = m.x - m.dirZ * off, z = m.z + m.dirX * off;
    const e = (px: number, pz: number) => Math.hypot(px - x, pz - z) / (r * (0.9 + 0.2 * noise(px / 38, pz / 38)));
    return { x, z, r, y: m.y - 1.9, e, s0: a0 - 14, s1: a1 + 14 };
  })() : null;
  const onBridge = (s: number) => !!lake && s > lake.s0 && s < lake.s1;
  function terrainHeight(x: number, z: number) {
    const h = landHeight(x, z);
    if (!lake) return h;
    const e = lake.e(x, z), shore = Math.min(h, lake.y + 1.78); // junto al agua no hay lomas: la orilla baja suave
    return THREE.MathUtils.lerp(THREE.MathUtils.lerp(h, shore, smooth(2.1, 1.15, e)), lake.y - 2.8, smooth(1.09, 0.86, e));
  }
  // Aspecto realista: índice de la carretera por celdas, porque el suelo se calcula sobre la marcha.
  const GRID = 120, roadGrid = new Map<number, RouteSample[]>(), gridKey = (x: number, z: number) => Math.floor(x / GRID) * 65536 + Math.floor(z / GRID);
  if (hd) route.samples.forEach((p, i) => { if (i > route.roadEnd || same?.[i]) return; const k = gridKey(p.x, p.z), l = roadGrid.get(k); if (l) l.push(p); else roadGrid.set(k, [p]); });
  /** Como nearestRoad, pero la altitud mezcla los tramos cercanos: entre dos curvas queda una ladera y no un escalón. */
  function roadNear(x: number, z: number) {
    let best = GRID * GRID, p: RouteSample | null = null, sw = 0, sy = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of roadGrid.get(gridKey(x + a * GRID, z + b * GRID)) ?? []) {
      const d = (q.x - x) ** 2 + (q.z - z) ** 2;
      if (d >= GRID * GRID) continue;
      if (d < best) { best = d; p = q; }
      const w = ((1 - d / (GRID * GRID)) / (d + 9)) ** 2;
      sw += w; sy += w * q.y;
    }
    if (!p) return nearestRoad(route, x, z);
    return { d: Math.sqrt(best), y: sy / sw, inside: !real && x * x + z * z < p.x * p.x + p.z * p.z, s: p.s };
  }
  function landHeight(x: number, z: number) {
    const r = hd ? roadNear(x, z) : nearestRoad(route, x, z);
    if (hd && r.d < flat) return r.y - 0.12; // casi a ras: el arcén y el pasto tapan la junta
    // Ciudad y sierra reales: lomas suaves abajo y laderas de verdad según se gana altura.
    if (city) return r.y - 0.12 + smooth(flat, 200, r.d) * (fbm(x / 170, z / 170) - 0.4) * THREE.MathUtils.lerp(8, 110, smooth(70, 330, r.y - route.minY));
    if (r.d < flat) return r.y - 0.7;
    const k = smooth(flat, 220, r.d);
    let hills = fbm(x / 260, z / 260);
    if (theme === 'desierto') hills = hills * 0.6 + Math.abs(Math.sin(x / 70 + fbm(x / 200, z / 200) * 4)) * 0.5; // dunas
    // Ruta real: el relieve sigue la altitud de la carretera más cercana, con lomas suaves y sin mar.
    if (real) return r.y - 0.7 + k * hills * ST.outerHills * 0.6;
    if (r.inside) {
      const peak = Math.max(0, 1 - Math.hypot(x, z) / 1500);
      return r.y - 0.7 + k * (hills * ST.hills + peak * peak * ST.peak);
    }
    if (sea) { // costa: la ladera baja a una playa que se mete en el mar, con entrantes y puntas
      const up = r.y - seaY, beach = flat + up * 3.4 * (0.5 + fbm(x / 170, z / 170)), out = r.d - beach, t = smooth(flat, beach, r.d);
      return out < 0 ? THREE.MathUtils.lerp(r.y - 0.12, seaY + 2.4, t) + (fbm(x / 55, z / 55) - 0.45) * up * 0.5 * Math.sin(Math.PI * t)
        : Math.max(seaY - 14, seaY + 2.4 - out * 0.075 - Math.max(0, out - 38) * 0.15);
    }
    const shore = smooth(120, 520, r.d);
    return THREE.MathUtils.lerp(r.y - 0.7 + k * hills * ST.outerHills, seaY - (ST.water ? 18 : 2), shore);
  }

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of route.samples) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const margin = 700, W = maxX - minX + margin * 2, D = maxZ - minZ + margin * 2;
  const col = new THREE.Color(), groundAt = kit ? realGround() : plainGround();
  /** Terreno de bloques: una sola malla. Devuelve la altura del suelo en un punto. */
  function plainGround() {
    const SEG = Math.round(Math.min(real ? 440 : 280, Math.max(180, Math.max(W, D) / (real ? 40 : 26))));
    // Celdas grandes (rutas reales largas): la franja llana cubre al menos una celda para que el
    // terreno no tape la carretera al interpolar entre vértices.
    if (real) flat = Math.max(flat, (Math.max(W, D) / SEG) * 1.2);
    const geo = new THREE.PlaneGeometry(W, D, SEG, SEG).toNonIndexed();
    geo.rotateX(-Math.PI / 2);
    geo.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    // Alturas en la rejilla (una vez por vértice), para el terreno y para apoyar parques y agua encima.
    const gx0 = (minX + maxX) / 2 - W / 2, gz0 = (minZ + maxZ) / 2 - D / 2, cw = W / SEG, cd = D / SEG;
    const hGrid = new Float32Array((SEG + 1) * (SEG + 1));
    for (let iz = 0; iz <= SEG; iz++) for (let ix = 0; ix <= SEG; ix++) hGrid[iz * (SEG + 1) + ix] = terrainHeight(gx0 + ix * cw, gz0 + iz * cd);
    for (let i = 0; i < pos.count; i++) {
      const ix = Math.round((pos.getX(i) - gx0) / cw), iz = Math.round((pos.getZ(i) - gz0) / cd);
      pos.setY(i, hGrid[iz * (SEG + 1) + ix]);
    }
    const colors = new Float32Array(pos.count * 3);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
      n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
      const h = (a.y + b.y + c.y) / 3;
      col.setHex(ST.ground(h, seaY, 1 - Math.abs(n.y), hash(Math.round(a.x / 7), Math.round(a.z / 7))));
      if (!ST.water && h < seaY + 0.2) col.setHex(ST.far);
      for (let k = 0; k < 3; k++) col.toArray(colors, (i + k) * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const terrain = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    terrain.receiveShadow = true;
    scene.add(terrain);
    /** Altura de la malla del terreno tal como se dibuja (dos triángulos por celda, diagonal de (x0,z1) a (x1,z0)). */
    return (x: number, z: number) => {
      const fx = THREE.MathUtils.clamp((x - gx0) / cw, 0, SEG - 1e-6), fz = THREE.MathUtils.clamp((z - gz0) / cd, 0, SEG - 1e-6);
      const ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz, r = SEG + 1;
      const h00 = hGrid[iz * r + ix], h10 = hGrid[iz * r + ix + 1], h01 = hGrid[(iz + 1) * r + ix], h11 = hGrid[(iz + 1) * r + ix + 1];
      return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
    };
  }
  /** Suelo realista: trozos de 112 m alrededor de ti, con musgo, hojarasca y (en la ciudad) pavimento mezclados. */
  function realGround() {
    const N = 16, C = 7, T = N * C, R = N + 3, tiles = new Map<string, Float32Array>();
    const heights = (tx: number, tz: number) => { // con un borde de más, para que las normales casen entre trozos
      const key = `${tx},${tz}`;
      let h = tiles.get(key);
      if (!h) {
        tiles.set(key, h = new Float32Array(R * R));
        for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) h[j * R + i] = terrainHeight(tx * T + (i - 1) * C, tz * T + (j - 1) * C);
      }
      return h;
    };
    const [A, B, own] = air.ground, X = city ? ['concreto', [1, 1, 1], 1] as const : own, v3 = (v: readonly number[]) => `vec3(${v.map((n) => n.toFixed(3)).join(', ')})`;
    const m = new THREE.MeshLambertMaterial({ map: kit!.tex(A[0]), normalMap: kit!.tex(`${A[0]}-n`, false), vertexColors: true });
    const b = kit!.tex(B[0]), c = X ? kit!.tex(X[0]) : null;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.mapB = { value: b }; if (c) sh.uniforms.mapC = { value: c };
      // La ciudad gris del concreto se aclara y se oscurece a manchas; la arena y la roca llevan su propio color.
      const third = !X ? '' : `vec3 sc = texture2D(mapC, vMapUv * ${city ? '0.43' : (A[2] / X[2]).toFixed(3)}).rgb; so = mix(so, ${city ? 'vec3(dot(sc, vec3(0.34))) * vec3(0.98, 0.98, 0.95) * (0.45 + 1.3 * texture2D(mapC, vMapUv * 0.053).g)' : `sc * ${v3(X[1])} * vColor.r`}, smoothstep(0.35, 0.65, vColor.b + (sc.g - 0.25) * 0.6));`;
      sh.fragmentShader = `uniform sampler2D mapB;${c ? 'uniform sampler2D mapC;' : ''}\n${sh.fragmentShader.replace('#include <map_fragment>', `
        vec3 sa = texture2D(map, vMapUv).rgb, sb = texture2D(mapB, vMapUv * ${(A[2] / B[2]).toFixed(3)}).rgb, lo = texture2D(map, vMapUv * 0.071).rgb;
        float k = smoothstep(0.36, 0.6, vColor.g + (sb.g - 0.3) * 0.5);
        vec3 so = mix(sa * ${v3(A[1])}, sb * ${v3(B[1])}, k) * (0.45 + 1.4 * lo.g) * vColor.r;
        ${third}
        diffuseColor.rgb *= so;`).replace('#include <color_fragment>', '')}`;
    };
    /** Brillo, segunda y tercera textura en un punto; `steep`: 0 llano, 1 pared. */
    const blend = (x: number, z: number, h: number, steep: number): [number, number, number] => {
      const n = fbm(x / 26, z / 26), third = city ? pavement(x, z) : 0;
      if (theme === 'isla') return [1 - 0.4 * (sea ? smooth(seaY + 1.1, seaY + 0.3, h) : 0), smooth(0.1, 0.24, steep) * 0.95 + (n - 0.5) * 0.3, sea ? smooth(seaY + 3.4, seaY + 2.5, h + (n - 0.5) * 2) : third];
      if (theme === 'desierto') return [0.85 + 0.3 * n, n * 1.25 - 0.08, city ? third : smooth(0.12, 0.26, steep)];
      const wet = lake ? smooth(1.12, 1.0, lake.e(x, z)) : 0;
      return [1 - 0.55 * wet, Math.max(n - (city ? 0.16 * smooth(300, 60, h - route.minY) : theme === 'barrio' ? 0.3 : 0), wet), third];
    };
    kit!.own.push(m);
    const idx: number[] = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const q = j * (N + 1) + i; idx.push(q, q + N + 1, q + 1, q + 1, q + N + 1, q + N + 2); }
    const span = 2.6 * air.ground[0][2];
    streams.push(stream(scene, T, Math.max(330, ST.fogFar), (tx, tz) => {
      const h = heights(tx, tz), P: number[] = [], NN: number[] = [], U: number[] = [], K: number[] = [], W: number[] = [], D: number[] = [], v = new THREE.Vector3();
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const x = tx * T + i * C, z = tz * T + j * C, q = (j + 1) * R + i + 1;
        P.push(x, h[q], z); U.push(x / span, z / span);
        v.set(h[q - 1] - h[q + 1], 2 * C, h[q - R] - h[q + R]).normalize(); NN.push(v.x, v.y, v.z);
        K.push(...blend(x, z, h[q], 1 - v.y));
        if (sea) { W.push(x, seaY, z); D.push(Math.max(-0.2, seaY - h[q]), 0, 0); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(NN, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3));
      g.setIndex(idx);
      const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true;
      if (sea && D.some((d) => d > 0)) { // el mar, en la misma cuadrícula que el fondo: sabe lo hondo que es
        const w = new THREE.BufferGeometry();
        w.setAttribute('position', new THREE.Float32BufferAttribute(W, 3)); w.setAttribute('normal', new THREE.Float32BufferAttribute(W.map((_, i) => +(i % 3 === 1)), 3)); w.setAttribute('uv', new THREE.Float32BufferAttribute(W.flatMap((x, i) => (i % 3 ? [] : [x / 9, W[i + 2] / 9])), 2)); w.setAttribute('color', new THREE.Float32BufferAttribute(D, 3));
        w.setIndex(idx); mesh.add(new THREE.Mesh(w, sea));
      }
      return mesh;
    }));
    return (x: number, z: number) => {
      const tx = Math.floor(x / T), tz = Math.floor(z / T), h = heights(tx, tz), fx = (x - tx * T) / C, fz = (z - tz * T) / C;
      const i = Math.min(N - 1, Math.floor(fx)), j = Math.min(N - 1, Math.floor(fz)), u = fx - i, w = fz - j, q = (j + 1) * R + i + 1;
      return u + w <= 1 ? h[q] + (h[q + 1] - h[q]) * u + (h[q + R] - h[q]) * w : h[q + R + 1] + (h[q + R] - h[q + R + 1]) * (1 - u) + (h[q + 1] - h[q + R + 1]) * (1 - w);
    };
  }

  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000), new THREE.MeshLambertMaterial({ color: ST.far, transparent: ST.water, opacity: ST.water ? 0.92 : 1 }));
  ocean.rotation.x = -Math.PI / 2; ocean.position.y = seaY;
  if (!hd) scene.add(ocean);
  const cars = theme === 'barrio' && kit && cielo ? createCars(kit, cielo) : null;
  const vcBuildings = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

  // ---------- Edificios reales (OpenStreetMap) ----------
  // Plantas extruidas con su altura, ventanas (textura) y colores de fachada de la Ciudad de México.
  // Marcan además dónde hay ciudad: ahí no se siembra vegetación ni casas inventadas.
  const osm = route.def.osm?.buildings.length ? route.def.osm : undefined;
  const greens = route.def.osm?.areas ?? [], rivers = route.def.osm?.waterways ?? [];
  const URBAN = 40, BLOCK = 6;
  const urbanCells = new Map<string, number>(), blockedCells = new Set<string>();
  const cell = (x: number, z: number, c: number) => `${Math.floor(x / c)},${Math.floor(z / c)}`;
  const isUrban = (x: number, z: number) => (urbanCells.get(cell(x, z, URBAN)) ?? 0) >= (city ? 3 : 1); // una casa suelta no es ciudad
  /** Cuánto pavimento hay en un punto (0-1): alrededor de los edificios de la ciudad; los terrenos vacíos quedan verdes. */
  const pavement = (x: number, z: number) => { if (!isUrban(x, z) || areaAt(x, z)) return 0; let n = 0; for (const [a, b] of [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]]) if (blockedCells.has(cell(x + a, z + b, BLOCK))) n += 0.25; return Math.min(1, n); };
  /** En rutas con edificios reales: sitio libre para paisaje (ni dentro de un edificio ni en plena ciudad). */
  const free = (x: number, z: number) => (!lake || lake.e(x, z) > 1.1) && (!osm || (!isUrban(x, z) && !blockedCells.has(cell(x, z, BLOCK)))) && !areaAt(x, z); // en parques y agua reales no se pone paisaje inventado
  if (osm) {
    const ROOFS = [0x8a8f9c, 0x9a9488, 0x7d7f86, 0xb0a898, 0xa65e3e, 0x6f7480];
    // Ventanas pintadas con una textura que se repite cada 3 m (una por planta y vano): la fachada
    // sigue siendo dos triángulos por pared. El color de la pared multiplica la textura.
    const wc = document.createElement('canvas'); wc.width = wc.height = 64;
    const wg = wc.getContext('2d')!;
    wg.fillStyle = '#ffffff'; wg.fillRect(0, 0, 64, 64);
    wg.fillStyle = '#4b5a6c'; wg.fillRect(16, Math.round((1 - 2.2 / 3) * 64), 32, Math.round((1.3 / 3) * 64));
    const winTex = new THREE.CanvasTexture(wc);
    winTex.wrapS = winTex.wrapT = THREE.RepeatWrapping; winTex.colorSpace = THREE.SRGBColorSpace;
    winTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    vcBuildings.map = winTex;
    const PLAIN = [0.04, 0.04]; // un punto de pared lisa en la textura (azoteas y paredes cortas)
    const chunks = new Map<string, { pos: number[]; col: number[]; uv: number[] }>();
    const wallCol = new THREE.Color(), roofCol = new THREE.Color();
    for (const b of osm.buildings) {
      const P = b.p, n = P.length / 2;
      let minBx = Infinity, maxBx = -Infinity, minBz = Infinity, maxBz = -Infinity, area2 = 0;
      for (let i = 0; i < n; i++) {
        const x = P[i * 2], z = P[i * 2 + 1], j = (i + 1) % n;
        minBx = Math.min(minBx, x); maxBx = Math.max(maxBx, x); minBz = Math.min(minBz, z); maxBz = Math.max(maxBz, z);
        area2 += x * P[j * 2 + 1] - P[j * 2] * z;
      }
      for (let cx = Math.floor((minBx - 30) / URBAN); cx <= Math.floor((maxBx + 30) / URBAN); cx++)
        for (let cz = Math.floor((minBz - 30) / URBAN); cz <= Math.floor((maxBz + 30) / URBAN); cz++) urbanCells.set(`${cx},${cz}`, (urbanCells.get(`${cx},${cz}`) ?? 0) + 1);
      for (let cx = Math.floor((minBx - 3) / BLOCK); cx <= Math.floor((maxBx + 3) / BLOCK); cx++)
        for (let cz = Math.floor((minBz - 3) / BLOCK); cz <= Math.floor((maxBz + 3) / BLOCK); cz++) blockedCells.add(`${cx},${cz}`);
      if (city) continue; // sus edificios los hace ciudad.ts
      // Contorno con el interior a la derecha (normales de las paredes hacia fuera).
      const xs: number[] = [], zs: number[] = [];
      for (let i = 0; i < n; i++) { const k = area2 > 0 ? n - 1 - i : i; xs.push(P[k * 2]); zs.push(P[k * 2 + 1]); }
      const cxm = (minBx + maxBx) / 2, czm = (minBz + maxBz) / 2;
      const ground = Math.min(terrainHeight(cxm, czm), terrainHeight(minBx, minBz), terrainHeight(maxBx, maxBz));
      const y0 = ground - 1.5, top = ground + b.h;
      const key = `${Math.floor(cxm / 400)},${Math.floor(czm / 400)}`;
      let ch = chunks.get(key);
      if (!ch) chunks.set(key, ch = { pos: [], col: [], uv: [] });
      const { pos: V, col: C, uv: U } = ch;
      wallCol.setHex(WALLS[b.v % WALLS.length]);
      roofCol.setHex(ROOFS[(b.v >> 4) % ROOFS.length]);
      // Sin plantas completas (casetas, muros) o paredes de menos de 2.5 m: lisas.
      const windows = top - ground >= 3;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, ax = xs[i], az = zs[i], bx = xs[j], bz = zs[j];
        const len = Math.hypot(bx - ax, bz - az);
        V.push(ax, y0, az, bx, y0, bz, bx, top, bz, ax, y0, az, bx, top, bz, ax, top, az);
        for (let k = 0; k < 6; k++) C.push(wallCol.r, wallCol.g, wallCol.b);
        if (windows && len >= 2.5) {
          // u: un vano cada ~3 m, ajustado para que la pared tenga vanos enteros; v: una planta cada 3 m.
          const u1 = Math.max(1, Math.round(len / 3)), v0 = (y0 - ground) / 3, v1 = (top - ground) / 3;
          U.push(0, v0, u1, v0, u1, v1, 0, v0, u1, v1, 0, v1);
        } else for (let k = 0; k < 6; k++) U.push(PLAIN[0], PLAIN[1]);
      }
      // Azotea (plana: en la ciudad casi todas lo son).
      const tri = THREE.ShapeUtils.triangulateShape(xs.map((x, i) => new THREE.Vector2(x, zs[i])), []);
      for (const [a, b2, c] of tri) {
        const up = (zs[b2] - zs[a]) * (xs[c] - xs[a]) - (xs[b2] - xs[a]) * (zs[c] - zs[a]) > 0;
        const [p, q2] = up ? [b2, c] : [c, b2];
        V.push(xs[a], top, zs[a], xs[p], top, zs[p], xs[q2], top, zs[q2]);
        for (let k = 0; k < 3; k++) { C.push(roofCol.r, roofCol.g, roofCol.b); U.push(PLAIN[0], PLAIN[1]); }
      }
    }
    for (const { pos: V, col: C, uv: U } of chunks.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, vcBuildings);
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
    }
  }

  // ---------- Parques, bosques y agua (OpenStreetMap) ----------
  // Capas planas apoyadas sobre el terreno (se subdividen para seguirlo; más fino cerca de la carretera,
  // que es lo que se ve) y un índice por celdas de 100 m para saber qué zona hay en cada punto.
  const AREA = 100;
  const nearCells = new Set<string>();
  const areaGrid = new Map<string, number[]>();
  const areaBox = greens.map((a) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < a.p.length; i += 2) { x0 = Math.min(x0, a.p[i]); x1 = Math.max(x1, a.p[i]); z0 = Math.min(z0, a.p[i + 1]); z1 = Math.max(z1, a.p[i + 1]); }
    return [x0, x1, z0, z1];
  });
  function inPoly(P: number[], x: number, z: number) {
    let c = false;
    for (let i = 0, n = P.length / 2, j = n - 1; i < n; j = i++) {
      const xi = P[i * 2], zi = P[i * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  }
  /** Tipo de zona en un punto (el agua manda sobre lo verde), o null. */
  function areaAt(x: number, z: number) {
    const list = areaGrid.get(cell(x, z, AREA));
    if (!list) return null;
    let found: string | null = null;
    for (const i of list) {
      const b = areaBox[i];
      if (x < b[0] || x > b[1] || z < b[2] || z > b[3] || !inPoly(greens[i].p, x, z)) continue;
      if (greens[i].k === 'water') return 'water';
      found = greens[i].k;
    }
    return found;
  }
  if (greens.length || rivers.length) {
    for (let s0 = 0; s0 < route.roadLength; s0 += 50) {
      const p = route.at(s0);
      for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) nearCells.add(cell(p.x + dx * AREA, p.z + dz * AREA, AREA));
    }
    greens.forEach((_, i) => {
      const [x0, x1, z0, z1] = areaBox[i];
      for (let cx = Math.floor(x0 / AREA); cx <= Math.floor(x1 / AREA); cx++)
        for (let cz = Math.floor(z0 / AREA); cz <= Math.floor(z1 / AREA); cz++) {
          const k = `${cx},${cz}`;
          if (!nearCells.has(k)) continue;
          let l = areaGrid.get(k);
          if (!l) areaGrid.set(k, l = []);
          l.push(i);
        }
    });
    const AREA_COL: Record<string, number> = { park: 0x7db85a, pitch: 0x5aa64c, wood: 0x4d7e3b, cemetery: 0x97ab86, water: 0x3d84c4 };
    const LIFT: Record<string, number> = { wood: 0.08, park: 0.12, cemetery: 0.12, pitch: 0.16, river: 0.2, water: 0.22 };
    const layers = new Map<string, { pos: number[]; col: number[] }>();
    let budget = 400_000; // triángulos como mucho entre todas las capas
    const c2 = new THREE.Color();
    const emit = (kind: string, color: number, ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => {
      const key = `${kind}|${Math.floor((ax + bx + cx) / 3 / 400)},${Math.floor((az + bz + cz) / 3 / 400)}`;
      let L = layers.get(key);
      if (!L) layers.set(key, L = { pos: [], col: [] });
      if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) < 0) { [bx, cx] = [cx, bx]; [bz, cz] = [cz, bz]; } // cara hacia arriba
      const lift = LIFT[kind];
      L.pos.push(ax, groundAt(ax, az) + lift, az, bx, groundAt(bx, bz) + lift, bz, cx, groundAt(cx, cz) + lift, cz);
      c2.setHex(color).offsetHSL(0, 0, (hash(Math.round(ax / 9), Math.round(az / 9)) - 0.5) * 0.05);
      for (let k = 0; k < 3; k++) L.col.push(c2.r, c2.g, c2.b);
      budget--;
    };
    /** Triángulo subdividido por su lado más largo hasta ~24 m cerca de la carretera (160 m lejos). */
    const drape = (kind: string, color: number, t0: number[]) => {
      const stack = [t0];
      while (stack.length) {
        const [ax, az, bx, bz, cx, cz] = stack.pop()!;
        const l1 = (bx - ax) ** 2 + (bz - az) ** 2, l2 = (cx - bx) ** 2 + (cz - bz) ** 2, l3 = (ax - cx) ** 2 + (az - cz) ** 2;
        const lim = nearCells.has(cell((ax + bx + cx) / 3, (az + bz + cz) / 3, AREA)) ? 24 : 160;
        const mx = Math.max(l1, l2, l3);
        if (mx > lim * lim && budget > stack.length + 2) {
          if (mx === l1) { const mx2 = (ax + bx) / 2, mz = (az + bz) / 2; stack.push([ax, az, mx2, mz, cx, cz], [mx2, mz, bx, bz, cx, cz]); }
          else if (mx === l2) { const mx2 = (bx + cx) / 2, mz = (bz + cz) / 2; stack.push([ax, az, bx, bz, mx2, mz], [ax, az, mx2, mz, cx, cz]); }
          else { const mx2 = (cx + ax) / 2, mz = (cz + az) / 2; stack.push([ax, az, bx, bz, mx2, mz], [mx2, mz, bx, bz, cx, cz]); }
        } else if (budget > 0) emit(kind, color, ax, az, bx, bz, cx, cz);
      }
    };
    // Lo verde primero y el agua al final (encima). Solo las zonas que tocan la franja visible.
    const order = greens.map((_, i) => i).filter((i) => {
      const [x0, x1, z0, z1] = areaBox[i];
      for (let cx = Math.floor(x0 / AREA); cx <= Math.floor(x1 / AREA); cx++)
        for (let cz = Math.floor(z0 / AREA); cz <= Math.floor(z1 / AREA); cz++) if (nearCells.has(`${cx},${cz}`)) return true;
      return false;
    }).filter((i) => !hd || greens[i].k === 'water') // en realista, lo verde lo ponen el suelo y las plantas
      .sort((a, b) => LIFT[greens[a].k] - LIFT[greens[b].k]);
    for (const i of order) {
      const a = greens[i], P = a.p, n = P.length / 2;
      const contour = Array.from({ length: n }, (_, k) => new THREE.Vector2(P[k * 2], P[k * 2 + 1]));
      let tris: number[][];
      try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { continue; }
      for (const [x, y, z] of tris) drape(a.k, AREA_COL[a.k], [P[x * 2], P[x * 2 + 1], P[y * 2], P[y * 2 + 1], P[z * 2], P[z * 2 + 1]]);
    }
    // Ríos y canales: una cinta del ancho real, en tramos de ≤20 m para seguir el terreno.
    for (const r of rivers) {
      const P = r.p, hw = r.w / 2;
      for (let i = 0; i + 3 < P.length; i += 2) {
        const ax = P[i], az = P[i + 1], bx = P[i + 2], bz = P[i + 3], len = Math.hypot(bx - ax, bz - az);
        if (len < 0.1 || !nearCells.has(cell(ax, az, AREA))) continue;
        const nx = -(bz - az) / len * hw, nz = (bx - ax) / len * hw, k = Math.ceil(len / 20);
        for (let j = 0; j < k; j++) {
          const x0 = ax + (bx - ax) * j / k, z0 = az + (bz - az) * j / k, x1 = ax + (bx - ax) * (j + 1) / k, z1 = az + (bz - az) * (j + 1) / k;
          emit('river', AREA_COL.water, x0 + nx, z0 + nz, x0 - nx, z0 - nz, x1 + nx, z1 + nz);
          emit('river', AREA_COL.water, x0 - nx, z0 - nz, x1 - nx, z1 - nz, x1 + nx, z1 + nz);
        }
      }
    }
    const layerMat = new Map<string, THREE.Material>();
    for (const [key, L] of layers) {
      const kind = key.split('|')[0];
      let m = layerMat.get(kind);
      if (!m) layerMat.set(kind, m = hd ? new THREE.MeshStandardMaterial({ color: 0x1b2b2a, roughness: 0.16, envMap: cielo, envMapIntensity: 0.55, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6 }) : new THREE.MeshLambertMaterial({
        vertexColors: true, flatShading: true, polygonOffset: true,
        polygonOffsetFactor: -1, polygonOffsetUnits: -2 - Math.round(LIFT[kind] * 20),
      }));
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(L.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(L.col, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, m);
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
  }

  // ---------- Carretera ----------
  function ribbon(half: number, lift: number, color: number, keep?: (i: number) => boolean, offset = 0) {
    const v: number[] = [], idx: number[] = [];
    const S = route.samples;
    for (let i = 0; i < S.length; i++) {
      const p = S[i], px = p.dirZ, pz = -p.dirX, cx = p.x + px * offset, cz = p.z + pz * offset;
      v.push(cx + px * half, p.y + lift, cz + pz * half, cx - px * half, p.y + lift, cz - pz * half);
      if (i > 0 && i <= route.roadEnd && (!keep || keep(i))) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 - lift, polygonOffsetUnits: -1 }));
    m.receiveShadow = true;
    return m;
  }
  const R = ST.road;
  const land = lake ? (i: number) => !onBridge(route.samples[i].s) : undefined;
  /** Tramos de ciudad de verdad: se rellenan huecos cortos y se quitan manchas sueltas. */
  const town = (() => {
    if (!city) return () => hd && theme === 'barrio';
    const near = (l: boolean[], n: number, v: boolean) => l.map((_, i) => { for (let k = Math.max(0, i - n); k <= i + n && k < l.length; k++) if (l[k] === v) return v; return !v; });
    const raw = route.samples.map((p) => isUrban(p.x, p.z)), full = near(near(near(near(raw, 9, true), 9, false), 10, false), 10, true);
    return (i: number) => full[i];
  })();
  if (kit) realRoad(); else scene.add(ribbon(R.half, 0.25, R.asphalt, land));
  /** Asfalto con textura; en el campo, hojarasca que se mete por los bordes, y en la ciudad, rayas y banqueta. */
  function realRoad() {
    type Col = [side: number, y: number, a: number, tint?: number];
    const S = route.samples, h = R.half;
    /** ¿Ese punto de la calzada (−1 y 1, los bordes; 0, el centro) cae sobre otro tramo de carretera? Ahí no van rayas ni bordes. */
    const crossed = [-1, 0, 1].map((side) => S.map((p, i) => {
      if (!real || i > route.roadEnd) return -1;
      const x = p.x + p.dirZ * side * (h - 0.3), z = p.z - p.dirX * side * (h - 0.3);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of roadGrid.get(gridKey(x + a * 12, z + b * 12)) ?? []) if (Math.abs(q.s - p.s) > 45 && (q.x - x) ** 2 + (q.z - z) ** 2 < (h + 0.4) ** 2) return q.s;
      return -1;
    }));
    const strip = (cols: Col[], m: THREE.Material, tile: number, keep: (i: number) => boolean = () => true) => {
      const v: number[] = [], uv: number[] = [], c: number[] = [], idx: number[] = [], n = cols.length;
      let across = 0;
      const us = cols.map(([x, y], k) => (k ? across += Math.hypot(x - cols[k - 1][0], y - cols[k - 1][1]) : 0));
      for (let i = 0; i <= route.roadEnd && i < S.length; i++) {
        const p = S[i];
        const dip = crossed[1][i] >= 0 && crossed[1][i] < p.s ? 0.05 : 0; // el segundo tramo pasa por debajo: sin parpadeo
        cols.forEach(([x, y, a, t = 1], k) => { v.push(p.x + p.dirZ * x, p.y + y - dip, p.z - p.dirX * x); uv.push(us[k] / tile, p.s / tile); c.push(t, t, t, a); });
        if (i > 0 && (!land || land(i)) && !(same?.[i] && same[i - 1]) && keep(i)) for (let k = 0; k < n - 1; k++) { const q = i * n + k; idx.push(q, q - n, q + 1, q - n, q - n + 1, q + 1); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 4));
      g.setIndex(idx); g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; scene.add(mesh);
    };
    const free = (side: number, i: number) => crossed[side + 1][i] < 0;
    const both = (cols: Col[], m: THREE.Material, tile: number, keep: (i: number) => boolean = () => true) => {
      strip(cols, m, tile, (i) => keep(i) && free(1, i)); strip(cols.map(([x, ...o]) => [-x, ...o] as Col).reverse(), m, tile, (i) => keep(i) && free(-1, i));
    };
    const country = (i: number) => !town(i);
    if (R.center !== null) strip([[h, 0.2, 1], [h * 0.5, 0.25, 1], [0, 0.27, 1], [-h * 0.5, 0.25, 1], [-h, 0.2, 1]], kit!.surface('asfalto'), 3.2);
    else { const rut: Col[] = [[h, 0.16, 1, 0.75], [h * 0.72, 0.24, 1, 1.05], [h * 0.42, 0.21, 1, 0.8], [h * 0.12, 0.26, 1, 1.15]]; strip([...rut, ...rut.map(([x, ...o]) => [-x, ...o] as Col).reverse()], kit!.surface('tierra'), 2.4); } // camino de tierra con rodadas
    const spill = (tex: typeof air.edge[0], tint: number) => {
      const m = new THREE.MeshLambertMaterial({ map: kit!.tex(tex), color: tint, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))), diffuseColor.rgb, ${tex === 'arena' ? '1.0) * 1.25' : '0.62) * 0.72'};
          diffuseColor.a = smoothstep(0.42, 0.62, vColor.a + (texture2D(map, vMapUv * 0.37).g - 0.3) * 1.1${tex === 'arena' ? ' + (texture2D(map, vMapUv * 0.05).g - 0.24) * 3.0' : ''});`);
      };
      kit!.own.push(m); return m;
    };
    /** Lo que se mete por la orilla; en la costa, arena solo cerca del mar. */
    const low = (i: number) => S[i].y < seaY + 16, side: Col[] = [[h + 1.9, -0.2, 1], [h + 0.2, 0.2, 1], [h - 0.25, 0.225, 0.62], [h - 1.3, 0.25, 0]];
    both(side, spill(...air.edge), 2.4, (i) => country(i) && (theme !== 'isla' || low(i)));
    if (theme === 'isla') both(side, spill('hojarasca', 0xffffff), 2.4, (i) => country(i) && !low(i));
    if (lake) return;
    // Rayas gastadas (no en los caminos de tierra): amarilla al centro (doble y continua fuera de la ciudad) y blancas a los lados.
    const stripe = (color: number) => {
      const m = new THREE.MeshStandardMaterial({ map: kit!.tex('asfalto'), color, transparent: true, depthWrite: false, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', 'float w = texture2D(map, vMapUv).g; diffuseColor.rgb *= 0.55 + w; diffuseColor.a = smoothstep(0.02, 0.12, w + texture2D(map, vMapUv * 0.13).g * 0.5 - 0.06) * 0.88;'); };
      kit!.own.push(m); return m;
    };
    const yellow = stripe(0xe0a020), white = stripe(0xd8d8d0), line = (x: number, w: number): Col[] => [[x + w / 2, 0.285 - Math.abs(x) * 0.015, 1], [x - w / 2, 0.285 - Math.abs(x) * 0.015, 1]];
    if (R.center !== null) {
      strip(line(0, 0.13), yellow, 1.7, (i) => town(i) && free(0, i) && i % 2 === 0);
      both(line(0.13, 0.11), yellow, 1.7, (i) => country(i) && free(0, i));
      both(line(h - 0.42, 0.12), white, 1.7);
    }
    // Banqueta con guarnición; a ratos, pintada de amarillo.
    const walk = kit!.surface('banqueta'), curb = kit!.surface('concreto');
    both([[h + 2.32, -0.3, 1, 0.9], [h + 2.3, 0.4, 1, 0.9], [h + 0.17, 0.38, 1, 0.9]], walk, 3, town);
    both([[h + 0.18, 0.38, 1, 1.25], [h + 0.02, 0.37, 1, 1.25], [h - 0.02, 0.18, 1, 0.8]], curb, 3, town);
    const paint = new THREE.MeshStandardMaterial({ map: kit!.tex('concreto'), color: 0xf0b428, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); kit!.own.push(paint);
    both([[h + 0.16, 0.385, 1], [h + 0.012, 0.375, 1], [h - 0.025, 0.19, 1]], paint, 3, (i) => town(i) && Math.floor(i / 9) % 4 === 1);
  }
  if (R.edge !== null && !hd) { scene.add(ribbon(R.half - 0.2, 0.27, R.edge, land)); scene.add(ribbon(R.half - 0.5, 0.29, R.asphalt, land)); }
  if (R.center !== null && !hd) scene.add(ribbon(0.12, 0.31, R.center, (i) => Math.floor(i / 2) % 2 === 0 && (!land || land(i))));
  // Aceras; con edificios reales, solo en los tramos de ciudad.
  const urbanAt = (i: number) => !osm || isUrban(route.samples[i].x, route.samples[i].z);
  if (!hd && (theme === 'barrio' || osm)) for (const side of [-1, 1]) scene.add(ribbon(1.1, 0.33, 0xc9ccd3, osm ? urbanAt : undefined, side * (R.half + 1.1)));

  scene.add(arch(route, 0, t('SALIDA · META'), lake && hd ? '#3a2616' : '#f5c518', lake && hd ? '#f3dfb4' : '#11161f', lake ? kit?.surface('tabla') : undefined));
  if (route.maxY - route.minY > 25) scene.add(arch(route, route.summit.s, t('CIMA · {0} m', Math.round(route.summit.y - route.minY)), '#ff4d6d', '#ffffff'));
  if (route.turnS !== null) scene.add(arch(route, route.turnS - 8, t('GIRO · VUELTA'), '#2a9d8f', '#ffffff'));

  // Hitos kilométricos.
  const kmMat = new Map<number, THREE.Material>();
  for (let km = 1; km * 1000 < route.roadLength - 150; km++) {
    const p = route.at(km * 1000);
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.3, 0.15), mat(0xeef1f6)); post.position.y = 0.65;
    const m = new THREE.MeshBasicMaterial({ map: bannerTexture(`${km} km`, '#11161f', '#f5c518', 160, 80, 44) });
    kmMat.set(km, m);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.6), m); sign.position.y = 1.55;
    g.add(post, sign);
    const off = R.half + (theme === 'barrio' ? 2.6 : 1.2);
    g.position.set(p.x + p.dirZ * off, p.y, p.z - p.dirX * off);
    g.rotation.y = Math.atan2(p.dirX, p.dirZ) + Math.PI;
    scene.add(g);
  }

  // ---------- Colocación de paisaje ----------
  // Las rutas reales largas reparten el paisaje en más kilómetros: se escala para que no quede vacío.
  const density = real ? Math.min(2.5, Math.max(0.6, route.roadLength / 12000)) : 1;
  function place(count: number, ok: (x: number, z: number, h: number, d: number) => boolean, minD = 9) {
    const out: THREE.Vector3[] = [];
    for (let tries = 0; out.length < count && tries < count * 12; tries++) {
      const x = minX - 300 + rnd() * (W - 800), z = minZ - 300 + rnd() * (D - 800);
      if (!free(x, z)) continue;
      const r = nearestRoad(route, x, z);
      if (r.d < minD) continue;
      const h = terrainHeight(x, z);
      if (ok(x, z, h, r.d)) out.push(new THREE.Vector3(x, h, z));
    }
    return out;
  }
  /** Como place(), pero muestreando junto a la carretera (más denso cerca, que es lo que se ve). */
  function placeNear(count: number, minD: number, maxD: number, ok: (x: number, z: number, h: number, d: number) => boolean = () => true) {
    const out: THREE.Vector3[] = [];
    count = Math.round(count * density);
    for (let tries = 0; out.length < count && tries < count * 6; tries++) {
      const p = route.at(rnd() * route.roadLength), off = (rnd() < 0.5 ? -1 : 1) * (minD + (maxD - minD) * rnd() ** 1.6);
      const x = p.x + p.dirZ * off, z = p.z - p.dirX * off;
      if (!free(x, z)) continue;
      const r = nearestRoad(route, x, z);
      if (r.d < minD) continue;
      const h = terrainHeight(x, z);
      if (ok(x, z, h, r.d)) out.push(new THREE.Vector3(x, h, z));
    }
    return out;
  }
  /** Puntos a lo largo de la carretera, a un lado, mirando hacia ella. */
  function roadside(every: number, offset: () => number, side: -1 | 1 | 0, minClear: number, chance = 1) {
    const out: { p: THREE.Vector3; yaw: number }[] = [];
    for (let s = 40; s < route.roadLength - 40; s += every) {
      if (rnd() > chance) continue;
      const p = route.at(s), sd = side || (rnd() < 0.5 ? -1 : 1), off = sd * offset();
      const x = p.x + p.dirZ * off, z = p.z - p.dirX * off;
      if (osm && blockedCells.has(cell(x, z, BLOCK))) continue;
      if (nearestRoad(route, x, z).d < minClear) continue;
      out.push({ p: new THREE.Vector3(x, p.y - 0.4, z), yaw: Math.atan2(p.dirX, p.dirZ) + (sd > 0 ? -Math.PI / 2 : Math.PI / 2) });
    }
    return out;
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  const vcMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  /** Malla instanciada: geometría con color por vértice (o un color), escala, giro y tinte por ejemplar. */
  function instanced(geo: THREE.BufferGeometry, color: number | null, spots: THREE.Vector3[], o: {
    size?: (i: number) => number | THREE.Vector3; yaw?: (i: number) => number; tint?: number[]; shadow?: boolean; yOff?: number;
  } = {}) {
    if (!spots.length) { geo.dispose(); return; }
    const material = color === null ? vcMat : mat(color);
    const im = new THREE.InstancedMesh(geo, material, spots.length);
    spots.forEach((p, i) => {
      const s = o.size?.(i) ?? 1;
      const sv = typeof s === 'number' ? sc.set(s, s, s) : sc.copy(s);
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, o.yaw ? o.yaw(i) : rnd() * Math.PI * 2);
      m4.compose(new THREE.Vector3(p.x, p.y + (o.yOff ?? 0) * sv.y, p.z), q, sv);
      im.setMatrixAt(i, m4);
      if (o.tint) im.setColorAt(i, col.setHex(o.tint[Math.floor(rnd() * o.tint.length)]));
    });
    im.castShadow = o.shadow ?? true; im.receiveShadow = true;
    scene.add(im);
  }
  const sizes = (k: number, lo: number, hi: number) => Array.from({ length: k }, () => lo + rnd() * (hi - lo));

  // Modelos de paisaje (unidad aprox. en metros; el origen está en el suelo).
  const pineGeo = () => merged([
    part(new THREE.CylinderGeometry(0.35, 0.45, 2.4, 5), 0x7a5232, 0, 1.2),
    part(new THREE.ConeGeometry(2.2, 4.2, 6), 0x2f8f4e, 0, 4.2),
    part(new THREE.ConeGeometry(1.6, 3.2, 6), 0x3aa35a, 0, 6.4),
  ]);
  const roundTreeGeo = (leaf: number) => merged([
    part(new THREE.CylinderGeometry(0.3, 0.4, 3, 5), 0x7a5232, 0, 1.5),
    part(new THREE.IcosahedronGeometry(2.4, 0), leaf, 0, 4.4),
  ]);
  const blockTreeGeo = () => merged([
    part(new THREE.BoxGeometry(0.6, 3, 0.6), 0x7a5232, 0, 1.5),
    part(new THREE.BoxGeometry(3.2, 3.2, 3.2), 0x56c46a, 0, 4.2),
  ]);
  const palmGeo = () => {
    const ps: Part[] = [];
    for (let i = 0; i < 4; i++) ps.push(part(new THREE.CylinderGeometry(0.22, 0.28, 1.9, 5), 0x9a7448, i * 0.18, 0.95 + i * 1.8, 0, 0, 0, -0.1 * i));
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      ps.push(part(new THREE.BoxGeometry(0.7, 0.08, 3.4), i % 2 ? 0x2f9a3f : 0x3cb14c, 0.6 + Math.sin(ang) * 1.5, 7.4, Math.cos(ang) * 1.5, 0.35, ang, 0));
    }
    ps.push(part(new THREE.IcosahedronGeometry(0.35, 0), 0x6b4a2a, 0.6, 7.3, 0));
    return merged(ps);
  };
  const rockGeo = (color: number) => merged([part(new THREE.DodecahedronGeometry(1.4, 0), color, 0, 0.4)]);

  // ---------- Árboles de parques y bosques reales ----------
  // Se siembran junto a la carretera (lo que se ve): denso en bosques, salteado en parques y panteones,
  // nada en canchas ni en el agua, y nunca dentro de un edificio ni sobre la calzada.
  if (greens.length && !hd) {
    const woods: THREE.Vector3[] = [], parkTrees: THREE.Vector3[] = [];
    const CHANCE: Record<string, number> = { wood: 1, park: 0.5, cemetery: 0.3 };
    for (let s0 = 20; s0 < route.roadLength - 20 && woods.length + parkTrees.length < 16000; s0 += 3) {
      const p = route.at(s0), off = (rnd() < 0.5 ? -1 : 1) * (R.half + 4 + 230 * rnd() ** 1.5);
      const x = p.x + p.dirZ * off, z = p.z - p.dirX * off;
      const k = areaAt(x, z);
      if (!k || rnd() > (CHANCE[k] ?? 0)) continue;
      if (blockedCells.has(cell(x, z, BLOCK)) || nearestRoad(route, x, z).d < R.half + 3) continue;
      (k === 'wood' ? woods : parkTrees).push(new THREE.Vector3(x, groundAt(x, z), z));
    }
    const ws = sizes(woods.length, 0.8, 1.6);
    instanced(pineGeo(), null, woods, { size: (i) => ws[i] });
    const pt = sizes(parkTrees.length, 1.1, 2.0);
    instanced(roundTreeGeo(0x5bb84a), null, parkTrees, { size: (i) => pt[i], tint: [0xffffff, 0xd9ffcc, 0xc4e8b0, 0xffe9b0] });
  }

  // ---------- Paisaje por tema ----------
  const near = (d: number) => d < 140 || rnd() < 0.25;
  if (kit && cielo) scenery(kit, cielo);
  else if (theme === 'isla') {
    const pines = [...placeNear(900, R.half + 4, 200, (x, z, h) => h > seaY + 4 && h < seaY + 160 && fbm(x / 120, z / 120) > 0.38),
      ...place(500, (x, z, h, d) => h > seaY + 4 && h < 150 && near(d) && fbm(x / 120, z / 120) > 0.42)];
    const ps = sizes(pines.length, 0.8, 1.7);
    instanced(pineGeo(), null, pines, { size: (i) => ps[i] });
    const blocky = [...placeNear(500, R.half + 4, 160, (x, z, h) => h > seaY + 3 && fbm(x / 120 + 9, z / 120) > 0.4),
      ...place(250, (x, z, h, d) => h > seaY + 3 && h < 110 && near(d) && fbm(x / 120 + 9, z / 120) > 0.45)];
    const bs = sizes(blocky.length, 0.9, 1.7);
    instanced(blockTreeGeo(), null, blocky, { size: (i) => bs[i] });
    const palms = place(140, (_x, _z, h, d) => h > seaY + 1.5 && h < seaY + 9 && d < 200);
    const pls = sizes(palms.length, 0.8, 1.2);
    instanced(palmGeo(), null, palms, { size: (i) => pls[i] });
    instanced(rockGeo(0x9aa0ad), null, place(260, (_x, _z, h) => h > seaY + 1), { size: () => 0.5 + rnd() * 1.6 });
    instanced(new THREE.BoxGeometry(0.35, 0.35, 0.35), 0xff7aa8, placeNear(600, R.half + 2, 60, (_x, _z, h) => h > seaY + 3), { yOff: 0.5, shadow: false });
    // Faro en la costa, cerca de la salida.
    const s0 = route.at(route.length * 0.04), out = Math.sign(s0.x * s0.dirZ - s0.z * s0.dirX) || 1;
    for (let d = 60; d < 400; d += 10) {
      const x = s0.x + s0.dirZ * out * d, z = s0.z - s0.dirX * out * d, h = terrainHeight(x, z);
      if (h < seaY + 3) {
        const lh = new THREE.Mesh(merged([
          part(new THREE.CylinderGeometry(2.2, 3, 4, 8), 0xffffff, 0, 2), part(new THREE.CylinderGeometry(1.9, 2.2, 4, 8), 0xe63946, 0, 6),
          part(new THREE.CylinderGeometry(1.6, 1.9, 4, 8), 0xffffff, 0, 10), part(new THREE.CylinderGeometry(1.4, 1.6, 3, 8), 0xe63946, 0, 13.5),
          part(new THREE.CylinderGeometry(1.5, 1.5, 1.6, 8), 0xfff3b0, 0, 15.8), part(new THREE.ConeGeometry(1.9, 1.8, 8), 0x1d2433, 0, 17.5),
        ]), vcMat);
        lh.position.set(x, Math.max(h, seaY) - 0.5, z); lh.castShadow = true;
        scene.add(lh);
        break;
      }
    }
  } else if (theme === 'barrio') {
    // Filas de casas de dos plantas a ambos lados, mirando a la calle: acera, valla, jardín y casa.
    const walk = R.half + 2.2; // borde exterior de la acera
    const houses: { p: THREE.Vector3; yaw: number; sz: THREE.Vector3; dirX: number; dirZ: number }[] = [];
    const row = (every: number, yard: number, chance: number) => {
      for (let s = 30; s < route.roadLength - 30; s += every) for (const side of [-1, 1]) {
        if (rnd() > chance) continue;
        const q = route.at(s + (rnd() - 0.5) * 4), sz = new THREE.Vector3(1.2 + rnd() * 0.3, 1.15 + rnd() * 0.45, 1.1 + rnd() * 0.25);
        const off = side * (walk + yard + 3.5 * sz.z), x = q.x + q.dirZ * off, z = q.z - q.dirX * off;
        if (nearestRoad(route, x, z).d < walk + yard + 2) continue;
        houses.push({ p: new THREE.Vector3(x, q.y - 0.4, z), yaw: Math.atan2(q.dirX, q.dirZ) + (side > 0 ? -Math.PI / 2 : Math.PI / 2), sz, dirX: q.dirX, dirZ: q.dirZ });
      }
    };
    if (!osm) {           // con edificios reales no se inventan casas
      row(17, 6, 0.9);    // primera fila
      row(21, 34, 0.75);  // segunda fila, detrás de los jardines
    }
    const houseSpots = houses.map((h) => h.p), hy = houses.map((h) => h.yaw), hs = houses.map((h) => h.sz);
    instanced(merged([
      part(new THREE.BoxGeometry(8, 5, 7), 0xffffff, 0, 2.5),
      part(new THREE.BoxGeometry(1.4, 2.4, 0.1), 0x5a3a22, 0, 1.2, 3.52),
      part(new THREE.BoxGeometry(1.6, 1.3, 0.1), 0x9fd3ff, -2.6, 3.4, 3.52), part(new THREE.BoxGeometry(1.6, 1.3, 0.1), 0x9fd3ff, 2.6, 3.4, 3.52),
      part(new THREE.BoxGeometry(1.4, 1.1, 0.1), 0x9fd3ff, 2.6, 1.3, 3.52), part(new THREE.BoxGeometry(1.4, 1.1, 0.1), 0x9fd3ff, -2.6, 1.3, 3.52),
      part(new THREE.BoxGeometry(1.2, 1.1, 0.1), 0x9fd3ff, -4.02, 3.4, 0, 0, Math.PI / 2), part(new THREE.BoxGeometry(1.2, 1.1, 0.1), 0x9fd3ff, 4.02, 3.4, 0, 0, Math.PI / 2),
      part(new THREE.BoxGeometry(2.4, 0.15, 1.2), 0x8a8f9c, 0, 2.5, 4.1), // tejadillo de la entrada
    ]), null, houseSpots, { yaw: (i) => hy[i], size: (i) => hs[i], tint: [0xfff1d6, 0xffd6c9, 0xd9ecff, 0xe2f5d6, 0xfff7b3, 0xf1dcff, 0xffffff, 0xf3d1a8] });
    const roof = new THREE.ConeGeometry(6.6, 3.2, 4); roof.rotateY(Math.PI / 4); roof.translate(0, 6.6, 0); roof.scale(1, 1, 0.9);
    instanced(merged([part(roof, 0xffffff), part(new THREE.BoxGeometry(0.7, 2.2, 0.7), 0x9a5a3a, 2.2, 7.4, -1)]), null, houseSpots,
      { yaw: (i) => hy[i], size: (i) => hs[i], tint: [0xc0392b, 0x8e4a2f, 0x4a5568, 0x2f6f8f, 0x6b4a2a] });
    // Valla blanca al borde de la acera y coche en la entrada, solo en la primera fila.
    const front = houses.filter((h) => nearestRoad(route, h.p.x, h.p.z).d < walk + 16);
    const fence: Part[] = [part(new THREE.BoxGeometry(11, 0.12, 0.08), 0xffffff, 0, 0.75, 0), part(new THREE.BoxGeometry(11, 0.12, 0.08), 0xffffff, 0, 0.4, 0)];
    for (let k = -5; k <= 5; k++) if (k !== 0) fence.push(part(new THREE.BoxGeometry(0.14, 1, 0.14), 0xffffff, k, 0.5, 0));
    /** Punto a `d` m delante de la fachada (el +z local de la casa mira a la calle) y `along` m calle abajo. */
    const toward = (h: typeof houses[number], d: number, along = 0) =>
      new THREE.Vector3(h.p.x + Math.sin(h.yaw) * d + h.dirX * along, h.p.y, h.p.z + Math.cos(h.yaw) * d + h.dirZ * along);
    const fenceSpots = front.map((h) => toward(h, 3.5 * h.sz.z + 5.4));
    instanced(merged(fence), null, fenceSpots, { yaw: (i) => front[i].yaw });
    const parked = front.filter(() => rnd() < 0.5);
    const car = merged([
      part(new THREE.BoxGeometry(1.9, 0.8, 4.2), 0xffffff, 0, 0.75), part(new THREE.BoxGeometry(1.7, 0.7, 2.2), 0xbfe3ff, 0, 1.45, -0.2),
      ...[-1, 1].flatMap((sx) => [-1.3, 1.3].map((sz) => part(new THREE.CylinderGeometry(0.38, 0.38, 0.3, 8), 0x14171f, sx * 0.9, 0.38, sz, 0, 0, Math.PI / 2))),
    ]);
    const carTints = [0xe63946, 0x2b6cff, 0xf5c518, 0xffffff, 0x2a9d8f, 0x1d2433, 0xff8c42, 0x8a8f9c];
    instanced(car.clone(), null, parked.map((h) => toward(h, 3.5 * h.sz.z + 2.6, 6.8)), { yaw: (i) => parked[i].yaw, tint: carTints });
    // Farolas alternas a cada lado y árboles de alineación en la acera (de 10 a 14 m).
    const lamps = [...roadside(46, () => walk - 0.4, 1, R.half), ...roadside(46, () => walk - 0.4, -1, R.half)].filter((l) => !osm || isUrban(l.p.x, l.p.z));
    instanced(merged([
      part(new THREE.CylinderGeometry(0.1, 0.14, 6.5, 6), 0x3b4252, 0, 3.25), part(new THREE.BoxGeometry(0.1, 0.1, 1.6), 0x3b4252, 0, 6.5, 0.8),
      part(new THREE.BoxGeometry(0.45, 0.2, 0.6), 0xfff3b0, 0, 6.4, 1.5),
    ]), null, lamps.map((l) => l.p), { yaw: (i) => lamps[i].yaw });
    const street = [...roadside(15, () => walk - 0.9, 1, R.half, 0.8), ...roadside(15, () => walk - 0.9, -1, R.half, 0.8)].map((x) => x.p);
    const sts = sizes(street.length, 1.5, 2.1);
    instanced(roundTreeGeo(0x5bb84a), null, street, { size: (i) => sts[i], tint: [0xffffff, 0xd9ffcc, 0xc4e8b0, 0xffe9b0] });
    const trees = place(700, (_x, _z, _h, d) => d < 320 && d > walk + 14, walk + 14);
    const ts = sizes(trees.length, 1.3, 2.2);
    instanced(roundTreeGeo(0x5bb84a), null, trees, { size: (i) => ts[i], tint: [0xffffff, 0xd9ffcc, 0xc4e8b0, 0xffe9b0, 0xffd0a0] });
    instanced(pineGeo(), null, place(250, (_x, _z, _h, d) => d < 300 && d > walk + 14, walk + 14), { size: () => 1.3 + rnd() * 0.9 });
    const hedges = placeNear(500, walk + 1.5, 40);
    instanced(new THREE.BoxGeometry(2.6, 1.2, 1.1), 0x3f8f3a, hedges, { yOff: 0.5 });
    // Torre de agua y parque junto a la salida.
    const s1 = route.at(220), offP = R.half + 46;
    const tower = new THREE.Mesh(merged([
      ...[[-3, -3], [3, -3], [-3, 3], [3, 3]].map(([x, z]) => part(new THREE.CylinderGeometry(0.3, 0.3, 22, 5), 0x8a8f9c, x, 11, z)),
      part(new THREE.CylinderGeometry(6, 6, 7, 12), 0xd9ecff, 0, 25.5), part(new THREE.ConeGeometry(6.3, 3, 12), 0x4a5568, 0, 30.5),
    ]), vcMat);
    tower.position.set(s1.x + s1.dirZ * offP, s1.y - 0.6, s1.z - s1.dirX * offP); tower.castShadow = true;
    if (!osm) scene.add(tower);
  } else if (theme === 'bosque') {
    if (lake) { // versión ligera del lago: agua lisa y el mismo puente, sin texturas
      const pool = new THREE.Mesh(new THREE.CircleGeometry(lake.r * 1.35, 40), new THREE.MeshLambertMaterial({ color: ST.far, transparent: true, opacity: 0.92 }));
      pool.rotation.x = -Math.PI / 2; pool.position.set(lake.x, lake.y, lake.z);
      scene.add(pool, bridge(route, lake.s0, lake.s1, R.half, rnd, () => mat(0x9a6a40)));
    }
    const dense = (x: number, z: number) => fbm(x / 140, z / 140) > 0.33;
    // Pinos de 14 a 26 m pegados a la carretera: de dentro se ve un túnel de bosque, no un prado.
    const pines = [...placeNear(3400, R.half + 2.6, 170, (x, z, h) => h > seaY + 3 && (dense(x, z) || rnd() < 0.6)),
      ...place(1000, (x, z, h) => h > seaY + 3 && h < seaY + 220 && dense(x, z), R.half + 3),
      ...placeNear(4200, R.half + 2.6, 45, (_x, _z, h) => h > seaY + 3)]; // franja cerrada junto al asfalto
    const ps = sizes(pines.length, 1.7, 3.1);
    instanced(pineGeo(), null, pines, { size: (i) => ps[i], tint: [0xffffff, 0xcfe8d0, 0xb8d8b0] });
    const broad = placeNear(1200, R.half + 3, 150, (x, z, h) => h > seaY + 3 && !dense(x + 40, z));
    const bs = sizes(broad.length, 1.5, 2.5);
    instanced(merged([part(new THREE.IcosahedronGeometry(1.3, 0), 0x3b7d34, 0, 0.7), part(new THREE.IcosahedronGeometry(0.9, 0), 0x4a9a44, 1, 0.5, 0.3)]),
      null, placeNear(1400, R.half + 2, 30, (_x, _z, h) => h > seaY + 2), { size: () => 0.7 + rnd() * 0.9, tint: [0xffffff, 0xd8f5c8, 0xc8e0a0] });
    instanced(roundTreeGeo(0x4c9a3f), null, broad, { size: (i) => bs[i], tint: [0xffffff, 0xe0ffd0, 0xffe3a0, 0xffc890] });
    instanced(merged([part(new THREE.CylinderGeometry(0.12, 0.16, 0.5, 6), 0xf4efe0, 0, 0.25), part(new THREE.ConeGeometry(0.42, 0.35, 7), 0xd7263d, 0, 0.6)]),
      null, placeNear(500, R.half + 1.5, 40, (_x, _z, h) => h > seaY + 2), { size: () => 0.8 + rnd() * 1.1, shadow: false });
    instanced(merged([part(new THREE.CylinderGeometry(0.4, 0.45, 5, 6), 0x6b4a2a, 0, 0.4, 0, 0, 0, Math.PI / 2)]),
      null, placeNear(220, R.half + 3, 80, (_x, _z, h) => h > seaY + 2));
    instanced(merged([part(new THREE.ConeGeometry(0.9, 0.7, 5), 0x3f9a3a, 0, 0.3)]), null,
      placeNear(1800, R.half + 1, 35, (_x, _z, h) => h > seaY + 2), { size: () => 0.7 + rnd() * 0.8, shadow: false, tint: [0xffffff, 0xd8f5c8] });
    instanced(rockGeo(0x7d8576), null, place(300, (_x, _z, h) => h > seaY + 1), { size: () => 0.4 + rnd() * 1.8 });
    // Cabañas de madera.
    const cab = roadside(700, () => R.half + 16, 0, R.half + 12, 0.9);
    instanced(merged([
      part(new THREE.BoxGeometry(6, 3.4, 5), 0x8a5a33, 0, 1.7), part(new THREE.BoxGeometry(1.2, 2, 0.1), 0x4a2f1a, 0, 1, 2.52),
      part(new THREE.BoxGeometry(1.2, 1, 0.1), 0xffd27a, 1.9, 2, 2.52), part(new THREE.CylinderGeometry(0.01, 4.6, 2.6, 4), 0x5a3a22, 0, 4.7, 0, 0, Math.PI / 4),
      part(new THREE.BoxGeometry(0.6, 2, 0.6), 0x8a8f9c, -1.8, 5, -1),
    ]), null, cab.map((c) => c.p), { yaw: (i) => cab[i].yaw, size: () => 1.35 });
    // Ciervos pastando entre los árboles.
    const deer = placeNear(70, R.half + 7, 70, (_x, _z, h) => h > seaY + 2);
    instanced(merged([
      part(new THREE.BoxGeometry(0.42, 0.55, 1.25), 0xa0703f, 0, 1.05), ...[[-0.14, -0.48], [0.14, -0.48], [-0.14, 0.48], [0.14, 0.48]].map(([x, z]) => part(new THREE.BoxGeometry(0.09, 0.82, 0.09), 0x7a5232, x, 0.41, z)),
      part(new THREE.BoxGeometry(0.18, 0.55, 0.2), 0xa0703f, 0, 1.45, 0.62, -0.5), part(new THREE.BoxGeometry(0.2, 0.22, 0.38), 0x8a5e34, 0, 1.68, 0.86),
      part(new THREE.BoxGeometry(0.16, 0.16, 0.08), 0xf4efe0, 0, 1.2, -0.66), part(new THREE.BoxGeometry(0.05, 0.35, 0.05), 0x5a3a22, -0.08, 1.92, 0.78, 0, 0, 0.3), part(new THREE.BoxGeometry(0.05, 0.35, 0.05), 0x5a3a22, 0.08, 1.92, 0.78, 0, 0, -0.3),
    ]), null, deer, { size: () => 0.9 + rnd() * 0.3, tint: [0xffffff, 0xe8d0b0] });
  } else if (theme === 'desierto') {
    // Mesetas rojas a lo lejos (cilindros de techo plano con estratos).
    const mesas = place(70, (_x, _z, _h, d) => d > 160 && d < 1100, 160);
    instanced(merged([
      part(new THREE.CylinderGeometry(1, 1.12, 0.35, 7), 0xb5532f, 0, 0.175), part(new THREE.CylinderGeometry(0.96, 1, 0.3, 7), 0xd9824f, 0, 0.5),
      part(new THREE.CylinderGeometry(0.9, 0.96, 0.25, 7), 0xc0623a, 0, 0.775), part(new THREE.CylinderGeometry(0.86, 0.9, 0.1, 7), 0xe9a066, 0, 0.95),
    ]), null, mesas, { size: () => { const r = 35 + rnd() * 90; return new THREE.Vector3(r, 25 + rnd() * 70, r * (0.7 + rnd() * 0.6)); }, yOff: -0.02 });
    // Cactus saguaro.
    const cacti = placeNear(1600, R.half + 2.5, 220);
    instanced(merged([
      part(new THREE.CylinderGeometry(0.35, 0.4, 4.4, 6), 0x3f9d4a, 0, 2.2),
      part(new THREE.CylinderGeometry(0.22, 0.22, 1.2, 6), 0x3f9d4a, 0.8, 1.8, 0, 0, 0, Math.PI / 2), part(new THREE.CylinderGeometry(0.22, 0.25, 1.6, 6), 0x3f9d4a, 1.3, 2.6),
      part(new THREE.CylinderGeometry(0.2, 0.2, 1, 6), 0x3f9d4a, -0.7, 2.6, 0, 0, 0, Math.PI / 2), part(new THREE.CylinderGeometry(0.2, 0.22, 1.2, 6), 0x3f9d4a, -1.1, 3.2),
    ]), null, cacti, { size: () => 0.7 + rnd() * 0.9, tint: [0xffffff, 0xd9f0c0, 0xc0e0a8] });
    instanced(merged([part(new THREE.IcosahedronGeometry(0.7, 0), 0x9c7a3c, 0, 0.35)]), null,
      placeNear(1400, R.half + 1.5, 150), { size: () => 0.5 + rnd(), shadow: false, tint: [0xffffff, 0xc8b080] });
    instanced(rockGeo(0xb5603a), null, place(400, () => true, R.half + 2), { size: () => 0.4 + rnd() * 2.4 });
    // Oasis con palmeras junto a la salida.
    const s1 = route.at(route.length - 260);
    const oasis: THREE.Vector3[] = [];
    for (let i = 0; i < 9; i++) {
      const off = R.half + 10 + rnd() * 25, x = s1.x + s1.dirZ * off + (rnd() - 0.5) * 30, z = s1.z - s1.dirX * off + (rnd() - 0.5) * 30;
      oasis.push(new THREE.Vector3(x, terrainHeight(x, z), z));
    }
    instanced(palmGeo(), null, oasis, { size: () => 0.9 + rnd() * 0.4 });
    const pool = new THREE.Mesh(new THREE.CircleGeometry(9, 10), new THREE.MeshLambertMaterial({ color: 0x2fa6c9 }));
    pool.rotation.x = -Math.PI / 2;
    const off = R.half + 26;
    pool.position.set(s1.x + s1.dirZ * off, terrainHeight(s1.x + s1.dirZ * off, s1.z - s1.dirX * off) + 0.15, s1.z - s1.dirX * off);
    scene.add(pool);
  } else {
    // Selva: palmeras, árboles gigantes, helechos y flores; templo en lo más alto.
    const palms = placeNear(1100, R.half + 3, 140, (_x, _z, h) => h > seaY + 1.5);
    const pls = sizes(palms.length, 0.8, 1.5);
    instanced(palmGeo(), null, palms, { size: (i) => pls[i] });
    const giants = [...placeNear(1300, R.half + 6, 200, (_x, _z, h) => h > seaY + 3), ...place(500, (_x, _z, h) => h > seaY + 3, R.half + 6)];
    const gs = sizes(giants.length, 0.9, 1.8);
    instanced(merged([
      part(new THREE.CylinderGeometry(0.5, 0.8, 9, 6), 0x6b4a2a, 0, 4.5),
      part(new THREE.IcosahedronGeometry(3.6, 0), 0x1f7a35, 0, 9.5), part(new THREE.IcosahedronGeometry(2.8, 0), 0x2f9a3f, 2.2, 8.2, 1),
      part(new THREE.IcosahedronGeometry(2.6, 0), 0x23883a, -2, 8.6, -1.2),
    ]), null, giants, { size: (i) => gs[i], tint: [0xffffff, 0xd0f0c0, 0xbfe6d0] });
    instanced(merged([0, 1, 2, 3, 4].map((i) => part(new THREE.BoxGeometry(0.5, 0.06, 2), 0x2fae4a, Math.sin(i * 1.26) * 0.8, 0.45, Math.cos(i * 1.26) * 0.8, 0.5, i * 1.26, 0))),
      null, placeNear(3000, R.half + 3, 45, (_x, _z, h) => h > seaY + 1), { size: () => 0.7 + rnd() * 0.8, shadow: false, tint: [0xffffff, 0xc8f0a8, 0x9fd8a0] });
    instanced(new THREE.BoxGeometry(0.4, 0.4, 0.4), 0xffffff, placeNear(900, R.half + 1, 30, (_x, _z, h) => h > seaY + 1),
      { yOff: 0.6, shadow: false, tint: [0xff7a3d, 0xff3d7a, 0xb04dff, 0xffd23d] });
    instanced(rockGeo(0x6f7a5a), null, place(250, (_x, _z, h) => h > seaY + 1), { size: () => 0.5 + rnd() * 1.5 });
    // Templo escalonado junto a la cima y columnas rotas por el camino.
    const top = route.at(route.summit.s), side = R.half + 28;
    const tx = top.x + top.dirZ * side, tz = top.z - top.dirX * side;
    const temple = new THREE.Mesh(merged([
      ...[0, 1, 2, 3, 4].map((i) => part(new THREE.BoxGeometry(22 - i * 4, 3, 22 - i * 4), i % 2 ? 0x8f9a7a : 0x7d8a6a, 0, 1.5 + i * 3)),
      part(new THREE.BoxGeometry(4, 4, 4), 0x6b775a, 0, 17), part(new THREE.BoxGeometry(1.6, 2.4, 0.2), 0x2a2f22, 0, 16.4, 2.02),
      part(new THREE.BoxGeometry(4, 14, 2), 0x9aa585, 0, 7, 11.5, -0.85),
    ]), vcMat);
    temple.position.set(tx, terrainHeight(tx, tz) - 0.8, tz);
    temple.rotation.y = Math.atan2(top.dirX, top.dirZ) - Math.PI / 2;
    temple.castShadow = true; temple.receiveShadow = true;
    scene.add(temple);
    const cols = roadside(350, () => R.half + 2.5, 0, R.half + 1, 0.7);
    instanced(merged([part(new THREE.BoxGeometry(1, 0.4, 1), 0x7d8a6a, 0, 0.2), part(new THREE.CylinderGeometry(0.35, 0.4, 2.6, 6), 0x9aa585, 0, 1.7)]),
      null, cols.map((c) => c.p), { size: () => new THREE.Vector3(1, 0.5 + rnd(), 1) });
  }

  /** Paisaje realista de cada tema: plantas (bosque.ts), sitios (lugares.ts) y, con edificios reales, la ciudad (ciudad.ts). */
  function scenery(kit: NonNullable<ReturnType<typeof createKit>>, cielo: THREE.Texture) {
    const dist = (x: number, z: number) => roadNear(x, z).d, high = (x: number, z: number) => groundAt(x, z) - route.minY, yawSky = scene.backgroundRotation.y;
    const mats = pieceMats(kit, cielo, yawSky), UP = THREE.Object3D.DEFAULT_UP;
    const ctx: ForestCtx = { fineShadow: (sun as SunLight).shadow.getCamera(0), scene, route, half: R.half, rnd, kit, groundAt, roadDist: dist, fbm, lake: lake ?? undefined, wild: () => 1, same, props: [],
      firShare: (x, z) => fbm(x / 160 - 20, z / 160 + 9) > 0.5 ? 0.75 : 0.2 };
    const spot = (s: number, off: number) => { const p = route.at(s), x = p.x + p.dirZ * off, z = p.z - p.dirX * off; return { x, z, y: groundAt(x, z), yaw: Math.atan2(p.dirX, p.dirZ) + (off > 0 ? -Math.PI / 2 : Math.PI / 2) }; };
    const put = (g: THREE.Object3D, o: { x: number; y: number; z: number; yaw: number }) => { g.position.set(o.x, o.y, o.z); g.setRotationFromAxisAngle(UP, o.yaw); scene.add(g); };
    /** Sitios sueltos a los lados de la carretera, apoyados en el suelo. */
    const scatter = (n: number, lo: number, hi: number) => placeNear(n, lo, hi).map((p) => ({ x: p.x, z: p.z, y: groundAt(p.x, p.z), yaw: rnd() * 6.3 }));
    /** Lugar que ocupa un sitio grande: ahí no crecen árboles. */
    const keep: { x: number; z: number; r: number }[] = [], open = (x: number, z: number) => keep.every((k) => Math.hypot(k.x - x, k.z - z) > k.r);
    const seaside = route.samples.map((p, i) => ({ s: p.s, i })).filter(({ i }) => sea && i < route.roadEnd && route.samples[i].y < seaY + 10);

    if (theme === 'isla') {
      /** De qué lado de la carretera queda el mar. */
      const seaward = (s: number) => { const p = route.at(s); return Math.sign(p.x * p.dirZ - p.z * p.dirX) || 1; };
      ctx.flora = 'costa'; if (sea) ctx.sea = seaY;
      // Hacia el mar la vegetación se abre para que se vea el agua; en la subida, a ratos, como miradores.
      ctx.wild = (x, z) => !open(x, z) ? 0 : sea && !roadNear(x, z).inside && (groundAt(x, z) < seaY + 14 || fbm(x / 210 + 7, z / 210) < 0.5) ? 0.1 : 0.85;
      ctx.firShare = (x, z) => 0.75 * smooth(35, 95, high(x, z));
      ctx.palms = seaside.filter(({ i }) => i % 3 === 0).map(({ s }) => spot(s, seaward(s) * (R.half + 3.4 + rnd() * 0.6)));
      // Faro en una punta, a la vista desde la salida.
      if (sea) for (let d = 30; d < 160; d += 3) {
        const s = route.length * 0.035, o = spot(s, seaward(s) * d);
        if (o.y > seaY + 2) continue;
        put(lighthouse(rnd).finish(mats), { ...o, y: Math.max(o.y, seaY) + 1.6 }); keep.push({ ...o, r: 9 });
        break;
      }
    } else if (theme === 'desierto') {
      ctx.flora = 'desierto';
      const red = kit.surface('risco'), big = [[70, 62], [95, 48], [48, 74], [120, 85]].map(([r, h]) => mesa(rnd, r, h)), slim = [[5.5, 15], [8, 21], [4, 11]].map(([r, h]) => mesa(rnd, r, h));
      const rise = (l: THREE.BufferGeometry[], n: number, lo: number, hi: number) => {
        for (let k = 0; k < n; k++) for (let tries = 0; tries < 12; tries++) {
          const g = l[Math.floor(rnd() * l.length)], s = 0.75 + rnd() * 0.5, o = spot(rnd() * route.roadLength, (rnd() < 0.5 ? -1 : 1) * (lo + rnd() * (hi - lo)));
          g.computeBoundingSphere(); const r = g.boundingSphere!.radius * s;
          if (dist(o.x, o.z) < r * 0.95 + R.half + 8 || !open(o.x, o.z) || !free(o.x, o.z)) continue;
          const m = new THREE.Mesh(g, red); m.scale.setScalar(s); m.castShadow = m.receiveShadow = lo < 60; put(m, { ...o, y: o.y - 1 }); keep.push({ ...o, r: r * 0.85 });
          break;
        }
      };
      rise(big, Math.round(60 * density), 170, 780); rise(slim, Math.round(46 * density), 24, 110);
      ctx.wild = (x, z) => (open(x, z) ? 1 : 0);
      if (!real) { // oasis junto a la salida
        const s1 = route.length - 260, o = spot(s1, R.half + 27), pool = new THREE.Mesh(new THREE.CircleGeometry(10, 40), new THREE.MeshStandardMaterial({ color: 0x123c3c, roughness: 0.08, envMap: cielo, envMapIntensity: 0.8 }));
        pool.rotation.x = -Math.PI / 2; pool.position.set(o.x, o.y + 0.12, o.z); scene.add(pool); keep.push({ ...o, r: 10.5 });
        ctx.palms = Array.from({ length: 16 }, (_, k) => { const a = k * 2.4, r = 12 + rnd() * 9; return { x: o.x + Math.cos(a) * r, z: o.z + Math.sin(a) * r }; }).filter((p) => dist(p.x, p.z) > R.half + 4);
      }
    } else if (theme === 'selva') {
      ctx.flora = 'selva';
      const top = route.summit.s, o = spot(top, R.half + 27), t = temple(rnd), y = Math.min(...[0, 1, 2, 3].map((k) => groundAt(o.x + Math.cos(k * 1.57) * 12, o.z + Math.sin(k * 1.57) * 12))) - 0.4;
      put(t.build.finish(mats), { ...o, y }); keep.push({ ...o, r: t.radius + 3 });
      for (let d = -34; d <= 14; d += 6) for (let k = R.half + 5; k < 22; k += 6) keep.push({ ...spot(top + d, k), r: 5 }); // claro para que se vea desde la carretera
      ctx.wild = (x, z) => (open(x, z) ? 1 : 0);
      const stones = roadside(350, () => R.half + 2.6, 0, R.half + 1, 0.8).map(({ p, yaw }) => ({ x: p.x, z: p.z, yaw, y: groundAt(p.x, p.z), s: 0.8 + rnd() * 0.5 }));
      for (const col of [true, false]) ctx.props!.push({ near: ruin(rnd, col).parts(mats).map(([g, m]) => [g, m]), at: stones.filter((_, i) => (i % 2 === 0) === col), lod: 200, range: 200 });
    } else if (theme === 'bosque') {
      if (!lake) {
        ctx.firShare = (x, z) => fbm(x / 160 - 20, z / 160 + 9) > 0.62 ? 0.45 : 0.93; // pinar
        if (!city) ctx.homes = Array.from({ length: Math.floor(route.roadLength / 700) }, (_, k) => [350 + k * 700, k % 2 ? 1 : -1, 14 + (k % 3) * 2, 1 + (k % 2), (k % 3 - 1) * 0.2]);
      }
      ctx.props!.push({ near: deer(rnd, mats), at: scatter(70, R.half + 8, 60).map((o) => ({ ...o, s: 0.9 + rnd() * 0.3, tint: rnd() < 0.5 ? 0xa8713f : 0x8e5c34 })), lod: 160, range: 160 });
      ctx.props!.push({ near: mushroom(mats), at: scatter(600, R.half + 1.2, 16).map((o) => ({ ...o, s: 0.8 + rnd() * 1.3, tint: 0xd02a1c })), lod: 70, range: 70, cast: false });
    } else if (!city) {
      // Barrio: casas con jardín a los dos lados, postes, faroles, árboles en la banqueta y autos en las entradas.
      const lots: Lot[] = [], walk = R.half + 2.3, cells = new Map<string, Lot[]>(), near = (x: number, z: number) => cells.get(cell(x, z, 16)) ?? [];
      const row = (every: number, back: number, chance: number) => {
        for (let s = 30; s < route.roadLength - 30; s += every) for (const side of [-1, 1]) {
          if (rnd() > chance || same?.[Math.floor(s / route.step)]) continue;
          const model = Math.floor(rnd() * LOT_MODELS), off = walk + back + lotDepth(model), o = spot(s, side * off);
          if (dist(o.x, o.z) < off - 1.5 || near(o.x, o.z).some((l) => Math.hypot(l.x - o.x, l.z - o.z) < 15)) continue;
          const l = { ...o, model, front: !back };
          lots.push(l);
          for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) { const k = cell(l.x + a * 16, l.z + b * 16, 16), c = cells.get(k); if (c) c.push(l); else cells.set(k, [l]); }
        }
      };
      row(16.5, 0, 0.96); row(18, 27, 0.75);
      const built = (x: number, z: number, room = 0) => near(x, z).some((l) => onLot(l, x, z, room));
      const street = streetPlan(route, R.half, (i) => !same?.[i], rnd);
      ctx.flora = 'jardin'; ctx.street = street.trees; ctx.props = lotProps(rnd, lots, mats);
      ctx.wild = (x, z) => { const d = dist(x, z); return d < walk + 0.8 || built(x, z, 1.6) || !open(x, z) ? 0 : d < walk + 24 ? 0.13 : 0.55; };
      ctx.paved = (x, z) => dist(x, z) < walk || built(x, z);
      ctx.firShare = () => 0.12;
      const PAINTS = [0xb9bcc0, 0xe8e8e4, 0x17191c, 0x7c1f1f, 0x23406b, 0x5d6063, 0x9a8f7a];
      const parked = lots.filter((l) => l.front && hasGarage(l) && rnd() < 0.5).map((l) => ({ ...driveway(l), y: l.y + 0.06, yaw: l.yaw + (rnd() < 0.5 ? Math.PI : 0), tint: PAINTS[Math.floor(rnd() * PAINTS.length)] }));
      ctx.props.push({ near: [[cars!.paint, cars!.paintM], [cars!.trim, cars!.trimM, true]], at: parked, lod: 220, range: 220 });
      if (!real) { const o = spot(220, walk + 62); put(waterTower(rnd).finish(mats), o); keep.push({ ...o, r: 9 }); }
      streams.push(buildCity({ scene, half: R.half, rnd, kit, sky: cielo, skyYaw: yawSky, buildings: [], street, groundAt, roadDist: dist, cars: cars! }));
    }
    if (city && osm) {
      const street = streetPlan(route, R.half, (i) => town(i) && !same?.[i], rnd), WILD: Record<string, number> = { wood: 1, park: 0.34, cemetery: 0.2 }, climate = ctx.wild;
      /** Vegetación: bosque en la sierra, arboledas abiertas abajo, árboles sueltos en los parques y nada en lo construido. */
      ctx.wild = (x, z) => {
        if (blockedCells.has(cell(x, z, BLOCK))) return 0;
        const k = areaAt(x, z);
        return climate(x, z) * (k ? WILD[k] ?? 0 : isUrban(x, z) ? 0.3 : THREE.MathUtils.lerp(0.38, 1, smooth(40, 170, high(x, z))));
      };
      ctx.paved = (x, z) => { const k = areaAt(x, z); return k ? k === 'water' : pavement(x, z) > 0.3 || blockedCells.has(cell(x, z, BLOCK)); };
      if (theme === 'barrio') ctx.firShare = (x, z) => THREE.MathUtils.clamp(smooth(90, 430, high(x, z)) * 0.95 + (fbm(x / 160 - 20, z / 160 + 9) - 0.5) * 0.8, 0.02, 0.96);
      ctx.street = street.trees;
      streams.push(buildCity({ scene, half: R.half, rnd, kit, sky: cielo, skyYaw: yawSky, buildings: osm.buildings, street, groundAt, roadDist: dist, cars: cars ?? createCars(kit, cielo) }));
    }
    forest = buildForest(ctx);
  }

  // ---------- Vida: gente que pasea o anima, perros, coches de frente y pájaros ----------
  // Todo es instanciado y solo se mueve lo que queda a menos de ~350 m de ti.
  interface Agent { s: number; off: number; dir: number; speed: number; fan: boolean; phase: number; dog: boolean; shown: boolean }
  const agents: Agent[] = [];
  const sidewalk = theme === 'barrio' ? R.half + 1.1 : R.half + 1.6;
  const walkers = theme === 'barrio' ? 160 : theme === 'bosque' ? 24 : theme === 'isla' ? 30 : 12;
  for (let i = 0; i < walkers; i++) {
    const side = rnd() < 0.5 ? -1 : 1;
    agents.push({ s: rnd() * route.length, off: side * (sidewalk + (rnd() - 0.5) * 0.8), dir: rnd() < 0.5 ? 1 : -1, speed: 1.1 + rnd() * 0.5,
      fan: false, phase: rnd() * 6, dog: rnd() < (theme === 'barrio' ? 0.3 : 0.15), shown: false });
  }
  // Aficionados en la salida, en cada kilómetro y en la cima.
  const cheerAt = [12, ...Array.from({ length: Math.floor(route.length / 1000) }, (_, k) => (k + 1) * 1000 - 25)];
  if (route.maxY - route.minY > 25) cheerAt.push(route.summit.s - 40, route.summit.s - 15);
  for (const at of cheerAt) {
    const n = 4 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? -1 : 1;
      agents.push({ s: at + (rnd() - 0.5) * 16, off: side * (R.half + 1.2 + rnd() * 1.6), dir: 0, speed: 0, fan: true, phase: rnd() * 6, dog: false, shown: false });
    }
  }
  const A = agents.length;
  const imBase = new THREE.InstancedMesh(merged([
    part(new THREE.BoxGeometry(0.17, 0.86, 0.2), 0x2d3748, -0.11, 0.43), part(new THREE.BoxGeometry(0.17, 0.86, 0.2), 0x2d3748, 0.11, 0.43),
    part(new THREE.BoxGeometry(0.27, 0.27, 0.27), 0xe8b48a, 0, 1.6), part(new THREE.BoxGeometry(0.29, 0.09, 0.29), 0x3a2a1a, 0, 1.77),
  ]), vcMat, A);
  const imTorso = new THREE.InstancedMesh(new THREE.BoxGeometry(0.44, 0.62, 0.25).translate(0, 1.17, 0), mat(0xffffff), A);
  const armGeo = new THREE.BoxGeometry(0.11, 0.62, 0.12).translate(0, -0.31, 0);
  const imArmL = new THREE.InstancedMesh(armGeo, mat(0xffffff), A), imArmR = new THREE.InstancedMesh(armGeo.clone(), mat(0xffffff), A);
  const imDog = new THREE.InstancedMesh(merged([
    part(new THREE.BoxGeometry(0.24, 0.24, 0.62), 0xffffff, 0, 0.42), part(new THREE.BoxGeometry(0.2, 0.2, 0.26), 0xffffff, 0, 0.62, 0.38),
    ...[[-0.08, -0.22], [0.08, -0.22], [-0.08, 0.22], [0.08, 0.22]].map(([x, z]) => part(new THREE.BoxGeometry(0.06, 0.3, 0.06), 0xffffff, x, 0.15, z)),
    part(new THREE.BoxGeometry(0.04, 0.04, 0.22), 0xffffff, 0, 0.55, -0.38, 0.6),
  ]), mat(0xffffff), A);
  const shirts = [0xe63946, 0x2b6cff, 0xf5c518, 0x3cc26f, 0xffffff, 0xa855f7, 0xff8c42, 0x4fd1c5, 0x1d2433, 0xf472b6];
  const skins = [0xffffff, 0xf3dcc6, 0xd2a27e, 0xa2704e, 0x7a4f34];
  const dogs = [0xffffff, 0xc89a5a, 0x5a3a22, 0x2a2a2a, 0xe8d0a0];
  for (let i = 0; i < A; i++) {
    const sh = col.setHex(shirts[Math.floor(rnd() * shirts.length)]);
    imTorso.setColorAt(i, sh); imArmL.setColorAt(i, sh); imArmR.setColorAt(i, sh);
    imBase.setColorAt(i, col.setHex(skins[Math.floor(rnd() * skins.length)]));
    imDog.setColorAt(i, col.setHex(dogs[Math.floor(rnd() * dogs.length)]));
  }
  const hide = new THREE.Matrix4().makeScale(0, 0, 0);
  const crowd = [imBase, imTorso, imArmL, imArmR, imDog];
  crowd.forEach((im) => { for (let i = 0; i < A; i++) im.setMatrixAt(i, hide); im.castShadow = true; im.frustumCulled = false; scene.add(im); });
  const tmpM = new THREE.Matrix4(), armM = new THREE.Matrix4(), pos3 = new THREE.Vector3(), yawQ = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);

  // Coches que vienen de frente por el otro carril (solo en el barrio).
  const traffic = theme === 'barrio' ? Array.from({ length: 12 }, (_, i) => ({ s: (i / 12) * route.length + rnd() * 80, v: 8 + rnd() * 4 })) : [];
  const imTrim = cars ? new THREE.InstancedMesh(cars.trim, cars.trimM, traffic.length) : null; // cristales, llantas y luces
  if (imTrim) { imTrim.castShadow = true; imTrim.frustumCulled = false; scene.add(imTrim); }
  const imCars = cars ? new THREE.InstancedMesh(cars.paint, cars.paintM, traffic.length) : traffic.length ? new THREE.InstancedMesh(merged([
    part(new THREE.BoxGeometry(1.9, 0.8, 4.2), 0xffffff, 0, 0.75), part(new THREE.BoxGeometry(1.7, 0.7, 2.2), 0xbfe3ff, 0, 1.45, -0.2),
    ...[-1, 1].flatMap((sx) => [-1.3, 1.3].map((sz) => part(new THREE.CylinderGeometry(0.38, 0.38, 0.3, 8), 0x14171f, sx * 0.9, 0.38, sz, 0, 0, Math.PI / 2))),
    part(new THREE.BoxGeometry(1.5, 0.2, 0.05), 0xfff3b0, 0, 0.8, 2.11),
  ]), vcMat, traffic.length) : null;
  if (imCars) {
    traffic.forEach((_, i) => imCars.setColorAt(i, col.setHex([0xe63946, 0x2b6cff, 0xf5c518, 0xffffff, 0x2a9d8f, 0x1d2433, 0xff8c42][i % 7])));
    imCars.castShadow = true; imCars.frustumCulled = false;
    scene.add(imCars);
  }

  // Bandadas que vuelan en círculo por delante de ti.
  const FLOCKS = 4, PER = 9;
  const wing = new THREE.BoxGeometry(0.9, 0.04, 0.36).translate(0.45, 0, 0);
  const imWings = new THREE.InstancedMesh(wing, mat(theme === 'desierto' ? 0x3a2f28 : 0x2d3436), FLOCKS * PER * 2);
  imWings.frustumCulled = false;
  scene.add(imWings);
  const flocks = Array.from({ length: FLOCKS }, (_, k) => ({ at: new THREE.Vector3(), s: -1e9, r: 25 + rnd() * 30, h: 22 + rnd() * 25, k }));
  const wingQ = new THREE.Quaternion(), wingE = new THREE.Euler();

  function updateLife(dt: number, now: number, mySv: number) {
    const tt = now / 1000;
    for (let i = 0; i < A; i++) {
      const a = agents[i];
      if (a.dir) a.s += a.dir * a.speed * dt;
      const near = Math.abs(gapOnLoop(mySv, a.s, route.length)) < 350;
      if (!near) {
        if (a.shown) { crowd.forEach((im) => im.setMatrixAt(i, hide)); a.shown = false; }
        continue;
      }
      a.shown = true;
      const q0 = route.at(a.s), wood = onBridge(a.s), off = wood ? Math.sign(a.off) * (R.half - 0.3) : a.off; // en el puente, por dentro de la barandilla
      pos3.set(q0.x + q0.dirZ * off, q0.y + (wood ? 0.25 : town(Math.floor(a.s / route.step) % route.samples.length) ? 0.4 : hd ? -0.05 : -0.35), q0.z - q0.dirX * off);
      const cheering = a.fan && Math.abs(gapOnLoop(mySv, a.s, route.length)) < 70;
      let yaw: number, bob = 0, armA: number, armB: number;
      if (a.fan) {
        yaw = Math.atan2(-q0.dirZ * Math.sign(a.off), q0.dirX * Math.sign(a.off)); // mirando a la carretera
        if (cheering) {
          bob = Math.abs(Math.sin(tt * 6 + a.phase)) * 0.18;
          armA = Math.PI - 0.35 + Math.sin(tt * 9 + a.phase) * 0.35; armB = Math.PI - 0.35 + Math.sin(tt * 9 + a.phase + 1.3) * 0.35;
        } else { armA = armB = Math.sin(tt + a.phase) * 0.05; }
      } else {
        a.phase += a.speed * dt * 4;
        yaw = Math.atan2(q0.dirX * a.dir, q0.dirZ * a.dir);
        bob = Math.abs(Math.sin(a.phase)) * 0.05;
        armA = Math.sin(a.phase) * 0.5; armB = -armA;
      }
      pos3.y += bob;
      yawQ.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
      tmpM.compose(pos3, yawQ, one);
      imBase.setMatrixAt(i, tmpM); imTorso.setMatrixAt(i, tmpM);
      armM.makeRotationX(armA).setPosition(-0.28, 1.43, 0); imArmL.setMatrixAt(i, armM.premultiply(tmpM));
      armM.makeRotationX(armB).setPosition(0.28, 1.43, 0); imArmR.setMatrixAt(i, armM.premultiply(tmpM));
      if (a.dog) { armM.makeTranslation(0.55, Math.abs(Math.sin(a.phase * 1.6)) * 0.04, 1.1); imDog.setMatrixAt(i, armM.premultiply(tmpM)); }
    }
    crowd.forEach((im) => { im.instanceMatrix.needsUpdate = true; });

    if (imCars) {
      traffic.forEach((c, i) => {
        c.s -= c.v * dt;
        if (Math.abs(gapOnLoop(mySv, c.s, route.length)) > 500) { imCars.setMatrixAt(i, hide); imTrim?.setMatrixAt(i, hide); return; }
        const q0 = route.at(c.s), off = R.half * 0.5; // carril izquierdo (la normal apunta a la izquierda)
        pos3.set(q0.x + q0.dirZ * off, q0.y + 0.2, q0.z - q0.dirX * off);
        yawQ.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-q0.dirX, -q0.dirZ));
        imCars.setMatrixAt(i, tmpM.compose(pos3, yawQ, one)); imTrim?.setMatrixAt(i, tmpM);
      });
      imCars.instanceMatrix.needsUpdate = true; if (imTrim) imTrim.instanceMatrix.needsUpdate = true;
    }

    for (const f of flocks) {
      if (Math.abs(gapOnLoop(mySv, f.s, route.length)) > 450 || gapOnLoop(mySv, f.s, route.length) < -150) {
        f.s = mySv + 180 + rnd() * 220;
        const q0 = route.at(f.s), side = (rnd() < 0.5 ? -1 : 1) * (20 + rnd() * 60);
        f.at.set(q0.x + q0.dirZ * side, q0.y + f.h, q0.z - q0.dirX * side);
      }
      for (let b = 0; b < PER; b++) {
        const ang = tt * (0.22 + f.k * 0.03) + b * 0.16, rr = f.r + (b % 3) * 2.2;
        pos3.set(f.at.x + Math.cos(ang) * rr, f.at.y + Math.sin(tt * 0.7 + b) * 1.5 + (b % 2) * 1.2, f.at.z + Math.sin(ang) * rr);
        const head = -ang; // tangente al círculo
        const flap = Math.sin(tt * 11 + b * 0.9 + f.k) * 0.55;
        for (const sd of [1, -1]) {
          wingE.set(0, head, sd * flap, 'YXZ');
          wingQ.setFromEuler(wingE);
          imWings.setMatrixAt((f.k * PER + b) * 2 + (sd > 0 ? 0 : 1), tmpM.compose(pos3, wingQ, sc.set(sd * 0.9, 0.9, 0.9)));
        }
      }
    }
    imWings.instanceMatrix.needsUpdate = true;
  }

  const clouds = new THREE.Group();
  for (let i = 0; i < ST.clouds; i++) {
    const cg = new THREE.Group();
    for (let k = 0; k < 4; k++) {
      const s = 14 + rnd() * 26;
      const cube = new THREE.Mesh(new THREE.BoxGeometry(s * 1.6, s * 0.7, s), mat(0xffffff));
      cube.position.set(k * 16 - 24 + rnd() * 8, rnd() * 6, rnd() * 14);
      cg.add(cube);
    }
    cg.position.set(minX - 400 + rnd() * (W + 200), route.maxY + 260 + rnd() * 120, minZ - 400 + rnd() * (D + 200));
    clouds.add(cg);
  }
  scene.add(clouds);

  // ---------- Ciclista propio y bots ----------
  const me = new Rider(opts.look ?? LOOKS.me);
  me.root.add(nameTag(opts.name || t('Tú'), '#f5c518'));
  scene.add(me.root);
  const ftp = opts.ftp ?? 220, weight = opts.weightKg ?? 72;
  const views: BotView[] = rosterFor(ftp, rnd).map((spec) => {
    const r = new Rider(botLook(rnd));
    r.root.add(nameTag(`${spec.name} · bot`));
    scene.add(r.root);
    return { bot: makeBot(spec), rider: r, crank: rnd() * 6, spin: 0 };
  });
  const meMover: Mover = { id: 'me', s: 0, lane: LANE, laneTarget: LANE, v: 0 };
  let pacerView: BotView | null = null, pacerWkg = 0;
  let myDraft: Draft = { factor: 1, leader: null, gapM: Infinity };
  const botName = (m: Mover | null) => !m ? null : views.find((v) => v.bot === m)?.bot.spec.name ?? null;
  function setPacer(wkg: number | null) {
    if (pacerView) {
      scene.remove(pacerView.rider.root);
      pacerView.rider.root.traverse((o) => { const sp = o as THREE.Sprite; if (sp.isSprite) { sp.material.map?.dispose(); sp.material.dispose(); } });
      views.splice(views.indexOf(pacerView), 1);
      pacerView = null;
    }
    if (!wkg) return;
    pacerWkg = wkg;
    const r = new Rider(PACER_LOOK);
    r.root.add(nameTag(t('Liebre · {0} W/kg', wkg.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })), '#ffb066'));
    scene.add(r.root);
    const bot = makeBot({ id: 'pacer', name: t('Liebre'), watts: Math.round(wkg * weight), massKg: weight + 9, s: visS + BIKE_LEN + 5, pacer: true });
    bot.v = steadySpeed(bot.spec.watts, route.at(bot.s).grade, bot.spec.massKg);
    pacerView = { bot, rider: r, crank: 0, spin: 0 };
    views.push(pacerView);
  }

  // ---------- Confeti ----------
  const CONF = 160;
  const confGeo = new THREE.PlaneGeometry(0.14, 0.08);
  const confMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const confetti = new THREE.InstancedMesh(confGeo, confMat, CONF);
  const palette = [0xf5c518, 0xff4d6d, 0x4fd1c5, 0xa855f7, 0x3cc26f, 0xffffff].map((x) => new THREE.Color(x));
  const parts = Array.from({ length: CONF }, (_, i) => {
    confetti.setColorAt(i, palette[i % palette.length]);
    return { p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), life: 0 };
  });
  confetti.frustumCulled = false;
  scene.add(confetti);
  function burst(at: THREE.Vector3) {
    for (const pt of parts) {
      pt.p.copy(at).add(new THREE.Vector3(0, 2.2, 0));
      pt.v.set((rnd() - 0.5) * 7, 4 + rnd() * 6, (rnd() - 0.5) * 7);
      pt.r.set(rnd() * 6, rnd() * 6, rnd() * 6);
      pt.life = 2.6 + rnd();
    }
  }

  // ---------- Estado y bucle ----------
  const state = { s: 0, grade: 0, lap: 0 };
  let target: WorldInput = { distanceM: 0, speedKmh: 0, ftp: 250, paused: true };
  let visS = 0, crank = 0, spin = 0, stand = 0, celebrate = 0, celebrateT = 0, seeded = false;
  let lastS = 0, lastLap = 0, tickD = 0, tickAt = performance.now();
  const hasSummit = route.maxY - route.minY > 25;
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
  let raf = 0, last = performance.now(), visible = true, botClock = performance.now();

  /** Coloca un ciclista en el punto s del circuito, desplazado `lane` metros a la derecha. */
  function orient(r: Rider, s: number, right = 0) {
    const p = route.at(s), ahead = route.at(s + 1.2), lane = -right; // la normal (dirZ, −dirX) apunta a la izquierda
    r.root.position.set(p.x + p.dirZ * lane, p.y + 0.3, p.z - p.dirX * lane);
    r.root.lookAt(ahead.x + ahead.dirZ * lane, ahead.y + 0.3, ahead.z - ahead.dirX * lane);
    return p;
  }

  const world: World = {
    route,
    position: state,
    get draft() { return { factor: myDraft.factor, leader: myDraft.leader === pacerView?.bot ? t('Liebre') : botName(myDraft.leader), gapM: myDraft.gapM }; },
    get pacer() { return pacerView ? { wkg: pacerWkg, gapM: gapOnLoop(visS, pacerView.bot.s, route.length) } : null; },
    setPacer,
    input(i) {
      target = i;
      tickD = i.distanceM; tickAt = performance.now();
      if (!seeded) {
        visS = i.distanceM; lastLap = Math.floor(Math.max(0, visS) / route.length); seeded = true;
        for (const v of views) { // el pelotón se reparte alrededor de donde estás, ya rodando
          v.bot.s += visS;
          if (!i.paused) v.bot.v = steadySpeed(v.bot.spec.watts, route.at(v.bot.s).grade, v.bot.spec.massKg);
        }
      }
    },
    celebrate() { celebrateT = 1.8; burst(me.root.position); },
    stats() {
      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, gpu, width: size.x, height: size.y, pixelRatio: renderer.getPixelRatio() };
    },
    resize() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      const px = renderer.getDrawingBufferSize(new THREE.Vector2()); finish?.resize(px.x, px.y);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVis);
      ro.disconnect();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const ms = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        ms.forEach((x) => { (x as THREE.MeshBasicMaterial).map?.dispose(); if (!isShared(x)) x.dispose(); });
      });
      kmMat.forEach((m) => m.dispose());
      sky.dispose();
      forest?.dispose(); finish?.dispose(); kit?.dispose();
      renderer.dispose();
    },
  };

  const due = frameGate(opts.fpsCap ?? 60);
  let ready = !kit, disposed = false;
  void kit?.ready().then(() => { if (!disposed) finish!.prepare(); ready = true; });

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (!visible || !ready) return;
    if (!due(now)) return;
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;

    // Avance: se predice desde el último dato (distancia de la física del núcleo + velocidad)
    // y se suaviza; no depende de los fotogramas por segundo.
    const v = target.paused ? 0 : target.speedKmh / 3.6;
    const predicted = tickD + v * Math.min(1.5, (now - tickAt) / 1000);
    const err = predicted - visS;
    if (Math.abs(err) > 30) visS = predicted; else visS += err * Math.min(1, dt * 6);
    const s = ((visS % route.length) + route.length) % route.length;
    meMover.s = visS; meMover.v = v;
    const others = views.map((x) => x.bot);
    if (!target.paused) {
      meMover.laneTarget = chooseLane(meMover, others, route.length, BIKE_LEN + 0.6, v * Math.cbrt(myDraft.factor)); // velocidad sin rebufo ≈ v·∛factor
      meMover.lane += (meMover.laneTarget - meMover.lane) * Math.min(1, dt * 1.6);
    }
    const p = orient(me, s, meMover.lane);
    state.s = s; state.grade = p.grade;
    const lap = Math.floor(Math.max(0, visS) / route.length);
    state.lap = lap;
    if (lap > lastLap) { lastLap = lap; world.onEvent?.('lap'); burst(me.root.position); celebrateT = 1.8; }
    if (hasSummit && lastS < route.summit.s && s >= route.summit.s && s - lastS < 50) { world.onEvent?.('summit'); burst(me.root.position); celebrateT = 1.8; }
    lastS = s;

    const cad = target.paused ? 0 : target.cadence ?? 0;
    crank += (cad / 60) * Math.PI * 2 * dt;
    spin += (v / 0.34) * dt;
    const wantStand = !target.paused && cad > 30 && (p.grade >= 7 || (target.power ?? 0) > target.ftp * 1.25) ? 1 : 0;
    stand += (wantStand - stand) * Math.min(1, dt * 3);
    celebrateT = Math.max(0, celebrateT - dt);
    const wantCel = celebrateT > 0.3 ? 1 : 0;
    celebrate += (wantCel - celebrate) * Math.min(1, dt * 6);
    me.pose({ crank, wheelSpin: spin, stand, celebrate, sway: Math.sin(crank) * 0.12 });

    // Bots y liebre: a su potencia, con rebufo y carriles (peloton.ts). Se pausan contigo.
    // Con tiempo real (no el dt recortado de la animación), en pasos de 0,1 s: si la ventana va a
    // pocos fotogramas, los bots no se quedan atrás.
    const realDt = Math.min(3, (now - botClock) / 1000);
    botClock = now;
    if (seeded && !target.paused) {
      const n = Math.max(1, Math.ceil(realDt / 0.1));
      for (let k = 0; k < n; k++) stepBots(others, meMover, (x) => route.at(x).grade, route.length, now / 1000, realDt / n);
    }
    myDraft = target.paused ? { factor: 1, leader: null, gapM: Infinity } : draftFor(meMover, others, route.length);
    for (const b of views) {
      const gm = gapOnLoop(visS, b.bot.s, route.length);
      const near = Math.abs(gm) < 600;
      // Quien va entre la cámara y tú se oculta, para no tapar la vista (como hacen otras apps).
      const inCam = gm < -0.8 && gm > -9 && Math.abs(b.bot.lane - meMover.lane) < 2.2;
      b.rider.root.visible = near && !inCam;
      if (!near) continue;
      // Un ciclista son 54 piezas: a más de 80 m su sombra mide unos píxeles y no vale lo que cuesta.
      const shade = Math.abs(gm) < 80;
      if (b.shade !== shade) { b.shade = shade; b.rider.root.traverse((o) => { o.castShadow = shade; }); }
      const g = route.at(b.bot.s).grade;
      b.crank += (b.bot.v > 0.5 ? (g > 4 ? 72 : 90) / 60 : 0) * Math.PI * 2 * dt;
      b.spin += (b.bot.v / 0.34) * dt;
      orient(b.rider, b.bot.s, b.bot.lane);
      b.rider.pose({ crank: b.crank, wheelSpin: b.spin, stand: g >= 7 ? 1 : 0, celebrate: 0, sway: Math.sin(b.crank) * 0.12 });
    }

    // Cámara de persecución unida a la ruta (sin retardo, para no perder al ciclista);
    // mira por encima para que el ciclista quede en la franja libre bajo los paneles.
    // (en coordenadas de la normal, que apunta a la izquierda: −carril)
    const back = route.at(s - 7), look = route.at(s + 6), camN = -(meMover.lane - 0.9), lookN = -meMover.lane;
    camPos.set(back.x + back.dirZ * camN, Math.max(back.y, p.y) + 2.6, back.z - back.dirX * camN);
    const wantLook = new THREE.Vector3(look.x + look.dirZ * lookN, look.y + 2.15, look.z - look.dirX * lookN);
    if (camLook.lengthSq() === 0) camLook.copy(wantLook);
    camLook.lerp(wantLook, Math.min(1, dt * 8));
    camera.position.copy(camPos);
    if (!opts.reducedMotion) camera.position.y += Math.sin(now / 900) * 0.03;
    camera.lookAt(camLook);

    updateLife(dt, now, visS);
    if (sun instanceof THREE.DirectionalLight) { // la zona con sombra va por delante de ti
      const x = p.x + p.dirX * 32, z = p.z + p.dirZ * 32;
      sun.target.position.set(x, p.y, z); sun.position.set(x + 30, p.y + 60, z + 20);
    }
    for (const f of streams) f(camera.position.x, camera.position.z);
    forest?.update(camera, s, now);
    clouds.position.x = (now / 1000) * 2 % 400;

    // Confeti
    let any = false;
    parts.forEach((pt, i) => {
      if (pt.life <= 0) { m4.makeScale(0, 0, 0); confetti.setMatrixAt(i, m4); return; }
      any = true;
      pt.life -= dt;
      pt.v.y -= 9.8 * dt * 0.55;
      pt.v.multiplyScalar(1 - dt * 0.6);
      pt.p.addScaledVector(pt.v, dt);
      pt.r.x += dt * 5; pt.r.y += dt * 3;
      m4.compose(pt.p, q.setFromEuler(pt.r), sc.set(1, 1, 1));
      confetti.setMatrixAt(i, m4);
    });
    confetti.visible = any;
    confetti.instanceMatrix.needsUpdate = true;

    if (finish) { renderer.info.reset(); finish.render(); } else renderer.render(scene, camera);
  }

  const onVis = () => { visible = !document.hidden; last = performance.now(); };
  document.addEventListener('visibilitychange', onVis);
  const ro = new ResizeObserver(() => world.resize());
  ro.observe(canvas);
  world.resize();
  raf = requestAnimationFrame(frame);
  return world;
}
