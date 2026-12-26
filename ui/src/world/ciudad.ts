// Ciudad realista: los edificios reales de OpenStreetMap con fachadas genéricas (ventanas, rejas, balcones,
// cortinas de comercio, tinacos), postes con cables y autos. Diseño propio en código; texturas CC0.
// De cada edificio solo son reales la planta y la altura: colores, puertas y rótulos se inventan.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { OsmData, Route } from './route';
import { stream, type Kit } from './realista';

const { PI, floor, hypot, max, min, round, sin, cos, atan2 } = Math;
type Building = OsmData['buildings'][number];

/** Colores de fachada y azotea de la Ciudad de México. */
export const WALLS = [0xf2e3c6, 0xe8c39e, 0xd98e6a, 0xf5d76e, 0xc9d6df, 0xe7a9a0, 0xb8c99d, 0xf0efe8, 0xd4b483, 0x9fb8c8, 0xe9967a, 0xfafafa, 0xc2603f, 0x7fa6a1];

// ---------- Mobiliario de la calle ----------
export interface Street { posts: { s: number; x: number; z: number; yaw: number; run: number }[]; lamps: { x: number; z: number; yaw: number }[]; trees: { x: number; z: number }[] }
/** Postes con cables de un lado, farolas del otro y árboles en los dos, junto al borde de la banqueta. */
export function streetPlan(route: Route, half: number, town: (i: number) => boolean, rnd: () => number): Street {
  const out: Street = { posts: [], lamps: [], trees: [] };
  let run = 0;
  const spot = (i: number, side: number) => { const p = route.samples[i], o = side * (half + 0.45); return { x: p.x + p.dirZ * o, z: p.z - p.dirX * o, yaw: atan2(p.dirX, p.dirZ) + (side > 0 ? -PI / 2 : PI / 2) }; };
  for (let i = 4; i < route.roadEnd; i++) {
    if (!town(i)) { run++; continue; }
    if (i % 7 === 0) out.posts.push({ ...spot(i, -1), s: i, run });
    if (i % 8 === 3) out.lamps.push(spot(i, 1));
    for (const side of [-1, 1]) if (i % 3 === (side > 0 ? 1 : 2) && i % (side > 0 ? 8 : 7) !== (side > 0 ? 3 : 0) && rnd() < 0.62) out.trees.push(spot(i, side));
  }
  return out;
}

// ---------- Piezas con relieve, repetidas en las fachadas cercanas ----------
type Bar = [w: number, h: number, d: number, x: number, y: number, z: number, tone?: number, rx?: number];
function bars(list: Bar[], extra: THREE.BufferGeometry[] = []) {
  const e = new THREE.Euler(), q = new THREE.Quaternion(), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  const geos = [...list.map(([w, h, d, x, y, z, tone = 1, rx = 0]) => {
    const g = new THREE.BoxGeometry(w, h, d); g.applyMatrix4(m.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, 0, 0)), one));
    return paint(g, tone);
  }), ...extra];
  const out = mergeGeometries(geos)!;
  geos.forEach((g) => g.dispose());
  return out;
}
function paint(g: THREE.BufferGeometry, r: number, gr = r, b = r) {
  const c = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < c.length; i += 3) { c[i] = r; c[i + 1] = gr; c[i + 2] = b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
const row = (n: number, f: (t: number) => Bar) => Array.from({ length: n }, (_, k) => f(n > 1 ? k / (n - 1) : 0.5));
const cyl = (r0: number, r1: number, h: number, n: number, x: number, y: number, z: number, tone: number) => paint(new THREE.CylinderGeometry(r0, r1, h, n).translate(x, y, z), tone);

/** Origen: centro del borde de abajo del hueco, pegado a la pared; +Z hacia la calle. */
const RELIEF = {
  marco: () => bars([[0.07, 1.35, 0.1, -0.72, 0.67, 0.03], [0.07, 1.35, 0.1, 0.72, 0.67, 0.03], [1.5, 0.07, 0.1, 0, 1.32, 0.03], [1.5, 0.07, 0.1, 0, 0.03, 0.03], [0.05, 1.3, 0.07, 0, 0.67, 0.03], [1.78, 0.08, 0.24, 0, -0.05, 0.1, 0.8], [1.7, 0.1, 0.16, 0, 1.42, 0.06, 0.85]]),
  reja: () => bars([...row(12, (t) => [0.022, 1.5, 0.022, -0.78 + 1.56 * t, 0.67, 0.2]), ...row(4, (t) => [1.62, 0.03, 0.03, 0, -0.04 + 1.42 * t, 0.2]), [0.03, 0.03, 0.2, -0.78, 1.38, 0.1], [0.03, 0.03, 0.2, 0.78, 1.38, 0.1], [0.03, 0.03, 0.2, -0.78, -0.04, 0.1], [0.03, 0.03, 0.2, 0.78, -0.04, 0.1]]),
  balcon: () => bars([[2.4, 0.14, 0.95, 0, -0.07, 0.47, 1.6], [2.3, 0.05, 0.05, 0, 0.98, 0.88], [2.3, 0.04, 0.04, 0, 0.1, 0.88], ...row(17, (t) => [0.022, 0.9, 0.022, -1.12 + 2.24 * t, 0.54, 0.88]),
    ...[-1.13, 1.13].flatMap((x) => [[0.05, 0.05, 0.85, x, 0.98, 0.45], ...row(5, (t): Bar => [0.022, 0.9, 0.022, x, 0.54, 0.1 + 0.7 * t])] as Bar[]), [0.07, 2.1, 0.1, -0.78, 1.05, 0.03], [0.07, 2.1, 0.1, 0.78, 1.05, 0.03], [1.62, 0.07, 0.1, 0, 2.1, 0.03], [0.05, 2.1, 0.07, 0, 1.05, 0.03]]),
  cortina: () => bars([...row(17, (t) => [2.6, 0.13, 0.03, 0, 0.08 + 2.2 * t, 0.03, 0.9, -0.22]), [2.84, 0.34, 0.34, 0, 2.5, 0.17, 0.75], [0.09, 2.4, 0.12, -1.36, 1.2, 0.05, 0.7], [0.09, 2.4, 0.12, 1.36, 1.2, 0.05, 0.7], [2.6, 0.1, 0.06, 0, 0.05, 0.05, 0.6]]),
  toldo: () => bars([[3, 0.03, 1.35, 0, 2.62, 0.62, 1, 0.42], [3, 0.24, 0.02, 0, 2.23, 1.25, 1], ...row(8, (t): Bar => [0.19, 0.035, 1.352, -1.31 + 2.62 * t, 2.622, 0.62, 2.2, 0.42]), [0.03, 0.03, 1.2, -1.47, 2.35, 0.6, 0.4], [0.03, 0.03, 1.2, 1.47, 2.35, 0.6, 0.4]]),
  puerta: () => bars([[0.1, 2.25, 0.14, -0.55, 1.12, 0.04, 0.8], [0.1, 2.25, 0.14, 0.55, 1.12, 0.04, 0.8], [1.2, 0.1, 0.14, 0, 2.22, 0.04, 0.8], [0.8, 0.75, 0.05, 0, 0.55, 0.03], [0.8, 0.95, 0.05, 0, 1.55, 0.03], [0.05, 0.16, 0.08, 0.42, 1.05, 0.06, 2.4], [1.35, 0.14, 0.34, 0, -0.03, 0.17, 1.3]]),
  zaguan: () => bars([...row(15, (t) => [0.05, 2.3, 0.05, -1.22 + 2.44 * t, 1.18, 0.03]), [2.56, 0.1, 0.08, 0, 2.34, 0.04, 0.8], [2.56, 0.1, 0.08, 0, 1.2, 0.05, 0.8], [2.56, 0.12, 0.08, 0, 0.08, 0.04, 0.8], [0.1, 2.4, 0.1, 0, 1.2, 0.05, 0.8], [0.1, 2.45, 0.14, -1.3, 1.2, 0.04, 0.8], [0.1, 2.45, 0.14, 1.3, 1.2, 0.04, 0.8]]),
  tinaco: () => bars([[1.4, 0.7, 1.4, 0, 0.35, 0, 9]], [cyl(0.62, 0.62, 1.15, 14, 0, 1.28, 0, 1), cyl(0.26, 0.62, 0.3, 14, 0, 2, 0, 1), cyl(0.27, 0.27, 0.1, 10, 0, 2.2, 0, 0.8), cyl(0.645, 0.645, 0.07, 14, 0, 1.05, 0, 1.3), cyl(0.645, 0.645, 0.07, 14, 0, 1.5, 0, 1.3)]),
  poste: () => bars([[1.9, 0.12, 0.12, 0, 8.5, 0, 0.35], [1.5, 0.1, 0.1, 0, 7.5, 0, 0.35], ...[-0.85, -0.3, 0.3, 0.85].map((x): Bar => [0.08, 0.16, 0.08, x, 8.64, 0, 0.5]), [0.07, 0.07, 1.9, 0, 6.75, 0.95, 0.4], [0.26, 0.12, 0.62, 0, 6.72, 2, 0.5], [0.18, 0.03, 0.5, 0, 6.65, 2, 2]], [cyl(0.1, 0.17, 9, 10, 0, 4.5, 0, 1)]),
  transformador: () => bars([[0.5, 0.08, 0.5, 0, 6.05, -0.2, 0.7]], [cyl(0.3, 0.3, 0.95, 12, 0, 6.6, -0.42, 1), cyl(0.05, 0.05, 0.3, 6, -0.12, 7.2, -0.42, 0.5), cyl(0.05, 0.05, 0.3, 6, 0.12, 7.2, -0.42, 0.5)]),
  farola: () => bars([[0.06, 0.06, 1.5, 0, 6.3, 0.7], [0.22, 0.1, 0.6, 0, 6.3, 1.6], [0.16, 0.03, 0.5, 0, 6.24, 1.6, 9], [0.36, 0.5, 0.36, 0, 0.25, 0, 1.4]], [cyl(0.055, 0.1, 6.4, 8, 0, 3.2, 0, 1)]),
};
type Relief = keyof typeof RELIEF;

/** Carrocería (se tiñe por ejemplar) y el resto: cristales, llantas, luces. +Z hacia delante. */
function carParts() {
  const side = (pts: [number, number][], width: number, bevel: number) => {
    const sh = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
    return new THREE.ExtrudeGeometry(sh, { depth: width - bevel * 2, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelOffset: -bevel * 0.8, bevelSegments: 2 }).translate(0, 0, -width / 2 + bevel).rotateY(-PI / 2);
  };
  const flat = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
  const arch = (z: number): [number, number][] => [0, 1, 2, 3, 4].map((k) => [z + 0.39 * cos(PI * k / 4), 0.33 + 0.39 * sin(PI * k / 4)]);
  const body = side([[-2.1, 0.32], [-2.14, 0.7], [-2.05, 0.98], [-1.5, 1.02], [0.85, 0.98], [1.75, 0.83], [2.1, 0.66], [2.13, 0.32], ...arch(1.32), ...arch(-1.3)], 1.76, 0.07);
  const roof = side([[-1.62, 1.38], [-1.35, 1.46], [-0.1, 1.48], [0.16, 1.41], [0.1, 1.36], [-1.55, 1.34]], 1.36, 0.05);
  const post = (z0: number, z1: number, y0: number, y1: number, x: number) => { const L = hypot(z1 - z0, y1 - y0); return new THREE.BoxGeometry(0.06, L, 0.09).rotateX(atan2(z1 - z0, y1 - y0)).translate(x, (y0 + y1) / 2, (z0 + z1) / 2); };
  const body2 = [body, roof, ...[-0.7, 0.7].flatMap((x) => [post(0.86, 0.1, 0.98, 1.42, x), post(-0.55, -0.6, 1, 1.42, x), post(-2, -1.55, 1, 1.42, x), new THREE.BoxGeometry(0.16, 0.1, 0.1).translate(x * 1.32, 1.05, 0.6)])];
  const trim = [paint(side([[-1.95, 0.98], [-1.52, 1.4], [0.08, 1.42], [0.84, 0.97]], 1.42, 0.05), 0.035, 0.045, 0.05), paint(new THREE.BoxGeometry(1.6, 0.2, 4), 0.03).translate(0, 0.3, 0)];
  for (const x of [-0.8, 0.8]) for (const z of [1.32, -1.3]) {
    trim.push(paint(new THREE.CylinderGeometry(0.33, 0.33, 0.2, 18).rotateZ(PI / 2).translate(x, 0.33, z), 0.02), paint(new THREE.CylinderGeometry(0.2, 0.2, 0.215, 10).rotateZ(PI / 2).translate(x, 0.33, z), 0.42));
  }
  for (const x of [-0.62, 0.62]) trim.push(paint(new THREE.BoxGeometry(0.36, 0.14, 0.1).translate(x, 0.72, 2.02), 2.2, 2.1, 1.8), paint(new THREE.BoxGeometry(0.3, 0.16, 0.08).translate(x, 0.82, -2.09), 0.6, 0.02, 0.02));
  trim.push(paint(new THREE.BoxGeometry(0.8, 0.12, 0.06).translate(0, 0.52, 2.12), 0.03), paint(new THREE.BoxGeometry(0.42, 0.13, 0.04).translate(0, 0.62, -2.15), 0.75));
  const paintG = mergeGeometries(body2.map(flat))!, trimG = mergeGeometries(trim.map(flat))!;
  return { paint: paintG, trim: trimG };
}

export function createCars(kit: Kit, sky: THREE.Texture) {
  const g = carParts(), paintM = new THREE.MeshStandardMaterial({ roughness: 0.32, envMap: sky, envMapIntensity: 0.8 }), trimM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, envMap: sky, envMapIntensity: 1.4 });
  kit.own.push(g.paint, g.trim, paintM, trimM);
  return { ...g, paintM, trimM };
}

// ---------- Ventanas, puertas y rótulos pintados ----------
const SIGNS: [string, string, string][] = [['ABARROTES', '#b3261e', '#fff3d6'], ['PANADERÍA', '#f0c14b', '#5a2a12'], ['FARMACIA', '#1f6f4a', '#ffffff'], ['PAPELERÍA', '#1d4e89', '#ffe27a'],
  ['TACOS', '#e8622c', '#fff7e0'], ['TORTILLERÍA', '#f4efe2', '#a3301c'], ['FERRETERÍA', '#2b2f36', '#f5b921'], ['ESTÉTICA', '#7a2e6b', '#ffe3f4']];
/** Celdas de 256 px: 0-3 ventanas, 4 cortina, 5 zaguán, 6 puerta, 7 escaparate; en la mitad de abajo, los rótulos. */
function atlas(rnd: () => number) {
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  const box = (x: number, y: number, w: number, h: number, f: string | CanvasGradient) => { g.fillStyle = f; g.fillRect(x, y, w, h); };
  for (let k = 0; k < 8; k++) {
    const x = (k % 4) * 256, y = floor(k / 4) * 256;
    g.save(); g.beginPath(); g.rect(x, y, 256, 256); g.clip();
    if (k < 4 || k === 7) {
      const gr = g.createLinearGradient(x, y, x + 60, y + 256); gr.addColorStop(0, '#4d5c66'); gr.addColorStop(0.5, '#28323a'); gr.addColorStop(1, '#12171b');
      box(x, y, 256, 256, gr);
      if (k === 1 || k === 3) for (let i = 0; i < 22; i++) { // cortinas con pliegues
        const t = i / 21, w = k === 1 ? 74 : 128, sx = t < 0.5 ? t * 2 * w : 256 - (1 - t) * 2 * w;
        if (k === 3 && i % 21 > 17) continue;
        const l = 150 + (i % 2 ? 34 : -14) + rnd() * 14; box(x + sx - 5, y, 13, 256, `rgb(${l},${l - 8},${l - 26})`);
      }
      if (k === 2) for (let i = 0; i < 20; i++) box(x, y + i * 8, 256, 5, `rgb(${150 - i * 2},${150 - i * 2},${142 - i * 2})`); // persiana
      if (k === 7) { // escaparate con estantes
        const li = g.createLinearGradient(0, y, 0, y + 256); li.addColorStop(0, '#5d5038'); li.addColorStop(1, '#1a1713'); box(x, y, 256, 256, li);
        for (let r = 0; r < 4; r++) { for (let i = 0; i < 17; i++) { const h = 20 + rnd() * 22; box(x + i * 15 + rnd() * 3, y + 60 + r * 52 - h, 11, h, `hsl(${floor(rnd() < 0.7 ? rnd() * 55 : 190 + rnd() * 40)} ${12 + rnd() * 30}% ${12 + rnd() * 26}%)`); } box(x, y + 60 + r * 52, 256, 5, '#4b4232'); }
      }
      g.fillStyle = 'rgba(214,232,244,.13)'; g.beginPath(); g.moveTo(x + 30, y); g.lineTo(x + 100, y); g.lineTo(x + 10, y + 256); g.lineTo(x - 60, y + 256); g.fill(); // reflejo
      const f = k === 7 ? '#55585a' : '#c9c8c2'; box(x, y, 256, 11, f); box(x, y + 245, 256, 11, f); box(x, y, 11, 256, f); box(x + 245, y, 11, 256, f); box(x + 123, y, 10, 256, f);
    } else if (k === 4) for (let i = 0; i < 18; i++) { const l = g.createLinearGradient(0, y + i * 14.3, 0, y + i * 14.3 + 14.3); l.addColorStop(0, '#dcdcda'); l.addColorStop(0.7, '#a9aaa8'); l.addColorStop(1, '#5f605f'); box(x, y + i * 14.3, 256, 15, l); }
    else {
      box(x, y, 256, 256, '#b9b9b6');
      if (k === 5) { for (let i = 0; i < 16; i++) { box(x + i * 16, y, 5, 256, '#8c8c8a'); box(x + i * 16 + 5, y, 2, 256, '#dededa'); } box(x, y + 122, 256, 12, '#8f8f8c'); box(x + 122, y, 12, 256, '#8f8f8c'); }
      else for (const [py, h] of [[24, 96], [140, 92]]) { box(x + 36, y + py, 184, h, '#8f8f8c'); box(x + 44, y + py + 8, 168, h - 16, '#c4c4c0'); }
    }
    g.restore();
  }
  SIGNS.forEach(([txt, bg, fg], k) => {
    const x = (k % 2) * 512, y = 512 + floor(k / 2) * 128;
    box(x, y, 512, 128, bg); g.strokeStyle = fg; g.lineWidth = 5; g.strokeRect(x + 12, y + 12, 488, 104);
    g.fillStyle = fg; g.font = '800 70px "Barlow Semi Condensed", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, x + 256, y + 68, 440);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
type UV = [number, number, number, number];
const CELL_UV = (k: number): UV => { const u = (k % 4) / 4, v = 1 - floor(k / 4) / 4; return [u + 0.004, v - 0.246, u + 0.246, v - 0.004]; };
const SIGN_UV = (k: number): UV => { const u = (k % 2) / 2, v = 0.5 - floor(k / 2) / 8; return [u + 0.003, v - 0.122, u + 0.497, v - 0.003]; };

/** Caras sueltas de cuatro vértices. */
class Quads {
  p: number[] = []; n: number[] = []; u: number[] = []; c: number[] = []; i: number[] = [];
  quad(pts: number[][], n: [number, number, number], uv: number[][], lo: number[], hi = lo) {
    const k = this.p.length / 3;
    pts.forEach((q, j) => { this.p.push(q[0], q[1], q[2]); this.n.push(...n); this.u.push(uv[j][0], uv[j][1]); const c = j < 2 ? lo : hi; this.c.push(c[0], c[1], c[2]); });
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  mesh(m: THREE.Material, cast: boolean) {
    const g = new THREE.BufferGeometry();
    for (const [name, a, size] of [['position', this.p, 3], ['normal', this.n, 3], ['uv', this.u, 2], ['color', this.c, 3]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(a, size));
    g.setIndex(this.i);
    const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true;
    return o;
  }
}

// ---------- La ciudad entera ----------
export interface CityCtx {
  scene: THREE.Scene; half: number; rnd: () => number; kit: Kit; sky: THREE.Texture; skyYaw: number; buildings: Building[]; street: Street;
  groundAt(x: number, z: number): number;
  roadDist(x: number, z: number): number;
  cars: ReturnType<typeof createCars>;
}
const CHUNK = 120, NEIGH = 60;
const MAT = { revoque: [0.342, 0.266, 0.188], ladrillo: [0.418, 0.175, 0.087], concreto: [0.25, 0.227, 0.184] } as const; // color medio (lineal) de cada textura

export function buildCity({ scene, half, rnd, kit, sky, skyYaw, buildings, street, groundAt, roadDist, cars }: CityCtx) {
  const at = atlas(rnd); kit.own.push(at);
  const own = <T extends THREE.Material>(m: T) => { kit.own.push(m); return m; };
  const glassM = own(new THREE.MeshStandardMaterial({ map: at, vertexColors: true, roughness: 0.12, envMap: sky, envMapIntensity: 2.2 })); glassM.envMapRotation.y = skyYaw;
  const solidM = own(new THREE.MeshStandardMaterial({ map: at, vertexColors: true, roughness: 0.7 }));
  const ironM = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
  const wallM = { revoque: kit.surface('revoque'), ladrillo: kit.surface('ladrillo'), concreto: kit.surface('concreto') }; // desde el principio, para que su textura ya esté cargada
  const wireM = own(new THREE.LineBasicMaterial({ color: 0x101214 }));
  const relief = Object.fromEntries(Object.entries(RELIEF).map(([k, f]) => [k, f()])) as Record<Relief, THREE.BufferGeometry>;
  kit.own.push(...Object.values(relief));

  // Edificios por trozo y, para saber qué paredes quedan pegadas a un vecino, por celdas.
  const inChunk = new Map<string, Building[]>(), near = new Map<string, Building[]>();
  const add = (m: Map<string, Building[]>, k: string, b: Building) => { const l = m.get(k); if (l) l.push(b); else m.set(k, [b]); };
  const box = new Map<Building, [number, number, number, number]>();
  for (const b of buildings) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < b.p.length; i += 2) { x0 = min(x0, b.p[i]); x1 = max(x1, b.p[i]); z0 = min(z0, b.p[i + 1]); z1 = max(z1, b.p[i + 1]); }
    box.set(b, [x0, x1, z0, z1]);
    add(inChunk, `${floor((x0 + x1) / 2 / CHUNK)},${floor((z0 + z1) / 2 / CHUNK)}`, b);
    for (let a = floor(x0 / NEIGH); a <= floor(x1 / NEIGH); a++) for (let c = floor(z0 / NEIGH); c <= floor(z1 / NEIGH); c++) add(near, `${a},${c}`, b);
  }
  const inside = (P: number[], x: number, z: number) => {
    let c = false;
    for (let i = 0, n = P.length / 2, j = n - 1; i < n; j = i++) if ((P[i * 2 + 1] > z) !== (P[j * 2 + 1] > z) && x < ((P[j * 2] - P[i * 2]) * (z - P[i * 2 + 1])) / (P[j * 2 + 1] - P[i * 2 + 1]) + P[i * 2]) c = !c;
    return c;
  };
  const built = (x: number, z: number, self: Building) => (near.get(`${floor(x / NEIGH)},${floor(z / NEIGH)}`) ?? []).some((b) => { const q = box.get(b)!; return b !== self && x > q[0] && x < q[1] && z > q[2] && z < q[3] && inside(b.p, x, z); });
  const outdoor = <T extends { x: number; z: number }>(l: T[]) => { const m = new Map<string, T[]>(); for (const o of l) { const k = `${floor(o.x / CHUNK)},${floor(o.z / CHUNK)}`, c = m.get(k); if (c) c.push(o); else m.set(k, [o]); } return m; };
  const posts = outdoor(street.posts.map((p, i) => ({ ...p, next: street.posts[i + 1]?.run === p.run ? street.posts[i + 1] : null, i }))), lamps = outdoor(street.lamps);

  const col = new THREE.Color();
  const lin = (hex: number, k = 1) => { col.setHex(hex); return [col.r * k, col.g * k, col.b * k]; };
  function make(cx: number, cz: number) {
    const key = `${cx},${cz}`, list = inChunk.get(key) ?? [], pl = posts.get(key) ?? [], ll = lamps.get(key) ?? [];
    if (!list.length && !pl.length && !ll.length) return null;
    const walls = { revoque: new Quads(), ladrillo: new Quads(), concreto: new Quads() }, glass = new Quads(), solid = new Quads();
    const items = new Map<Relief | 'auto', number[]>(); // x, y, z, giro, escala x, escala y, r, g, b
    const put = (k: Relief | 'auto', x: number, y: number, z: number, yaw: number, sx: number, sy: number, c: number[]) => { let l = items.get(k); if (!l) items.set(k, l = []); l.push(x, y, z, yaw, sx, sy, c[0], c[1], c[2]); };

    for (const b of list) {
      const n = b.p.length / 2, [x0, x1, z0, z1] = box.get(b)!;
      let seed = 1 + (b.v * 7919 + Math.abs(floor(x0 * 13 + z0 * 31))) % 2147480000, area = 0;
      const roll = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), pick = <T,>(xs: readonly T[]) => xs[floor(roll() * xs.length)];
      roll(); roll();
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += b.p[i * 2] * b.p[j * 2 + 1] - b.p[j * 2] * b.p[i * 2 + 1]; }
      const P: [number, number][] = Array.from({ length: n }, (_, i) => { const k = area > 0 ? n - 1 - i : i; return [b.p[k * 2], b.p[k * 2 + 1]]; }); // el interior queda a la derecha
      area = Math.abs(area) / 2;
      const W = P.map(([ax, az], i) => { const [bx, bz] = P[(i + 1) % n], len = hypot(bx - ax, bz - az) || 1e-6, dx = (bx - ax) / len, dz = (bz - az) / len; return { ax, az, dx, dz, len, nx: -dz, nz: dx }; });
      // El cierre recto de un circuito importado puede pasar por encima de edificios: esos no se dibujan.
      if (W.some((w) => { for (let u = 0; u < w.len; u += 4) if (roadDist(w.ax + w.dx * u, w.az + w.dz * u) < half + 1) return true; return false; })) continue;
      const g0 = min(...P.map(([x, z]) => groundAt(x, z)), groundAt((x0 + x1) / 2, (z0 + z1) / 2)), top = g0 + b.h, floors = max(1, round(b.h / 3)), fh = b.h / floors;
      const r = roll(), kind = b.h > 14 ? (r < 0.6 ? 'revoque' : 'concreto') : r < 0.7 ? 'revoque' : r < 0.85 ? 'ladrillo' : 'concreto', mean = MAT[kind], q = walls[kind];
      // Pintura algo gastada: el color elegido, llevado al tono medio de la textura.
      const paintC = kind === 'revoque' ? lin(WALLS[b.v % WALLS.length], 0.62).map((v, i) => (v * 0.86 + 0.05) / mean[i]) : kind === 'ladrillo' ? [0.85, 0.85, 0.85] : [1.25, 1.22, 1.18];
      const tone = (k: number) => paintC.map((v) => v * k), tile = kind === 'concreto' ? 8 : 3, base = kind === 'revoque' && roll() < 0.6 ? pick([0.42, 0.5, 0.6]) : 0.82;
      const frame = pick([[0.75, 0.75, 0.72], [0.05, 0.05, 0.05], [0.1, 0.07, 0.045], [0.5, 0.5, 0.5]]), iron = pick([[0.03, 0.03, 0.03], [0.6, 0.6, 0.57], [0.09, 0.05, 0.03]]), accent = lin(pick([0x7a3428, 0x3d6152, 0x3a566e, 0x9a7434, 0x5b5f63, 0x8d8d88, 0x5e3c42, 0x4a3426]), 0.85);
      const shopHouse = roll() < 0.5;
      for (const w of W) {
        const { ax, az, dx, dz, nx, nz, len } = w, yaw = atan2(-dz, dx), nn: [number, number, number] = [nx, 0, nz];
        const pt = (u: number, y: number, out: number) => [ax + dx * u + nx * out, y, az + dz * u + nz * out];
        const face = (to: Quads, u0: number, u1: number, y0: number, y1: number, out: number, uv: UV, lo: number[], hi = lo) => to.quad([pt(u0, y0, out), pt(u1, y0, out), pt(u1, y1, out), pt(u0, y1, out)], nn, [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]], lo, hi);
        const plain = (y0: number, y1: number, lo: number[], hi: number[]) => face(q, 0, len, y0, y1, 0, [0, y0 / tile, len / tile, y1 / tile], lo, hi);
        const hb = min(0.95, b.h * 0.4);
        plain(g0 - 1.5, g0 + hb, tone(base * 0.6), tone(base * 0.9)); // zócalo, sucio abajo
        plain(g0 + hb, top, tone(0.9), tone(1));
        const mx = ax + dx * len / 2, mz = az + dz * len / 2, dr = roadDist(mx, mz), front = dr < 48 && roadDist(mx + nx * 3, mz + nz * 3) < dr - 1, close = dr < 42;
        if (front && dr > 12.5 && len > 6 && roll() < 0.55) { // auto estacionado frente a la casa
          const [x, , z] = pt(len * (0.3 + 0.4 * roll()), 0, 2.1);
          if (!built(x + nx * 2, z + nz * 2, b)) put('auto', x, groundAt(x, z), z, yaw + (roll() < 0.5 ? PI / 2 : -PI / 2), 1, 1, lin(pick([0xb9bcc0, 0xe8e8e4, 0x17191c, 0x7c1f1f, 0x23406b, 0x5d6063, 0x9a8f7a])));
        }
        const bays = floor((len - 0.5) / 3.05);
        if (bays < 1 || b.h < 2.8 || built(mx + nx * 2, mz + nz * 2, b)) continue;
        const bw = len / bays, door = front ? floor(roll() * bays) : -1, shop = front && dr < 30 && shopHouse && b.h < 16;
        for (let k = 0; k < bays; k++) {
          const u = (k + 0.5) * bw, balcony = front && roll() < 0.3;
          for (let f = 0; f < floors; f++) {
            const y = g0 + f * fh, shade = 0.85 + roll() * 0.3;
            const hole = (to: Quads, cell: number, ww: number, hh: number, y0: number, c: number[], rel: Relief[], rc: number[], w0: number, h0: number) => {
              face(to, u - ww / 2, u + ww / 2, y0, y0 + hh, 0.02, CELL_UV(cell), c);
              if (close) for (const k2 of rel) { const [x, yy, z] = pt(u, y0, 0.02); put(k2, x, yy, z, yaw, ww / w0, hh / h0, k2 === 'reja' || k2 === 'balcon' ? iron : rc); }
            };
            if (f === 0 && front && k === door) hole(solid, 6, 1.1, 2.2, y, accent, ['puerta'], accent, 1.1, 2.2);
            else if (f === 0 && shop) {
              const ww = min(bw - 0.35, 3), hh = min(2.45, fh - 0.55), open = roll() < 0.5, sg = floor(roll() * SIGNS.length);
              if (open) hole(glass, 7, ww, hh, y, [1.1, 1.1, 1.1], ww > 2 && roll() < 0.7 ? ['toldo'] : [], accent, 3, 2.45); else hole(solid, 4, ww, hh, y, roll() < 0.5 ? accent : [0.42, 0.43, 0.42], ['cortina'], [0.42, 0.43, 0.42], 2.7, 2.45);
              if (!open && ww > 2 && roll() < 0.75) face(solid, u - ww * 0.48, u + ww * 0.48, y + hh + 0.12, y + hh + 0.12 + ww * 0.17, 0.36, SIGN_UV(sg), [1, 1, 1]);
            } else if (f === 0 && front && bw > 2.8 && roll() < 0.3) hole(solid, 5, 2.6, min(2.4, fh - 0.3), y, accent, ['zaguan'], accent, 2.6, 2.4);
            else if (f > 0 && balcony && bw > 2.6) hole(glass, 1 + floor(roll() * 3), 1.6, min(2.1, fh - 0.4), y + 0.1, [shade, shade, shade], ['balcon'], iron, 1.6, 2.1);
            else if (roll() < (front ? 0.92 : f ? 0.7 : 0.45)) {
              const ww = min(1.5, bw - 0.7), y0 = y + (f ? 0.95 : 1.05), hh = min(1.35, fh - 1.4);
              if (hh > 0.7) hole(glass, floor(roll() * 4), ww, hh, y0, [shade, shade, shade], f === 0 ? ['marco', 'reja'] : ['marco'], frame, 1.5, 1.35);
            }
          }
        }
      }
      // Pretil que remata la fachada, con las esquinas a inglete, y azotea.
      const trim = kind === 'revoque' ? tone(roll() < 0.5 ? 1.25 : 0.6) : tone(0.9), out = 0.12, yb = top - 0.32, yt = top + 0.05;
      const ring = P.map(([x, z], i) => { const a = W[(i + n - 1) % n], c = W[i], k = 1 + a.nx * c.nx + a.nz * c.nz, m = k < 0.4 ? 1 : out / k; return k < 0.4 ? [x + c.nx * out, z + c.nz * out] : [x + (a.nx + c.nx) * m, z + (a.nz + c.nz) * m]; });
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, [ax, az] = ring[i], [bx, bz] = ring[j], w = W[i], L = w.len / tile, uv = [[0, 0], [L, 0], [L, 0.12], [0, 0.12]];
        q.quad([[ax, yb, az], [bx, yb, bz], [bx, yt, bz], [ax, yt, az]], [w.nx, 0, w.nz], uv, trim);
        q.quad([[ax, yt, az], [bx, yt, bz], [P[j][0], yt, P[j][1]], [P[i][0], yt, P[i][1]]], [0, 1, 0], uv, trim);
        q.quad([[P[i][0], yb, P[i][1]], [P[j][0], yb, P[j][1]], [bx, yb, bz], [ax, yb, az]], [0, -1, 0], uv, tone(0.6));
      }
      const R = walls.concreto, k0 = R.p.length / 3;
      for (const [x, z] of P) { R.p.push(x, top, z); R.n.push(0, 1, 0); R.u.push(x / 5, z / 5); R.c.push(0.9, 0.85, 0.8); }
      for (const [a, b2, c] of THREE.ShapeUtils.triangulateShape(P.map(([x, z]) => new THREE.Vector2(x, z)), [])) {
        const up = (P[b2][1] - P[a][1]) * (P[c][0] - P[a][0]) - (P[b2][0] - P[a][0]) * (P[c][1] - P[a][1]) > 0;
        R.i.push(k0 + a, k0 + (up ? b2 : c), k0 + (up ? c : b2));
      }
      if (b.h > 4 && b.h < 20) for (let t = 0, m = area > 250 ? 2 : 1; t < 8 && m > 0; t++) {
        const x = x0 + (x1 - x0) * (0.2 + 0.6 * roll()), z = z0 + (z1 - z0) * (0.2 + 0.6 * roll());
        if (!inside(b.p, x, z)) continue;
        const s = 0.8 + roll() * 0.3; put('tinaco', x, top, z, roll() * 6, s, s, pick([[0.025, 0.025, 0.028], [0.025, 0.025, 0.028], [0.3, 0.28, 0.24], [0.06, 0.11, 0.2]])); m--;
      }
    }

    // Postes con sus cables, y farolas.
    const wire: number[] = [], POLE = [0.32, 0.31, 0.29];
    for (const p of pl) {
      const y = groundAt(p.x, p.z) + 0.4;
      put('poste', p.x, y, p.z, p.yaw, 1, 1, POLE);
      if (p.i % 4 === 1) put('transformador', p.x, y, p.z, p.yaw, 1, 1, [0.36, 0.38, 0.37]);
      if (!p.next) continue;
      const y2 = groundAt(p.next.x, p.next.z) + 0.4, L = hypot(p.next.x - p.x, p.next.z - p.z);
      if (L > 50) continue;
      for (const [side, h, sag] of [[-0.85, 8.72, 0.5], [-0.3, 8.72, 0.6], [0.3, 8.72, 0.45], [0.85, 8.72, 0.7], [-0.6, 7.55, 0.8], [0.1, 7.55, 1], [0.6, 7.55, 0.9], [0.15, 6.2, 1.1]]) for (let k = 0; k < 10; k++) for (const t of [k / 10, (k + 1) / 10]) {
        const cy = cos(p.yaw) * (1 - t) + cos(p.next.yaw) * t, sy = sin(p.yaw) * (1 - t) + sin(p.next.yaw) * t;
        wire.push(p.x + (p.next.x - p.x) * t + cy * side, y + (y2 - y) * t + h - sag * 4 * t * (1 - t), p.z + (p.next.z - p.z) * t - sy * side);
      }
    }
    for (const l of ll) put('farola', l.x, groundAt(l.x, l.z) + 0.4, l.z, l.yaw, 1, 1, [0.05, 0.06, 0.06]);

    const out = new THREE.Group();
    for (const k of Object.keys(walls) as (keyof typeof walls)[]) if (walls[k].i.length) out.add(walls[k].mesh(wallM[k], true));
    if (glass.i.length) out.add(glass.mesh(glassM, false));
    if (solid.i.length) out.add(solid.mesh(solidM, false));
    const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), at3 = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const [k, l] of items) for (const [g, mat] of k === 'auto' ? [[cars.paint, cars.paintM], [cars.trim, cars.trimM]] as const : [[relief[k], ironM]] as const) {
      const im = new THREE.InstancedMesh(g, mat, l.length / 9);
      for (let i = 0; i < l.length; i += 9) {
        im.setMatrixAt(i / 9, m.compose(at3.set(l[i], l[i + 1], l[i + 2]), rot.setFromAxisAngle(UP, l[i + 3]), sc.set(l[i + 4], l[i + 5], k === 'tinaco' ? l[i + 4] : 1)));
        if (mat !== cars.trimM) im.setColorAt(i / 9, col.setRGB(l[i + 6], l[i + 7], l[i + 8]));
      }
      im.castShadow = im.receiveShadow = true;
      out.add(im);
    }
    if (wire.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3)); out.add(new THREE.LineSegments(g, wireM)); }
    return out;
  }

  // Un trozo escondido, para que sus materiales se compilen al empezar aunque la ciudad quede lejos.
  const first = posts.keys().next().value ?? inChunk.keys().next().value;
  if (first) { const [a, b] = first.split(',').map(Number), warm = make(a, b); if (warm) { warm.visible = false; scene.add(warm); } }
  return stream(scene, CHUNK, 400, make);
}
