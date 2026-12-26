// Vegetación realista (árboles con hojas, sotobosque, pasto que sigue al ciclista) y, en el Bosque del Lago,
// casas de entramado de madera con tejas, lago con reflejo y puente. Cada clima tiene su flora: bosque templado,
// costa con palmas, desierto y selva. Diseño propio en código; texturas CC0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Water } from 'three/examples/jsm/objects/Water.js';
import type { Route } from './route';
import { SUN, SUN_COLOR, waveTexture, type Kit, type Surface } from './realista';

const { PI, sin, cos, max, min, floor, hypot, atan2, sqrt } = Math;
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export type Rnd = () => number;

/** Acumulador de triángulos con normal, UV y color. */
export class Buf {
  p: number[] = []; n: number[] = []; u: number[] = []; c: number[] = []; i: number[] = [];
  vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, r: number, g = r, b = r) {
    this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.u.push(u, v); this.c.push(r, g, b);
    return this.p.length / 3 - 1;
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    return g;
  }
}

/** Tramo de tronco o rama entre dos puntos. */
export function limb(w: Buf, a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, sides: number, v0 = 0) {
  const d = b.clone().sub(a), len = d.length(); d.normalize();
  const x = V(1, 0, 0).cross(d).lengthSq() > 0.01 ? V(1, 0, 0).cross(d).normalize() : V(0, 0, 1), y = d.clone().cross(x);
  const rep = max(1, Math.round(ra * 5)), base = w.p.length / 3;
  for (let k = 0; k <= sides; k++) {
    const t = (k / sides) * PI * 2, n = x.clone().multiplyScalar(cos(t)).addScaledVector(y, sin(t));
    w.vert(a.clone().addScaledVector(n, ra), n, (k / sides) * rep, v0, 0.8);
    w.vert(b.clone().addScaledVector(n, rb), n, (k / sides) * rep, v0 + len / 1.6, 0.8);
    if (k) { const q = base + k * 2; w.i.push(q - 2, q, q - 1, q, q + 1, q - 1); }
  }
}

/** Árbol de hoja ancha. `far`: pocas hojas grandes y solo el tronco. */
function broadleaf(rnd: Rnd, H: number, R: number, far: boolean) {
  const w = new Buf(), l = new Buf(), core = V(0, H * 0.66, 0);
  const tips: THREE.Vector3[] = [];
  let a = V(0, -0.4, 0), r = H * 0.03;
  const bend = V((rnd() - 0.5) * 0.12, 0, (rnd() - 0.5) * 0.12), trunk: THREE.Vector3[] = [a];
  for (let k = 1; k <= 5; k++) {
    const b = V(bend.x * H * (k / 5) ** 2 * 2, (H * 0.86 * k) / 5, bend.z * H * (k / 5) ** 2 * 2);
    limb(w, a, b, k === 1 ? r * 1.55 : r, r * 0.8, far ? 5 : 8, k);
    a = b; r *= 0.8; trunk.push(b);
  }
  const arms = 9;
  for (let k = 0; k < arms; k++) {
    const t = 0.34 + 0.6 * (k / (arms - 1)), seg = min(4, floor(t * 5)), base = trunk[seg].clone().lerp(trunk[seg + 1], t * 5 - seg);
    const yaw = k * 2.4 + rnd() * 0.8, up = 0.25 + 0.9 * t * t + rnd() * 0.25, reach = R * (1.05 - 0.55 * Math.abs(t - 0.45)) * (0.75 + rnd() * 0.35);
    const mid = base.clone().add(V(cos(yaw) * reach * 0.5, up * reach * 0.35, sin(yaw) * reach * 0.5)), end = base.clone().add(V(cos(yaw) * reach * 0.9, up * reach * 0.85, sin(yaw) * reach * 0.9));
    if (!far) { limb(w, base, mid, H * 0.011, H * 0.007, 5); limb(w, mid, end, H * 0.007, H * 0.003, 4); }
    tips.push(mid, end);
    for (let j = 0; j < 3; j++) {
      const tw = mid.clone().lerp(end, 0.3 + j * 0.3).add(V((rnd() - 0.5) * reach * 0.8, (rnd() - 0.1) * reach * 0.45, (rnd() - 0.5) * reach * 0.8));
      if (!far) limb(w, mid.clone().lerp(end, 0.2 + j * 0.3), tw, H * 0.004, H * 0.0015, 3);
      tips.push(tw);
    }
  }
  const cards = far ? 46 : 430, size = (far ? 0.42 : 0.14) * R + 0.32, q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let k = 0; k < cards; k++) {
    const t = tips[k % tips.length], sp = R * 0.3, c = V(t.x + (rnd() - 0.5) * sp * 2, t.y + (rnd() - 0.4) * sp * 1.5, t.z + (rnd() - 0.5) * sp * 2);
    const out = c.clone().sub(core), depth = min(1, hypot(out.x / R, out.y / (H * 0.36), out.z / R));
    const n = out.normalize().add(V(0, 0.35, 0)).normalize();
    // Dentro y debajo de la copa hay menos luz: se hornea en el color.
    const shade = (0.32 + 0.68 * depth) * (0.72 + 0.28 * min(1, max(0, (c.y - H * 0.3) / (H * 0.5)))), warm = 0.94 + rnd() * 0.16;
    e.set(rnd() * PI * 2, rnd() * PI * 2, rnd() * PI * 2); q.setFromEuler(e);
    const s = size * (0.75 + rnd() * 0.5), i0 = l.p.length / 3;
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) l.vert(V(cx * s, cy * s, 0).applyQuaternion(q).add(c), n, (cx + 1) / 2, (cy + 1) / 2, shade * warm, shade, shade * 0.9);
    l.i.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  }
  const leaf = l.geo(); leaf.userData.leaf = 4;
  return { wood: w.geo(), leaf };
}

/** Abeto: pisos de ramas caídas, cada una una lámina doblada por el tallo. */
function conifer(rnd: Rnd, H: number, R: number, far: boolean) {
  const w = new Buf(), l = new Buf();
  limb(w, V(0, -0.4, 0), V(0, H * 0.5, 0), H * 0.021, H * 0.012, far ? 5 : 8);
  limb(w, V(0, H * 0.5, 0), V(0, H * 0.97, 0), H * 0.012, 0.02, far ? 4 : 6);
  const floors = far ? 9 : 19, per = far ? 5 : 7;
  for (let f = 0; f < floors; f++) {
    const t = f / (floors - 1), y = H * (0.13 + 0.83 * t), L = R * (1 - t) ** 0.85 * (0.85 + rnd() * 0.25) + 0.45, wd = L * (far ? 0.78 : 0.56);
    for (let k = 0; k < per; k++) {
      const yaw = (k / per) * PI * 2 + f * 0.9 + rnd() * 0.5, dx = cos(yaw), dz = sin(yaw), droop = 0.12 + 0.3 * (1 - t) + rnd() * 0.12;
      const at = (along: number, side: number) => V(dx * along - dz * side, y - along * along / L * droop * 1.3 + L * 0.1 * (1 - along / L) - Math.abs(side) * 0.35, dz * along + dx * side);
      const lit = (0.55 + 0.45 * t) * (0.85 + rnd() * 0.3), i0 = l.p.length / 3;
      for (const m of far ? [0, 1] : [0, 0.5, 1]) for (const sd of [-1, 0, 1]) {
        const p = at(L * m, sd * wd);
        l.vert(p, V(dx * 0.7 - dz * sd * 0.4, 0.85, dz * 0.7 + dx * sd * 0.4).normalize(), (sd + 1) / 2, m, lit * (0.4 + 0.6 * m));
      }
      for (const r of far ? [0] : [0, 3]) for (const c of [0, 1]) { const q = i0 + r + c; l.i.push(q, q + 1, q + 3, q + 1, q + 4, q + 3); }
    }
  }
  const leaf = l.geo(); leaf.userData.leaf = far ? 6 : 9;
  return { wood: w.geo(), leaf };
}

/** Mata: racimos de hojas en media esfera. */
function bush(rnd: Rnd, cards: number) {
  const l = new Buf(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let k = 0; k < cards; k++) {
    const th = rnd() * PI * 2, up = rnd(), r = 0.45 + 0.4 * rnd(), n = V(cos(th) * sqrt(1 - up * up), up, sin(th) * sqrt(1 - up * up)), c = V(n.x * r * 1.2, 0.15 + n.y * r, n.z * r * 1.2);
    e.set(rnd() * 6.3, rnd() * 6.3, rnd() * 6.3); q.setFromEuler(e);
    const s = 0.36 + rnd() * 0.2, i0 = l.p.length / 3, sh = 0.35 + 0.65 * up;
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) l.vert(V(cx * s, cy * s, 0).applyQuaternion(q).add(c), n, (cx + 1) / 2, (cy + 1) / 2, sh);
    l.i.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  }
  return l.geo();
}

function fern(rnd: Rnd) {
  const l = new Buf();
  for (let k = 0; k < 9; k++) {
    const yaw = (k / 9) * PI * 2 + rnd() * 0.5, L = 0.75 + rnd() * 0.45, dx = cos(yaw), dz = sin(yaw), wd = L * 0.24, i0 = l.p.length / 3;
    for (let m = 0; m <= 3; m++) {
      const t = m / 3, out = L * (0.12 + 0.88 * t), y = L * (0.95 * t - 0.72 * t * t) + 0.02;
      for (const sd of [-1, 1]) l.vert(V(dx * out - dz * sd * wd, y, dz * out + dx * sd * wd), V(dx * 0.3, 1, dz * 0.3).normalize(), (sd + 1) / 2, t, 0.45 + 0.55 * t);
      if (m) { const q = i0 + m * 2; l.i.push(q - 2, q - 1, q, q - 1, q + 1, q); }
    }
  }
  return l.geo();
}

/** Mechón de pasto (o juncos): briznas curvas de tres tramos. */
function blades(rnd: Rnd, n: number, h: number, spread: number, wide: number) {
  const g = new Buf();
  for (let k = 0; k < n; k++) {
    const th = rnd() * PI * 2, r = spread * sqrt(rnd()), x = cos(th) * r, z = sin(th) * r, yaw = rnd() * PI, H = h * (0.6 + rnd() * 0.6), lean = (0.15 + rnd() * 0.45) * H, la = rnd() * PI * 2;
    const i0 = g.p.length / 3, tone = 0.85 + rnd() * 0.3, nn = V(cos(la) * 0.25, 1, sin(la) * 0.25).normalize();
    for (let m = 0; m <= 2; m++) {
      const t = m / 3, wd = wide * (1 - t * 0.7), y = H * t * (1 - 0.12 * t), o = lean * t * t, s = tone * (0.3 + 0.8 * t);
      for (const sd of [-1, 1]) g.vert(V(x + cos(la) * o + cos(yaw) * wd * sd, y, z + sin(la) * o + sin(yaw) * wd * sd), nn, 0, t, s * 0.86, s, s * 0.52);
      if (m) { const q = i0 + m * 2; g.i.push(q - 2, q - 1, q, q - 1, q + 1, q); }
    }
    const tip = g.vert(V(x + cos(la) * lean, H * 0.88, z + sin(la) * lean), nn, 0, 1, tone * 1.05, tone * 1.1, tone * 0.62);
    g.i.push(i0 + 4, i0 + 5, tip);
  }
  return g.geo();
}

/** Grupo de flores: tallo fino y cinco pétalos; el tinte de cada ejemplar da el color. */
function flowers(rnd: Rnd) {
  const g = new Buf(), up = V(0, 1, 0);
  for (let k = 0; k < 7; k++) {
    const x = (rnd() - 0.5) * 0.9, z = (rnd() - 0.5) * 0.9, h = 0.28 + rnd() * 0.25, s = 0.045 + rnd() * 0.025, tilt = (rnd() - 0.5) * 0.06;
    const a = g.vert(V(x - 0.006, 0, z), up, 0, 0, 0.15, 0.3, 0.08), b = g.vert(V(x + 0.006, 0, z), up, 0, 0, 0.15, 0.3, 0.08), c = g.vert(V(x + tilt, h, z), up, 0, 0, 0.25, 0.45, 0.12);
    g.i.push(a, b, c);
    const o = g.vert(V(x + tilt, h + 0.012, z), up, 0, 0, 1, 0.72, 0.1);
    for (let j = 0; j < 5; j++) {
      const t = (j / 5) * PI * 2, e = 0.42;
      const p = g.vert(V(x + tilt + cos(t - e) * s * 0.8, h + 0.02, z + sin(t - e) * s * 0.8), up, 0, 0, 1), q = g.vert(V(x + tilt + cos(t) * s * 1.25, h + 0.01, z + sin(t) * s * 1.25), up, 0, 0, 1), r = g.vert(V(x + tilt + cos(t + e) * s * 0.8, h + 0.02, z + sin(t + e) * s * 0.8), up, 0, 0, 1);
      g.i.push(o, q, p, o, r, q);
    }
  }
  return g.geo();
}

/** Hojas largas en roseta: cada una sale de `at` hacia arriba (`up`, rad) y se vence `droop` rad hasta la punta. */
function fronds(l: Buf, rnd: Rnd, at: THREE.Vector3, o: { n: number; len: number; wide: number; up: number; droop: number; segs: number; fold?: number; tone?: [number, number, number]; yaw0?: number }) {
  const { n, len, wide, segs, fold = 0.35, tone = [1, 1, 1] } = o;
  for (let k = 0; k < n; k++) {
    const yaw = (o.yaw0 ?? 0) + (k / n) * PI * 2 + (rnd() - 0.5) * 0.5, L = len * (0.85 + rnd() * 0.3), dx = cos(yaw), dz = sin(yaw), i0 = l.p.length / 3, lit = 0.85 + rnd() * 0.3;
    let el = o.up + (rnd() - 0.5) * 0.25, out = 0.04, y = 0;
    for (let m = 0; m <= segs; m++) {
      const t = m / segs, shade = lit * (0.45 + 0.55 * min(1, t * 1.6 + 0.15));
      const nx = -sin(el), ny = cos(el); // normal del lomo de la hoja
      for (const sd of [-1, 0, 1]) {
        const w = wide * sd, dip = -Math.abs(sd) * wide * fold;
        l.vert(V(at.x + dx * (out + nx * dip) - dz * w, at.y + y + ny * dip, at.z + dz * (out + nx * dip) + dx * w), V(dx * nx * 0.6 - dz * sd * 0.35, max(0.35, ny), dz * nx * 0.6 + dx * sd * 0.35).normalize(), (sd + 1) / 2, t, shade * tone[0], shade * tone[1], shade * tone[2]);
      }
      if (m) for (const c of [0, 1]) { const q = i0 + (m - 1) * 3 + c; l.i.push(q, q + 1, q + 3, q + 1, q + 4, q + 3); }
      out += cos(el) * L / segs; y += sin(el) * L / segs; el -= (o.droop * (0.5 + t)) / segs;
    }
  }
}

/** Palma de tronco curvo, con hojas nuevas arriba, vencidas abajo y alguna seca. */
function palm(rnd: Rnd, H: number, far: boolean) {
  const w = new Buf(), l = new Buf(), lean = 0.1 + rnd() * 0.16, th = rnd() * 6.3, at = (t: number) => V(cos(th) * H * lean * t * t, H * t - 0.4 * (1 - t), sin(th) * H * lean * t * t), n = far ? 3 : 8;
  for (let k = 0; k < n; k++) limb(w, at(k / n), at((k + 1) / n), 0.21 - 0.08 * (k / n) + (k ? 0 : 0.09), 0.21 - 0.08 * ((k + 1) / n), far ? 5 : 9, (k * H) / n / 1.6);
  const top = at(1), segs = far ? 3 : 6, f = (m: number, len: number, up: number, droop: number, tone?: [number, number, number]) => fronds(l, rnd, top, { n: far ? Math.ceil(m * 0.7) : m, len, wide: far ? 0.62 : 0.52, up, droop, segs, tone, yaw0: rnd() * 6 });
  f(7, 3, 1.15, 1.5, [1.15, 1.15, 0.95]); f(9, 3.7, 0.65, 1.7); f(8, 3.6, 0.15, 1.4, [0.8, 0.8, 0.72]);
  if (!far) {
    f(4, 2.8, -0.75, 0.7, [1.7, 0.95, 0.75]);
    for (let k = 0; k < 6; k++) { const a = k * 1.05 + 0.4, c = V(top.x + cos(a) * 0.26, top.y - 0.28 - rnd() * 0.12, top.z + sin(a) * 0.26); limb(w, c.clone().add(V(0, 0.13, 0)), c.clone().add(V(0, -0.1, 0)), 0.09, 0.1, 6); }
  }
  return { wood: w.geo(), leaf: l.geo() };
}

/** Plátano: tallo verde y hojas grandes. Sin tallo (`H` 0) es una mata de hojas anchas del suelo. */
function banana(rnd: Rnd, H: number, len: number, far: boolean) {
  const w = new Buf(), l = new Buf();
  if (H) { limb(w, V(0, -0.3, 0), V(0.05, H, 0), 0.17, 0.09, far ? 4 : 7); for (let i = 0; i < w.c.length; i += 3) { w.c[i] = 0.5; w.c[i + 1] = 0.72; w.c[i + 2] = 0.34; } }
  fronds(l, rnd, V(0.05 * +!!H, H, 0), { n: H ? 6 : 7, len, wide: len * 0.19, up: 1.05, droop: 1.75, segs: far ? 3 : 5, fold: 0.25 });
  if (H && !far) fronds(l, rnd, V(0.05, H, 0), { n: 3, len: len * 0.8, wide: len * 0.16, up: 1.4, droop: 0.7, segs: 4, fold: 0.5, tone: [1.2, 1.2, 1] });
  return { wood: w.geo(), leaf: l.geo() };
}

/** Tubo con costillas (cactus) por una línea de puntos contenida en el plano de normal `nn`. */
function ribbed(b: Buf, pts: THREE.Vector3[], radii: number[], ribs: number, nn: THREE.Vector3) {
  let v = 0; const i0 = b.p.length / 3, R = ribs * 2 + 1;
  pts.forEach((p, j) => {
    const t = pts[min(j + 1, pts.length - 1)].clone().sub(pts[max(0, j - 1)]).normalize(), y = t.clone().cross(nn);
    if (j) v += p.distanceTo(pts[j - 1]) / 0.95;
    for (let k = 0; k < R; k++) {
      const a = (k / (ribs * 2)) * PI * 2, n = nn.clone().multiplyScalar(cos(a)).addScaledVector(y, sin(a)), tip = max(0, 1 - radii[j] / radii[0]);
      b.vert(p.clone().addScaledVector(n, radii[j] * (k % 2 ? 1 : 0.8)), n.addScaledVector(t, tip).normalize(), k / 2, v, 1);
      if (j && k) { const q = i0 + j * R + k; b.i.push(q - R - 1, q - 1, q - R, q - R, q - 1, q); }
    }
  });
}
function saguaro(rnd: Rnd, H: number, arms: number, far: boolean) {
  const b = new Buf(), ribs = far ? 5 : 11, r = 0.27, dome = [1, 0.96, 0.8, 0.5, 0.04];
  const column = (path: THREE.Vector3[], rr: number, nn: THREE.Vector3) => { // con la punta redonda
    const e = path[path.length - 1], up = e.clone().sub(path[path.length - 2]).normalize();
    ribbed(b, [...path, ...dome.slice(1).map((_, k) => e.clone().addScaledVector(up, rr * [0.35, 0.7, 0.93, 1.02][k]))], [...path.map((_, k) => rr * (k ? 1 : 0.94)), ...dome.slice(1).map((d) => rr * d)], ribs, nn);
  };
  column([V(0, -0.4, 0), V(0, H * 0.4, 0), V(0, H, 0)], r, V(1, 0, 0));
  for (let k = 0; k < arms; k++) {
    const a = k * 2.5 + rnd(), y = H * (0.34 + 0.13 * k + rnd() * 0.06), out = 0.62 + rnd() * 0.25, up = H * (0.2 + rnd() * 0.22), d = V(cos(a), 0, sin(a)), nn = V(-sin(a), 0, cos(a));
    column([[0.1, 0], [out * 0.55, 0.02], [out * 0.88, 0.16], [out, 0.42], [out, 0.42 + up]].map(([o, h]) => d.clone().multiplyScalar(o).add(V(0, y + h, 0))), r * 0.68, nn);
  }
  return b.geo();
}
/** Biznaga: cactus de barril. */
function barrel() { const b = new Buf(), pr = [[0, 0.24], [0.12, 0.31], [0.3, 0.34], [0.46, 0.29], [0.57, 0.17], [0.6, 0.02]]; ribbed(b, pr.map(([y]) => V(0, y - 0.05, 0)), pr.map(([, r]) => r), 14, V(1, 0, 0)); return b.geo(); }
/** Nopal: pencas planas que nacen unas de otras. */
function nopal(rnd: Rnd) {
  const geos: THREE.BufferGeometry[] = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const pad = (at: THREE.Vector3, yaw: number, tilt: number, s: number, depth: number) => {
    const g = new THREE.SphereGeometry(1, 10, 8), uv = g.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 0.7);
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(g.attributes.position.count * 3).fill(0.9 + rnd() * 0.25), 3));
    q.setFromEuler(e.set(0, yaw, tilt, 'YXZ')); const up = V(0, 1, 0).applyQuaternion(q);
    geos.push(g.applyMatrix4(m.compose(at.clone().addScaledVector(up, s), q, V(s * 0.66, s, s * 0.13))));
    if (depth) for (let k = 0; k < 2 + +(rnd() < 0.5); k++) { const t = (k - 0.7) * 0.75 + (rnd() - 0.5) * 0.3; pad(at.clone().addScaledVector(up, s * 1.85).addScaledVector(V(1, 0, 0).applyQuaternion(q), -t * s * 0.6), yaw + (rnd() - 0.5) * 1.1, tilt + t, s * 0.86, depth - 1); }
  };
  for (let k = 0; k < 3; k++) pad(V((rnd() - 0.5) * 0.5, -0.08, (rnd() - 0.5) * 0.5), rnd() * 6, (rnd() - 0.5) * 0.7, 0.3, 2);
  const out = mergeGeometries(geos)!; geos.forEach((g) => g.dispose()); return out;
}
/** Agave: pencas gruesas y puntiagudas. */
function agave(rnd: Rnd) {
  const g = new Buf();
  for (let k = 0; k < 26; k++) {
    const t = k / 26, yaw = k * 2.4, L = 0.75 - 0.2 * t, el0 = 0.25 + 1.1 * t + rnd() * 0.12, dx = cos(yaw), dz = sin(yaw), i0 = g.p.length / 3, s = 0.7 + rnd() * 0.25;
    for (let m = 0; m <= 3; m++) {
      const u = m / 3, el = el0 + 0.25 * u, wd = 0.085 * (m === 3 ? 0.05 : 1 - 0.35 * (u - 0.33) ** 2 * 4) * (m ? 1 : 0.7), o = 0.03 + cos(el) * L * u, y = 0.05 + sin(el) * L * u, c = s * (0.5 + 0.5 * u);
      for (const sd of [-1, 0, 1]) { const cup = sd ? 0.035 * (1 - u) : 0; g.vert(V(dx * (o - sin(el) * cup) - dz * sd * wd, y + cos(el) * cup, dz * (o - sin(el) * cup) + dx * sd * wd), V(-dx * sin(el) + dz * sd * 0.5, cos(el) + 0.2, -dz * sin(el) - dx * sd * 0.5).normalize(), 0, 0, m === 3 ? 0.1 : 0.2 * c, m === 3 ? 0.06 : 0.3 * c, m === 3 ? 0.04 : 0.24 * c); }
      if (m) for (const c2 of [0, 1]) { const q = i0 + (m - 1) * 3 + c2; g.i.push(q, q + 1, q + 3, q + 1, q + 4, q + 3); }
    }
  }
  return g.geo();
}
/** Lianas que cuelgan de la copa. */
function vines(w: Buf, rnd: Rnd, H: number, R: number) {
  for (let k = 0; k < 9; k++) {
    const a = rnd() * 6.3, r = R * (0.25 + rnd() * 0.6), y0 = H * (0.62 + rnd() * 0.12), y1 = H * (0.08 + rnd() * 0.3), sw = 0.4 + rnd() * 0.8, pt = (t: number) => V(cos(a) * r + sin(t * 3) * sw * 0.4, y0 + (y1 - y0) * t, sin(a) * r + sin(t * 4 + k) * sw * 0.3);
    for (let j = 0; j < 5; j++) limb(w, pt(j / 5), pt((j + 1) / 5), 0.035, 0.03, 3);
  }
}

function rock(rnd: Rnd, mossy = true) {
  const g = new THREE.IcosahedronGeometry(1, 4), p = g.attributes.position, v = V(), a = rnd() * 9, col: number[] = [];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = 0.22 * sin(v.x * 2.3 + a) * cos(v.z * 2.7 + a) + 0.14 * sin(v.y * 4.1 + v.x * 3.2 + a) + 0.05 * sin(v.z * 9 + v.x * 8);
    v.multiplyScalar(0.85 + n); v.y = v.y * 0.62 + 0.1;
    p.setXYZ(i, v.x, v.y, v.z);
    const moss = mossy ? max(0, min(1, (v.y - 0.25) * 2.4)) : 0; // musgo arriba
    col.push(0.62 - 0.22 * moss, 0.62 - 0.02 * moss, 0.6 - 0.34 * moss);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// ---------- Construcción por piezas (casas y puente) ----------
/** Superficies con textura y, aparte, vidrio, hierro, pintura y seto, que solo llevan color. */
export type Piece = Surface | 'vidrio' | 'hierro' | 'pintura' | 'seto';
const TILE: Partial<Record<Piece, number>> = { tabla: 1.6, revoque: 2.5, piedra: 2.2, teja: 2.4, 'teja-curva': 2, ladrillo: 1.6, concreto: 3, sillar: 2.6, banqueta: 2 };
/** Junta cajas por material, con las UV en metros y la veta a lo largo de la pieza. */
export class Build {
  private readonly geos = new Map<Piece, THREE.BufferGeometry[]>();
  private readonly m = new THREE.Matrix4(); private readonly q = new THREE.Quaternion(); private readonly e = new THREE.Euler();
  constructor(private readonly rnd: Rnd) {}
  add(k: Piece, g: THREE.BufferGeometry, tint = 1) {
    const n = g.attributes.position.count, r = tint * (0.93 + this.rnd() * 0.14), c = new Float32Array(n * 3).fill(r);
    if (k === 'teja') for (let i = 0; i < n; i++) { c[i * 3] = r * 1.45; c[i * 3 + 1] = r * 0.8; c[i * 3 + 2] = r * 0.58; } // barro cocido
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    let l = this.geos.get(k); if (!l) this.geos.set(k, l = []);
    l.push(g);
  }
  box(k: Piece, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, tint = 1) {
    const g = new THREE.BoxGeometry(w, h, d), p = g.attributes.position, nn = g.attributes.normal, uv = g.attributes.uv as THREE.BufferAttribute;
    const s = TILE[k] ?? 1, ou = this.rnd(), ov = this.rnd(), dims = [w, h, d], long = dims.indexOf(max(w, h, d));
    for (let i = 0; i < p.count; i++) {
      const c = [p.getX(i), p.getY(i), p.getZ(i)], ax = Math.abs(nn.getX(i)) > 0.5 ? [2, 1] : Math.abs(nn.getY(i)) > 0.5 ? [0, 2] : [0, 1];
      if (k === 'tabla' && ax[1] === long) ax.reverse();
      uv.setXY(i, c[ax[0]] / s + ou, c[ax[1]] / s + ov);
    }
    this.e.set(rx, ry, rz); this.q.setFromEuler(this.e);
    g.applyMatrix4(this.m.compose(V(x, y, z), this.q, V(1, 1, 1)));
    this.add(k, g, tint);
  }
  /** Viga entre dos puntos. */
  beam(a: THREE.Vector3, b: THREE.Vector3, w: number, d: number, tint = 1) {
    const L = a.distanceTo(b), g = new THREE.BoxGeometry(w, L, d), uv = g.attributes.uv as THREE.BufferAttribute, p = g.attributes.position, ou = this.rnd(), ov = this.rnd();
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getY(i) / 1.6 + ou, (p.getX(i) + p.getZ(i)) / 1.6 + ov);
    this.q.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize());
    g.applyMatrix4(this.m.compose(a.clone().lerp(b, 0.5), this.q, V(1, 1, 1)));
    this.add('tabla', g, tint);
  }
  /** Polígono plano convexo, en sentido antihorario visto de frente; la textura sube por la pendiente. */
  poly(k: Piece, pts: THREE.Vector3[], tint = 1) {
    const n = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0])).normalize(), u = V(0, 1, 0).cross(n), s = TILE[k] ?? 1;
    if (u.lengthSq() < 1e-4) u.set(1, 0, 0);
    const v = n.clone().cross(u.normalize()), b = new Buf(), o = this.rnd();
    pts.forEach((p) => b.vert(p, n, p.dot(u) / s + o, p.dot(v) / s, 1));
    for (let i = 2; i < pts.length; i++) b.i.push(0, i - 1, i);
    this.add(k, b.geo(), tint);
  }
  /** Añade una geometría que ya trae su color. */
  raw(k: Piece, g: THREE.BufferGeometry) { const l = this.geos.get(k); if (l) l.push(g); else this.geos.set(k, [g]); }
  parts(mat: (k: Piece) => THREE.Material) {
    return [...this.geos].map(([k, l]) => { const g = mergeGeometries(l)!; l.forEach((x) => x.dispose()); return [g, mat(k), k] as [THREE.BufferGeometry, THREE.Material, Piece]; });
  }
  finish(mat: (k: Piece) => THREE.Material) {
    const out = new THREE.Group();
    for (const [g, mt] of this.parts(mat)) { const m = new THREE.Mesh(g, mt); m.castShadow = m.receiveShadow = true; out.add(m); }
    return out;
  }
}

const DARK = 0.42; // vigas teñidas, más oscuras que las tablas

/** Casa de entramado de madera: zócalo de piedra, revoque, tejado empinado de tejas sueltas, porche y chimenea. */
function house(rnd: Rnd, o: { w: number; d: number; floors: 1 | 2; porch: boolean; oriel: boolean }) {
  const b = new Build(rnd), { w, d } = o, g0 = 0.45, fh = 2.7;
  b.box('piedra', w + 0.3, 2.2, d + 0.3, 0, g0 - 1.1, 0);
  /** Pared de entramado: revoque ya puesto; montantes, riostras y ventanas. dir: hacia fuera. */
  const wall = (len: number, y0: number, h: number, at: (u: number, y: number, out: number) => THREE.Vector3, yaw: number, door: boolean) => {
    const bays = max(3, Math.round(len / 1.55)), bw = len / bays, mid = floor(bays / 2);
    const bar = (u0: number, v0: number, u1: number, v1: number, s = 0.17) => b.beam(at(u0, y0 + v0, 0.03), at(u1, y0 + v1, 0.03), s, s, DARK);
    bar(-len / 2, 0.08, len / 2, 0.08); bar(-len / 2, h - 0.08, len / 2, h - 0.08);
    for (let k = 0; k <= bays; k++) bar(-len / 2 + k * bw, 0, -len / 2 + k * bw, h, k === 0 || k === bays ? 0.26 : 0.16);
    for (let k = 0; k < bays; k++) {
      const u = -len / 2 + (k + 0.5) * bw;
      if (door && k === mid) {
        const p = at(u, y0 + 1.05, 0.02); b.box('tabla', bw * 0.72, 2.1, 0.12, p.x, p.y, p.z, 0, yaw, 0, 0.6);
        bar(u - bw * 0.42, 2.16, u + bw * 0.42, 2.16, 0.2);
        const f = at(u + bw * 0.55, y0 + 2.0, 0.22); b.box('vidrio', 0.16, 0.24, 0.16, f.x, f.y, f.z); // farol
        for (let s = 0; s < 3; s++) { const q = at(u, y0 - 0.14 - s * 0.17, 0.35 + s * 0.3); b.box('piedra', yaw % PI ? 0.4 : 1.5, 0.17, yaw % PI ? 1.5 : 0.4, q.x, q.y, q.z); }
      } else if (k % 2 === (mid % 2 ? 0 : 1) || (bays === 3 && k !== mid)) {
        const ww = bw * 0.6, wh = 1.05, c = at(u, y0 + h * 0.56, 0);
        b.box('vidrio', ww, wh, 0.06, c.x, c.y, c.z, 0, yaw);
        const v = h * 0.56;
        for (const [a0, b0, a1, b1, s] of [[-1, -1, 1, -1, 0.13], [-1, 1, 1, 1, 0.1], [-1, -1, -1, 1, 0.1], [1, -1, 1, 1, 0.1], [0, -1, 0, 1, 0.045], [-1, -0.33, 1, -0.33, 0.045], [-1, 0.33, 1, 0.33, 0.045]] as const)
          bar(u + a0 * ww / 2, v + b0 * wh / 2, u + a1 * ww / 2, v + b1 * wh / 2, s);
        bar(u - bw / 2, v - wh / 2 - 0.1, u + bw / 2, v - wh / 2 - 0.1, 0.12);
        if (rnd() < 0.6) for (const sd of [-1, 1]) { const q = at(u + sd * (ww / 2 + 0.17), y0 + v, 0.09); b.box('tabla', 0.26, wh + 0.06, 0.05, q.x, q.y, q.z, 0, yaw, 0, 0.75); } // contraventanas
      } else {
        const up = rnd() < 0.5;
        bar(u - bw / 2, up ? 0.1 : h * 0.55, u + bw / 2, up ? h * 0.55 : 0.1, 0.13); bar(u - bw / 2, h * 0.55, u + bw / 2, h * 0.55, 0.12);
      }
    }
  };
  let y = g0, W = w, D = d;
  for (let f = 0; f < o.floors; f++) {
    if (f) { W += 0.5; D += 0.5; b.box('tabla', W + 0.16, 0.26, D + 0.16, 0, y + 0.13, 0, 0, 0, 0, DARK); y += 0.26; } // vuelo del piso alto
    b.box('revoque', W, fh, D, 0, y + fh / 2, 0);
    wall(W, y, fh, (u, v, out) => V(u, v, D / 2 + out), 0, f === 0);
    wall(W, y, fh, (u, v, out) => V(u, v, -D / 2 - out), 0, false);
    wall(D, y, fh, (u, v, out) => V(W / 2 + out, v, u), PI / 2, false);
    wall(D, y, fh, (u, v, out) => V(-W / 2 - out, v, u), PI / 2, false);
    y += fh;
  }
  // Tejado a dos aguas con la cumbrera de delante atrás y un poco vencido, teja a teja.
  const hw = W / 2 + 0.75, rise = (W / 2) * 1.28, top = y + rise, drop = hw * 1.28, L = D + 1.3;
  const prof = (t: number) => ({ x: hw * t, y: top - drop * (t + 0.055 * sin(PI * t)) + 0.12 });
  const tiles = (len: number, zc: number, at: (t: number) => { x: number; y: number }, slope: number, side: number, place: (x: number, y: number, z: number, tilt: number) => void) => {
    const rows = Math.round(slope / 0.33), cols = Math.round(len / 0.34);
    for (let r = 0; r <= rows; r++) {
      const t = min(1, (r + 0.35) / rows), p = at(t), p2 = at(min(1.02, t + 0.02)), tilt = atan2(p.y - p2.y, p2.x - p.x);
      for (let c = 0; c <= cols; c++) place(side * p.x + (rnd() - 0.5) * 0.03, p.y + rnd() * 0.02, zc - len / 2 + (c + (r % 2 ? 0.5 : 0)) * (len / cols), tilt + 0.13 + (rnd() - 0.5) * 0.07);
    }
  };
  for (const side of [-1, 1]) {
    for (let k = 0; k < 6; k++) { // tablero bajo las tejas y tabla de borde
      const a = prof(k / 6), c = prof((k + 1) / 6), cx = side * (a.x + c.x) / 2, cy = (a.y + c.y) / 2 - 0.1, ln = hypot(c.x - a.x, c.y - a.y), an = atan2(a.y - c.y, c.x - a.x);
      b.box('tabla', ln + 0.03, 0.07, L - 0.1, cx, cy, 0, 0, 0, -side * an, 0.4);
      for (const zz of [-1, 1]) b.box('tabla', ln + 0.06, 0.26, 0.09, cx, cy - 0.03, zz * (L / 2 - 0.03), 0, 0, -side * an, DARK);
    }
    tiles(L, 0, prof, hypot(hw, drop) * 1.02, side, (tx, ty, tz, tilt) => b.box('teja', 0.44, 0.045, 0.33, tx, ty, tz, (rnd() - 0.5) * 0.05, 0, -side * tilt, 0.7 + rnd() * 0.5));
    // Hastial: revoque, tornapuntas y ventanita.
    const tri = new THREE.BufferGeometry(), z = side * D / 2, hx = W / 2;
    tri.setAttribute('position', new THREE.Float32BufferAttribute(side > 0 ? [-hx, y, z, hx, y, z, 0, top - 0.1, z] : [hx, y, z, -hx, y, z, 0, top - 0.1, z], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([-hx / 2.5, 0, hx / 2.5, 0, 0, rise / 2.5], 2)); tri.setIndex([0, 1, 2]); tri.computeVertexNormals();
    b.add('revoque', tri);
    const zo = z + side * 0.04, bm = (x0: number, y0: number, x1: number, y1: number, s = 0.17) => b.beam(V(x0, y + y0, zo), V(x1, y + y1, zo), s, s, DARK);
    bm(-hx, 0.1, hx, 0.1, 0.24); bm(0, 0.1, 0, rise - 0.2); bm(-hx * 0.52, rise * 0.47, hx * 0.52, rise * 0.47);
    bm(-hx * 0.55, 0.1, 0, rise * 0.47, 0.14); bm(hx * 0.55, 0.1, 0, rise * 0.47, 0.14);
  }
  b.box('tabla', 0.3, 0.16, L + 0.1, 0, top + 0.12, 0, 0, 0, 0, DARK);
  if (o.oriel) { // mirador colgado del hastial, con su tejadillo
    const oy = y + 0.2, oz = D / 2 + 0.45;
    b.box('tabla', 1.7, 2.1, 0.95, 0, oy + 0.75, oz, 0, 0, 0, 0.62);
    b.box('vidrio', 1.05, 0.95, 0.06, 0, oy + 1.15, oz + 0.47);
    for (const x of [-0.56, 0, 0.56]) b.box('tabla', x ? 0.12 : 0.05, 1.1, 0.12, x, oy + 1.15, oz + 0.48, 0, 0, 0, DARK);
    for (const v of [0.62, 1.15, 1.68]) b.box('tabla', 1.25, v === 1.15 ? 0.05 : 0.12, 0.13, 0, oy + v, oz + 0.48, 0, 0, 0, DARK);
    for (const s of [-1, 1]) { b.beam(V(s * 0.6, oy - 0.3, oz + 0.3), V(s * 0.6, oy - 1.1, D / 2), 0.13, 0.13, DARK);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) b.box('teja', 0.4, 0.045, 0.34, s * (0.14 + r * 0.26), oy + 2.45 - r * 0.2, oz - 0.45 + c * 0.33, 0, 0, -s * 0.72, 0.75 + rnd() * 0.45); }
  }
  if (o.porch) {
    const pd = 2.3, pw = w * 0.96, z0 = d / 2, py = g0 + 2.5, z1 = z0 + pd;
    for (let k = 0; k < Math.round(pd / 0.24); k++) b.box('tabla', pw, 0.07, 0.22, 0, g0 - 0.02, z0 + 0.12 + k * 0.24, 0, 0, 0, 0.8 + rnd() * 0.25);
    b.box('piedra', pw, 1.6, 0.25, 0, g0 - 0.86, z1 - 0.15);
    const posts = [-0.5, -0.17, 0.17, 0.5].map((k) => k * (pw - 0.2));
    for (const x of posts) { b.box('tabla', 0.17, 2.5, 0.17, x, g0 + 1.2, z1 - 0.15, 0, 0, 0, 0.7); for (const s of [-1, 1]) if (Math.abs(x + s * 0.5) < pw / 2) b.beam(V(x, g0 + 1.95, z1 - 0.15), V(x + s * 0.5, g0 + 2.42, z1 - 0.15), 0.09, 0.09, 0.7); }
    b.box('tabla', pw + 0.2, 0.18, 0.18, 0, g0 + 2.5, z1 - 0.15, 0, 0, 0, 0.7);
    for (const k of [0, 2]) { // barandilla con aspas; el paso del medio queda libre
      const a = posts[k], c = posts[k + 1], zz = z1 - 0.15;
      b.box('tabla', c - a, 0.1, 0.12, (a + c) / 2, g0 + 0.95, zz, 0, 0, 0, 0.75); b.box('tabla', c - a, 0.08, 0.08, (a + c) / 2, g0 + 0.2, zz, 0, 0, 0, 0.75);
      b.beam(V(a, g0 + 0.2, zz), V(c, g0 + 0.92, zz), 0.07, 0.07, 0.75); b.beam(V(a, g0 + 0.92, zz), V(c, g0 + 0.2, zz), 0.07, 0.07, 0.75);
    }
    const cols = Math.round((pw + 0.5) / 0.34), sl = 0.42;
    b.box('tabla', pw + 0.5, 0.06, pd + 0.6, 0, py + 0.44, z0 + pd / 2 + 0.15, sl * 0.62, 0, 0, 0.45);
    for (let r = 0; r < 9; r++) for (let c = 0; c <= cols; c++) b.box('teja', 0.33, 0.045, 0.42, -(pw + 0.5) / 2 + (c + (r % 2) / 2) * ((pw + 0.5) / cols), py + 0.92 - r * 0.098 + rnd() * 0.02, z0 + 0.1 + r * 0.32, sl * 0.62 + 0.13 + (rnd() - 0.5) * 0.06, 0, (rnd() - 0.5) * 0.05, 0.75 + rnd() * 0.5);
  }
  const cx = W / 2 - 1.2, cz = -D * 0.22, ch = top + 0.9;
  b.box('piedra', 1, ch - y + 1, 1, cx, (ch + y - 1) / 2, cz); b.box('piedra', 1.2, 0.22, 1.2, cx, ch - 0.1, cz, 0, 0, 0, 0.8); b.box('hierro', 0.4, 0.35, 0.4, cx, ch + 0.15, cz);
  return { build: b, smoke: V(cx, ch + 0.3, cz), radius: hypot(W, D) / 2 };
}

/** Puente de tablas sobre la calzada entre s0 y s1. `depth`: de la rasante al fondo. */
export function bridge(route: Route, s0: number, s1: number, half: number, rnd: Rnd, mat: (k: Piece) => THREE.Material) {
  const b = new Build(rnd), hw = half + 0.35;
  const at = (s: number, side: number, y: number) => { const p = route.at(s); return V(p.x + p.dirZ * side, p.y + y, p.z - p.dirX * side); };
  for (let s = s0; s < s1; s += 0.37) {
    const p = at(s, (rnd() - 0.5) * 0.12, 0.2 + rnd() * 0.02), r = route.at(s), g = rnd();
    b.box('tabla', hw * 2 + (rnd() - 0.5) * 0.25, 0.09, 0.32, p.x, p.y, p.z, (rnd() - 0.5) * 0.02, atan2(r.dirX, r.dirZ) + (rnd() - 0.5) * 0.02, 0, g < 0.12 ? 0.6 : 0.8 + g * 0.35);
  }
  const n = Math.round((s1 - s0) / 2.6), step = (s1 - s0) / n;
  for (const sd of [-1, 1]) for (let k = 0; k <= n; k++) {
    const s = s0 + k * step, x = sd * (hw - 0.12);
    b.beam(at(s, x, -0.35), at(s, x + sd * 0.05, 1.32 + rnd() * 0.08), 0.17, 0.17, 0.75);
    if (k % 3 === 1) b.beam(at(s, x * 0.86, -7), at(s, x * 0.86, 0), 0.3, 0.3, 0.45);
    if (k === n) continue;
    b.beam(at(s, x, 1.2 + (rnd() - 0.5) * 0.05), at(s + step, x, 1.2 + (rnd() - 0.5) * 0.05), 0.15, 0.12, 0.95);
    b.beam(at(s, x, 0.32), at(s + step, x, 1.12), 0.09, 0.07, 0.85);
    b.beam(at(s, x, 1.12), at(s + step, x, 0.32), 0.09, 0.07, 0.85);
    b.beam(at(s, x * 0.86, 0), at(s + step, x * 0.86, 0), 0.22, 0.3, 0.5);
    if (sd > 0 && k % 3 === 1) b.beam(at(s, -hw * 0.9, -0.3), at(s, hw * 0.9, -0.3), 0.25, 0.25, 0.45);
  }
  return b.finish(mat);
}

// ---------- El bosque entero ----------
export interface ForestCtx {
  /** Cámara del tramo de sombra cercano, el nítido. */
  fineShadow: THREE.Camera;
  scene: THREE.Scene; route: Route; half: number; rnd: Rnd; kit: Kit;
  groundAt(x: number, z: number): number;
  roadDist(x: number, z: number): number;
  fbm(x: number, z: number): number;
  /** Lago: centro, radio y altura del agua; e(x,z) < 1 es dentro. Con él vienen la aldea y el puente. */
  lake?: { x: number; z: number; r: number; y: number; e(x: number, z: number): number; s0: number; s1: number };
  /** Cuánto bosque cabe en un punto: 1 tupido, 0 nada (pavimento, canchas, agua). */
  wild(x: number, z: number): number;
  /** Suelo sin pasto. */
  paved?(x: number, z: number): boolean;
  /** Parte de coníferas en un punto (0-1). */
  firShare(x: number, z: number): number;
  /** Muestras de la ruta que repiten calle: ahí ya hay plantas. */
  same?: boolean[];
  /** Árboles de la calle, uno a uno. */
  street?: { x: number; z: number }[];
  /** Clima; sin él, bosque templado. */
  flora?: 'costa' | 'desierto' | 'selva' | 'jardin';
  /** Altura del mar: por debajo no crece nada y en la playa solo palmas. */
  sea?: number;
  /** Palmas colocadas una a una (paseo marítimo, oasis). */
  palms?: { x: number; z: number }[];
  /** Cabañas junto a la carretera: distancia, lado, retiro, modelo y giro. */
  homes?: [s: number, side: number, off: number, model: number, turn: number][];
  /** Objetos repetidos que se dibujan como las plantas: completos de cerca y sencillos de lejos. */
  props?: Prop[];
}
/** Pieza de un objeto; con `plain` no toma el tinte de cada ejemplar. */
export type PropPart = [geo: THREE.BufferGeometry, mat: THREE.Material, plain?: boolean];
export interface Prop { near: PropPart[]; far?: PropPart[]; at: { x: number; y: number; z: number; yaw: number; s?: number; tint?: number }[]; lod: number; range: number; cast?: boolean }

interface Kind { near: PropPart[]; far?: PropPart[]; lod: number; range: number; cast: boolean; cap?: number }
const CELL = 50;

export function buildForest({ fineShadow, scene, route, half, rnd, kit, groundAt, roadDist, fbm, lake, wild, paved, firShare, same, street, flora, sea = -Infinity, palms = [], homes, props = [] }: ForestCtx) {
  const surf = (k: Piece) => k === 'vidrio' ? glass : k === 'hierro' ? iron : kit.surface(k as Surface);
  const glass = new THREE.MeshStandardMaterial({ color: 0x3a3226, emissive: 0xffa040, emissiveIntensity: 0.55, roughness: 0.25 }), iron = new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.7 });

  // ---------- Casas ----------
  const plans = [
    { w: 7.4, d: 8.6, floors: 2, porch: true, oriel: true }, { w: 6.6, d: 7.4, floors: 1, porch: true, oriel: false }, { w: 6.2, d: 7.8, floors: 2, porch: false, oriel: false },
  ] as const;
  const models = (lake || homes ? plans : []).map((p) => { const h = house(rnd, p); return { ...h, group: h.build.finish(surf) }; });
  const clear: { x: number; z: number; r: number }[] = [], yards: typeof clear = [], smokes: THREE.Vector3[] = [];
  const mid = lake ? route.at((lake.s0 + lake.s1) / 2) : null, side = lake && mid ? Math.sign((lake.x - mid.x) * mid.dirZ - (lake.z - mid.z) * mid.dirX) || 1 : 1;
  // Aldea a la salida, casas mirando al lago y otro grupo a media vuelta. [s, lado, retiro, modelo, giro]
  const sites: [number, number, number, number, number][] = homes ?? (!lake ? [] : [
    [38, 1, 15, 0, 0], [62, -1, 14, 1, 0.1], [98, 1, 17, 2, -0.25], [128, -1, 16, 0, 0.2], [170, 1, 15, 1, 0.1], [205, -1, 18, 2, 0.15], [262, 1, 17, 0, -0.2],
    [lake.s0 - 46, -side, 14, 1, -0.2], [lake.s1 + 34, -side, 16, 0, 0.5], [lake.s1 + 64, side, 15, 2, -0.3],
    ...[0, 1, 2, 3, 4].map((k) => [route.length * 0.52 + k * 42, k % 2 ? 1 : -1, 15 + (k % 3) * 2, k % 3, (k % 2 - 0.5) * 0.4] as [number, number, number, number, number]),
  ]);
  for (const [s, sd, off, k, turn] of sites) {
    const p = route.at(s), o = sd * (half + off), x = p.x + p.dirZ * o, z = p.z - p.dirX * o, m = models[k];
    if (lake && lake.e(x, z) < 1.2) continue;
    const g = m.group.clone();
    g.position.set(x, groundAt(x, z) - 0.05, z);
    g.rotation.y = atan2(p.dirX, p.dirZ) + (sd > 0 ? -PI / 2 : PI / 2) + turn;
    scene.add(g);
    clear.push({ x, z, r: m.radius + 2 });
    // Claro entre la casa y la carretera, alargado hacia quien llega, para que se vea al pasar.
    for (const back of [0, 14, 28]) { const q = route.at(s - back), f = sd * (half + off * 0.5); yards.push({ x: q.x + q.dirZ * f, z: q.z - q.dirX * f, r: 9 }); }
    smokes.push(m.smoke.clone().applyAxisAngle(V(0, 1, 0), g.rotation.y).add(g.position));
  }
  const within = (l: typeof clear, x: number, z: number, extra: number) => l.some((c) => hypot(c.x - x, c.z - z) < c.r + extra);
  const taken = (x: number, z: number, extra: number) => within(clear, x, z, extra);

  // Humo de chimenea: puntos que suben y se abren en el sombreador.
  const smokeTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    r.addColorStop(0, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
  })();
  kit.own.push(smokeTex);
  const PUFF = 22, sp: number[] = [], sa: number[] = [];
  for (const s of smokes) for (let k = 0; k < PUFF; k++) { sp.push(s.x, s.y, s.z); sa.push(k / PUFF + rnd() * 0.02); }
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); smokeGeo.setAttribute('age', new THREE.Float32BufferAttribute(sa, 1));
  const smokeMat = new THREE.PointsMaterial({ map: smokeTex, color: 0xcfc6bb, transparent: true, depthWrite: false, size: 1 });
  smokeMat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = kit.time;
    sh.vertexShader = `uniform float uT; attribute float age; varying float vA;\n${sh.vertexShader
      .replace('#include <begin_vertex>', 'float a = fract(age + uT * 0.07); vA = (1.0 - a) * min(1.0, a * 8.0); vec3 transformed = position + vec3(a * a * 5.0 + sin(a * 9.0 + position.x) * 0.4, a * 8.0, a * 2.0);')
      .replace('gl_PointSize = size;', 'gl_PointSize = 0.7 + a * 3.2;')}`;
    sh.fragmentShader = `varying float vA;\n${sh.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a *= vA * 0.55;\n#include <opaque_fragment>')}`;
  };
  const smoke = new THREE.Points(smokeGeo, smokeMat); smoke.frustumCulled = false; if (smokes.length) scene.add(smoke);

  // ---------- Lago ----------
  const water = lake && lakeWater(lake);
  if (lake && water) scene.add(water, bridge(route, lake.s0, lake.s1, half, rnd, surf));
  function lakeWater(lake: NonNullable<ForestCtx['lake']>) {
    const waveTex = waveTexture(rnd);
    kit.own.push(waveTex);
    const water = new Water(new THREE.CircleGeometry(lake.r * 1.35, 48), {
      textureWidth: 768, textureHeight: 768, waterNormals: waveTex, sunDirection: SUN, sunColor: SUN_COLOR.clone().multiplyScalar(0.9), waterColor: 0x0d2b2a, distortionScale: 1.6, fog: true,
    });
    water.rotation.x = -PI / 2; water.position.set(lake.x, lake.y, lake.z);
    (water.material as THREE.ShaderMaterial).uniforms.size.value = 14;
    return water;
  }

  // ---------- Plantas y piedras: se dibuja solo lo cercano a la cámara ----------
  const blade = () => new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const crown = '0.05 * max(0.0, position.y - 2.0) * 0.35';
  const kinds: Kind[] = [];
  const pair = (a: { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry }, wood: THREE.Material, lf: THREE.Material): PropPart[] => [[a.wood, wood], [a.leaf, lf]];
  const reach = flora === 'costa' ? 560 : 420;
  // Cerca y lejos salen de la misma tirada, para que tengan la misma silueta y no se note el cambio.
  let dice = 1; const twin: Rnd = () => (dice = (dice * 16807) % 2147483647) / 2147483647;
  const tree = (make: (far: boolean) => { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry }, wood: THREE.Material, lf: THREE.Material) => {
    const roll0 = 1 + floor(rnd() * 1e9), at = (far: boolean) => { dice = roll0; return pair(make(far), wood, lf); };
    return kinds.push({ near: at(false), far: at(true), lod: 95, range: reach, cast: true }) - 1;
  };
  const small = (g: THREE.BufferGeometry, m: THREE.Material, range: number, cast = true) => kinds.push({ near: [[g, m]], lod: range * 1.5, range: range * 1.5, cast }) - 1;
  const palmTrees = () => { const bark = kit.surface('corteza-palma'), lf = kit.foliage('palma', '0.02 * max(0.0, position.y - 3.0)'); return [8, 10.5, 6.5].map((H) => tree((f) => palm(twin, H, f), bark, lf)); };
  const col = new THREE.Color();
  let seed = 4242;
  const roll = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), pickOf = <T,>(xs: readonly T[]) => xs[floor(roll() * xs.length)];
  /** Densidad del bosque: claros amplios de vez en cuando para que entre el sol. */
  const dense = (x: number, z: number) => fbm(x / 95 + 40, z / 95) > 0.35;

  /** Lo que crece en un clima: árboles por celda (cerca y lejos de la carretera), cómo se elige cada uno, y lo que va a los lados: cuántos por km, entre qué distancias y qué. */
  interface Flora {
    trees: [near: number, far: number]; tree(x: number, z: number, y: number, d: number): void;
    along: [perKm: number, lo: number, hi: number, f: (x: number, z: number, y: number) => void][];
    grass: { tones: number[][]; keep: number; tall: number }; palms: number[]; garden: number[]; street: () => number; shore?: { reed: number; pad: number; rock: number };
  }
  function temperate(): Flora {
    const bark = kit.surface('corteza'), pine = kit.surface('corteza-pino'), leaf = kit.foliage('hojas', crown), needle = kit.foliage('agujas', '0.012 * position.y'),
      low = kit.foliage('hojas', '0.05 * position.y'), frond = kit.foliage('helecho', '0.07 * position.y'), stone = kit.surface('tierra');
    const oaks = [tree((f) => broadleaf(twin, 13, 5.2, f), bark, leaf), tree((f) => broadleaf(twin, 16, 5.8, f), bark, leaf), tree((f) => broadleaf(twin, 9, 3.4, f), bark, leaf)];
    const firs = [tree((f) => conifer(twin, 19, 3.9, f), pine, needle), tree((f) => conifer(twin, 13, 3.1, f), pine, needle)];
    const kBush = small(bush(rnd, 46), low, 110), kFern = small(fern(rnd), frond, 60), kFlower = small(flowers(rnd), kit.wind(blade(), '0.12 * position.y'), 50, false), kRock = small(rock(rnd), stone, 150), kRock2 = small(rock(rnd), stone, 150);
    const pad = new THREE.MeshStandardMaterial({ color: 0x5c7f35, roughness: 0.6 }); kit.own.push(pad);
    const log = new Buf(); limb(log, V(-2.2, 0.22, 0), V(2.2, 0.26, 0), 0.3, 0.24, 9); const kLog = small(log.geo(), bark, 110);
    const shore = lake && { reed: small(blades(rnd, 16, 1.7, 0.45, 0.014), kit.wind(blade(), '0.09 * position.y * position.y'), 110, false), pad: small(new THREE.CircleGeometry(0.34, 14, 0.25, PI * 2 - 0.5).rotateX(-PI / 2), pad, 90, false), rock: kRock };
    const jaca = street ? tree((f) => broadleaf(twin, 9, 3.6, f), bark, kit.foliage('jacaranda', crown)) : -1;
    const coast = flora === 'costa', garden = flora === 'jardin', palmKinds = coast ? palmTrees() : [];
    const LEAVES = lake ? [0xffffff, 0xe6ffd0, 0xd2f0b4, 0xfff0b0, 0xffd890] : [0xffffff, 0xe6ffd0, 0xd2f0b4, 0xdcf5c8, 0xf6f8cc];
    return {
      trees: coast ? [54, 34] : [82, 40],
      tree(x, z, y, d) {
        if (y < sea + 3) { if (d > 26 && roll() < 0.1) put(pickOf(palmKinds), x, z, y - 0.1, 0.75 + roll() * 0.45, 0xffffff); return; } // en la arena, solo palmas
        if (coast && y < sea + 11 && roll() < 0.4) return put(pickOf(palmKinds), x, z, y - 0.1, 0.8 + roll() * 0.4, 0xffffff);
        if (!dense(x, z) && (coast || d < 60) && roll() < 0.8) return;
        const w = wild(x, z), thin = d < half + 5;
        if (roll() < firShare(x, z)) put(pickOf(firs), x, z, y - 0.15, (thin ? 0.6 : 0.75) + roll() * 0.45, 0xffffff);
        else if (jaca >= 0 && w < 0.5 && roll() < 0.09) put(jaca, x, z, y - 0.15, 0.8 + roll() * 0.4, 0xffffff);
        else put(thin || (garden && w < 0.5) ? oaks[2] : pickOf(oaks), x, z, y - 0.15, 0.78 + roll() * 0.45, pickOf(LEAVES));
      },
      along: [
        [coast ? 300 : garden ? 200 : 1500, half + 1.5, 34, (x, z, y) => put(kFern, x, z, y, 0.7 + roll() * 0.8, pickOf([0xffffff, 0xd8ecc0, 0xf0e0a8]))],
        [520, half + 2, 45, (x, z, y) => put(kBush, x, z, y - 0.05, 0.7 + roll() * 1.2, pickOf(LEAVES))],
        [coast ? 1500 : 900, half + 0.9, 16, (x, z, y) => { if (fbm(x / 22, z / 22) > 0.45) put(kFlower, x, z, y, 0.9 + roll() * 0.6, pickOf([0xffffff, 0xffffff, 0xffe27a, 0xd9b8ff, 0xffb3c8])); }],
        [garden ? 0 : 75, half + 1.6, 60, (x, z, y) => put(roll() < 0.5 ? kRock : kRock2, x, z, y, 0.25 + roll() ** 2 * 1.5, 0xffffff)],
        [coast || garden ? 0 : 22, half + 4, 40, (x, z, y) => put(kLog, x, z, y, 0.8 + roll() * 0.6, 0xffffff)],
      ],
      grass: garden ? { tones: [[0.22, 0.42, 0.12], [0.26, 0.44, 0.13], [0.2, 0.38, 0.11]], keep: 1.6, tall: 0.5 } : { tones: coast ? [[0.27, 0.44, 0.13], [0.33, 0.46, 0.15], [0.24, 0.39, 0.12], [0.46, 0.45, 0.2]] : [[0.24, 0.36, 0.13], [0.29, 0.39, 0.14], [0.2, 0.31, 0.12], [0.4, 0.38, 0.2]], keep: 1, tall: 1 },
      palms: palmKinds, garden: [kFern, kBush, kFlower, kFlower], street: () => (roll() < 0.3 ? jaca : oaks[2]), shore,
    };
  }
  function desert(): Flora {
    const skin = new THREE.MeshStandardMaterial({ map: kit.tex('cactus'), vertexColors: true, roughness: 0.8 }); kit.own.push(skin);
    const cacti = [[5.4, 3], [6.6, 2], [4.2, 0], [5, 4]].map(([H, arms]) => kinds.push({ near: [[saguaro(rnd, H, arms, false), skin]], far: [[saguaro(rnd, H, arms, true), skin]], lod: 100, range: 480, cast: true }) - 1);
    const low = kit.foliage('hojas', '0.03 * position.y'), dry = kit.wind(blade(), '0.12 * position.y * position.y'), red = kit.surface('risco');
    const kBarrel = small(barrel(), skin, 110), kNopal = small(nopal(rnd), skin, 160), kAgave = small(agave(rnd), blade(), 130), kBush = small(bush(rnd, 34), low, 170), kTuft = small(blades(rnd, 26, 0.75, 0.22, 0.009), dry, 100), kTwig = small(blades(rnd, 34, 1.15, 0.12, 0.011), dry, 130);
    const rocks = [small(rock(rnd, false), red, 260), small(rock(rnd, false), red, 260)], palmKinds = palms.length ? palmTrees() : [];
    return {
      trees: [9, 6],
      tree(x, z, y) { put(pickOf(cacti), x, z, y - 0.1, 0.7 + roll() * 0.5, pickOf([0xffffff, 0xf0f4d8, 0xd8e8c8])); },
      along: [
        [260, half + 2, 90, (x, z, y) => put(kBush, x, z, y - 0.15, 0.5 + roll() * 0.8, pickOf([0xb8b088, 0xa8a880, 0xc8b480]))],
        [900, half + 1.2, 60, (x, z, y) => put(kTuft, x, z, y - 0.02, 0.6 + roll() * 0.8, pickOf([0xffe0a0, 0xf0d090, 0xe0c890]))],
        [220, half + 2, 70, (x, z, y) => put(kTwig, x, z, y - 0.02, 0.6 + roll() * 0.8, pickOf([0xc09870, 0xa88868]))],
        [70, half + 1.6, 40, (x, z, y) => put(kBarrel, x, z, y, 0.7 + roll() * 0.9, 0xffffff)],
        [60, half + 2.5, 60, (x, z, y) => put(kNopal, x, z, y, 0.8 + roll() * 0.8, pickOf([0xffffff, 0xe0f0d8]))],
        [90, half + 1.8, 50, (x, z, y) => put(kAgave, x, z, y, 0.8 + roll() * 0.9, 0xffffff)],
        [240, half + 1.2, 110, (x, z, y) => put(pickOf(rocks), x, z, y - 0.05, 0.12 + roll() ** 3 * 1.6, pickOf([0xffffff, 0xf0d8c8]))],
        [9, half + 14, 120, (x, z, y) => put(pickOf(rocks), x, z, y - 0.6, 2.2 + roll() * 3.4, 0xffffff)],
      ],
      grass: { tones: [[0.5, 0.42, 0.22], [0.56, 0.46, 0.25], [0.44, 0.38, 0.2]], keep: 0.13, tall: 0.9 },
      palms: palmKinds, garden: [kBush], street: () => cacti[0],
    };
  }
  function jungle(): Flora {
    const bark = kit.surface('corteza'), leaf = kit.foliage('hojas', crown), low = kit.foliage('hojas', '0.05 * position.y'), big = kit.foliage('platano', '0.04 * position.y'), frond = kit.foliage('helecho', '0.07 * position.y'), stone = kit.surface('tierra'), skin = kit.surface('corteza-palma');
    const giant = (H: number, R: number) => tree((f) => { const g = broadleaf(twin, H, R, f); if (f) return g; const w = new Buf(); vines(w, rnd, H, R); const v = w.geo(), wood = mergeGeometries([g.wood, v])!; g.wood.dispose(); v.dispose(); return { wood, leaf: g.leaf }; }, bark, leaf);
    const giants = [giant(25, 8.2), giant(20, 7.2)], mids = [tree((f) => broadleaf(twin, 13, 5, f), bark, leaf), tree((f) => broadleaf(twin, 9, 3.6, f), bark, leaf)], palmKinds = palmTrees();
    const bananas = [tree((f) => banana(twin, 2.3, 2.6, f), skin, big), tree((f) => banana(twin, 1.4, 2.1, f), skin, big)];
    const kBroad = small(banana(rnd, 0, 1.15, false).leaf, big, 90), kFern = small(fern(rnd), frond, 60), kBush = small(bush(rnd, 46), low, 110), kFlower = small(flowers(rnd), kit.wind(blade(), '0.12 * position.y'), 50, false), kRock = small(rock(rnd), stone, 150);
    const log = new Buf(); limb(log, V(-2.6, 0.25, 0), V(2.6, 0.3, 0), 0.36, 0.28, 9); const kLog = small(log.geo(), bark, 110), GREENS = [0xffffff, 0xd8f5c0, 0xbfe6b0, 0xc8ecc8];
    return {
      trees: [76, 44],
      tree(x, z, y, d) {
        const k = roll(), thin = d < half + 6;
        if (thin && k < 0.7) put(pickOf(k < 0.3 ? palmKinds : bananas), x, z, y - 0.08, 0.7 + roll() * 0.5, pickOf(GREENS)); // junto al camino, hojas grandes y no troncos
        else if (k < 0.22 && !thin) put(pickOf(giants), x, z, y - 0.3, 0.8 + roll() * 0.4, pickOf(GREENS));
        else if (k < 0.45 || thin) put(mids[+(thin || roll() < 0.4)], x, z, y - 0.15, 0.8 + roll() * 0.45, pickOf(GREENS));
        else if (k < 0.7) put(pickOf(palmKinds), x, z, y - 0.1, 0.75 + roll() * 0.5, pickOf(GREENS));
        else put(pickOf(bananas), x, z, y - 0.05, 0.8 + roll() * 0.6, pickOf([0xffffff, 0xe8ffd0]));
      },
      along: [
        [1700, half + 1.2, 34, (x, z, y) => put(kFern, x, z, y, 0.8 + roll(), pickOf([0xffffff, 0xd0f0b8]))],
        [1700, half + 1.6, 26, (x, z, y) => put(kBroad, x, z, y - 0.02, 0.7 + roll() * 0.8, pickOf([0xffffff, 0xd8f0c0, 0xb8dcb0]))],
        [620, half + 2, 40, (x, z, y) => put(kBush, x, z, y - 0.05, 0.8 + roll() * 1.3, pickOf(GREENS))],
        [900, half + 0.9, 14, (x, z, y) => { if (fbm(x / 22, z / 22) > 0.45) put(kFlower, x, z, y, 1.1 + roll() * 0.8, pickOf([0xff7a3d, 0xff4d7a, 0xffd23d, 0xc77dff])); }],
        [80, half + 1.6, 50, (x, z, y) => put(kRock, x, z, y, 0.25 + roll() ** 2 * 1.7, 0xe0ffd0)],
        [26, half + 4, 36, (x, z, y) => put(kLog, x, z, y, 0.8 + roll() * 0.6, 0xe0f0d0)],
      ],
      grass: { tones: [[0.2, 0.38, 0.11], [0.25, 0.42, 0.12], [0.16, 0.31, 0.1]], keep: 1.15, tall: 1.25 },
      palms: palmKinds, garden: [kFern, kBroad, kBush], street: () => mids[1],
    };
  }

  // Plantas por celdas de 50 m, que se siembran al acercarse y siempre salen igual: x, y, z, escala, giro, r, g, b.
  const cells = new Map<string, number[][]>(), sown = new Set<string>(), roadIn = new Map<string, number[]>();
  const keyOf = (x: number, z: number) => `${floor(x / CELL)},${floor(z / CELL)}`;
  const put = (k: number, x: number, z: number, y: number, s: number, tint: number, yaw = roll() * PI * 2) => {
    col.setHex(tint); const v = 0.91 + roll() * 0.18, key = keyOf(x, z);
    let c = cells.get(key); if (!c) cells.set(key, c = kinds.map(() => []));
    c[k].push(x, y, z, s, yaw, col.r * v, col.g * v, col.b * v);
  };
  const F = flora === 'desierto' ? desert() : flora === 'selva' ? jungle() : temperate();
  const dry = (x: number, z: number, e: number) => !lake || lake.e(x, z) > e;
  for (let i = 0; i < route.roadEnd; i++) if (!same?.[i]) {
    const key = keyOf(route.samples[i].x, route.samples[i].z), l = roadIn.get(key);
    if (l) l.push(i); else roadIn.set(key, [i]);
  }
  function sowCell(cx: number, cz: number) {
    const key = `${cx},${cz}`;
    if (sown.has(key)) return false;
    sown.add(key);
    seed = 1 + Math.abs(cx * 7919 + cz * 104729) % 2147480000; for (let k = 0; k < 4; k++) roll();
    // Árboles: malla de 6,6 m con desorden, hasta donde deja ver la neblina.
    const far = roadDist((cx + 0.5) * CELL, (cz + 0.5) * CELL), n = far < 145 ? F.trees[0] : far < reach ? F.trees[1] : 0;
    for (let t = 0; t < n; t++) {
      const x = (cx + roll()) * CELL, z = (cz + roll()) * CELL, d = roadDist(x, z);
      if (d < half + 2.6 || !dry(x, z, 1.03) || taken(x, z, 2.5) || within(yards, x, z, 0)) continue;
      const w = wild(x, z);
      if (w < 1 && roll() > w) continue;
      const y = groundAt(x, z);
      if (y > sea + 0.7) F.tree(x, z, y, d);
    }
    // Lo que va a los lados de la carretera que pasa por la celda.
    for (const [perKm, lo, hi, f] of F.along) for (const i of roadIn.get(key) ?? []) for (let m = perKm * route.step / 1000; roll() < m; m--) {
      const p = route.at((i + roll()) * route.step), o = (roll() < 0.5 ? -1 : 1) * (lo + (hi - lo) * roll() ** 1.5), x = p.x + p.dirZ * o, z = p.z - p.dirX * o;
      if (roadDist(x, z) < lo - 0.3 || !dry(x, z, 1.04) || taken(x, z, -1) || roll() >= wild(x, z) * 1.3) continue;
      const y = groundAt(x, z); if (y > sea + 2.6) f(x, z, y);
    }
    return true;
  }
  for (const t of street ?? []) put(F.street(), t.x, t.z, groundAt(t.x, t.z), 0.62 + roll() * 0.25, 0xffffff);
  for (const t of palms) put(pickOf(F.palms), t.x, t.z, groundAt(t.x, t.z) - 0.1, 0.8 + roll() * 0.35, 0xffffff);
  for (const p of props) {
    const k = kinds.push({ near: p.near, far: p.far, lod: p.lod, range: p.range, cast: p.cast ?? true, cap: p.at.length }) - 1;
    for (const c of cells.values()) c[k] ??= [];
    for (const o of p.at) put(k, o.x, o.z, o.y, o.s ?? 1, o.tint ?? 0xffffff, o.yaw);
  }
  for (const c of clear) for (let k = 0; k < 26; k++) { // jardín pegado a cada casa
    const t = roll() * PI * 2, r = c.r * (0.78 + roll() * 0.35), x = c.x + cos(t) * r, z = c.z + sin(t) * r;
    if (roadDist(x, z) > half + 1.5) put(pickOf(F.garden), x, z, groundAt(x, z), 0.7 + roll() * 0.6, 0xffffff);
  }
  if (lake && F.shore) for (let k = 0; k < 1500; k++) { // orilla: juncos, piedras y nenúfares
    const t = roll() * PI * 2, r = lake.r * (0.72 + roll() * 0.5), x = lake.x + cos(t) * r, z = lake.z + sin(t) * r, e = lake.e(x, z), g = groundAt(x, z), d = roadDist(x, z);
    if (d < half + 0.8) continue;
    if (g > lake.y - 0.7 && g < lake.y + 0.25) put(roll() < 0.93 ? F.shore.reed : F.shore.rock, x, z, max(g, lake.y - 0.5), 0.7 + roll() * 0.5, 0xe8f0c8);
    else if (e < 0.98 && d < 40 && fbm(x / 9, z / 9) > 0.5) put(F.shore.pad, x, z, lake.y + 0.03, 0.6 + roll() * 0.8, 0xffffff);
  }

  // Mallas instanciadas que se rellenan al avanzar con lo que hay cerca.
  const pool = (list: PropPart[] | undefined, cap: number, cast: boolean) => (list ?? []).map(([g, m, plain]) => {
    const im = new THREE.InstancedMesh(g, m, cap);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (!plain) { im.setColorAt(0, col.setHex(0xffffff)); im.instanceColor!.setUsage(THREE.DynamicDrawUsage); }
    im.castShadow = cast; im.receiveShadow = true; im.frustumCulled = false; im.count = 0; scene.add(im);
    return im;
  });
  const pools = kinds.map((k) => {
    for (const [g, m] of k.near) kit.fade(g, m, 0, k.far ? k.lod : k.range);
    for (const [g, m] of k.far ?? []) kit.fade(g, m, k.lod, k.range);
    const near = pool(k.near, k.cap ?? 2600, k.cast), far = pool(k.far, k.cap ?? 4000, k.cast), only = { casters: 0 };
    // De la sombra nítida de cerca se encargan los modelos detallados y de la de lejos, los sencillos; lo pequeño, solo cerca.
    const shade = (im: THREE.InstancedMesh, count: (fine: boolean) => number) => {
      let all = 0;
      im.onBeforeShadow = (_r, _o, _c, cam) => { all = im.count; im.count = count(cam === fineShadow); };
      im.onAfterShadow = () => { im.count = all; };
    };
    if (k.far || k.range < 200) near.forEach((im) => shade(im, (fine) => (fine ? im.count : 0)));
    far.forEach((im) => shade(im, (fine) => (fine ? 0 : only.casters)));
    return { near, far, only };
  });
  const SOW = Math.ceil(Math.max(...kinds.map((k) => k.range)) / CELL) + 1, LATE = 10, SHADOW = 220; // LATE: metros que se avanzan, como mucho, entre un repaso y el siguiente

  const lastAt = V(1e9), dir = V(), lastDir = V();
  let queue: number[] = [];
  function scatter(cam: THREE.PerspectiveCamera) {
    cam.getWorldDirection(dir);
    const jump = lastAt.distanceToSquared(cam.position), gx = floor(cam.position.x / CELL), gz = floor(cam.position.z / CELL);
    // Una celda nueva por fotograma, antes de que haga falta; todas de golpe solo al empezar.
    grow: for (let a = -SOW; a <= SOW; a++) for (let b = -SOW; b <= SOW; b++) if (sowCell(gx + a, gz + b) && jump < 1e4) break grow;
    if (!queue.length && (jump > 36 || lastDir.dot(dir) < 0.985)) { lastAt.copy(cam.position); lastDir.copy(dir); queue = kinds.map((_, k) => k); }
    const px = cam.position.x, pz = cam.position.z;
    // Una especie por fotograma, para no dar tirones; todas de golpe solo al empezar.
    queue.splice(0, jump > 1e4 ? kinds.length : 1).forEach((k) => {
      const kd = kinds[k];
      const { near, far, only } = pools[k], R = Math.ceil((kd.range + LATE) / CELL), cx = floor(px / CELL), cz = floor(pz / CELL);
      let nn = 0, nf = 0;
      const rest: number[][] = [], restAt: number[] = [];
      const write = (ims: THREE.InstancedMesh[], at: number, it: number[], i: number) => {
        const s = it[i + 3], c = cos(it[i + 4]) * s, sn = sin(it[i + 4]) * s;
        for (const im of ims) { im.instanceMatrix.array.set([c, 0, -sn, 0, 0, s, 0, 0, sn, 0, c, 0, it[i], it[i + 1], it[i + 2], 1], at * 16); im.instanceColor?.array.set([it[i + 5], it[i + 6], it[i + 7]], at * 3); }
      };
      for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
        const it = cells.get(`${cx + a},${cz + b}`)?.[k];
        if (!it) continue;
        for (let i = 0; i < it.length; i += 8) {
          const dx = it[i] - px, dz = it[i + 2] - pz, d = hypot(dx, dz);
          if (d > kd.range + LATE || (d > 45 && dx * dir.x + dz * dir.z < d * 0.35)) continue; // a la espalda, solo lo que da sombra
          if ((!far.length || d < kd.lod + LATE) && nn < near[0].instanceMatrix.count) write(near, nn++, it, i);
          if (!far.length) continue;
          if (d > SHADOW + LATE) { rest.push(it); restAt.push(i); } else if (nf < far[0].instanceMatrix.count) write(far, nf++, it, i);
        }
      }
      only.casters = nf; // primero los que llegan a dar sombra
      for (let j = 0; j < rest.length && nf < far[0].instanceMatrix.count; j++) write(far, nf++, rest[j], restAt[j]);
      for (const [ims, n] of [[near, nn], [far, nf]] as const) for (const im of ims) {
        im.count = n; im.visible = n > 0;
        for (const at of [im.instanceMatrix, im.instanceColor]) if (at) { at.clearUpdateRanges(); at.addUpdateRange(0, n * at.itemSize); at.needsUpdate = true; }
      }
    });
  }

  // ---------- Pasto: tramos de 12 m que se resiembran por delante según avanzas ----------
  // Dos siembras: matas ligeras hasta 156 m y, encima, otras tupidas hasta 84 m.
  const CH = 12, BEHIND = 1, total = floor(route.length / CH), { tones: GR, keep, tall } = F.grass;
  function lawn(AHEAD: number, CAP: number, leaves: number, wide: number) {
    const geo = [blades(rnd, leaves, 0.42 * tall, 0.24, wide), blades(rnd, leaves, 0.6 * tall, 0.26, wide)], mat = kit.wind(blade(), '0.35 * position.y * position.y');
    geo.forEach((g) => kit.fade(g, mat, 0, CH * AHEAD));
    const patches = Array.from({ length: AHEAD + BEHIND + 1 }, () => {
      const im = new THREE.InstancedMesh(geo[0], mat, CAP); im.setColorAt(0, col); im.receiveShadow = true; im.count = 0; im.frustumCulled = true; scene.add(im);
      return { im, at: -1 };
    });
    let started = false;
    function sow(pt: typeof patches[number], c: number) {
      pt.at = c;
      let h = ((c + 1) * 9301 + AHEAD) % 233280; const r = () => ((h = (h * 9301 + 49297) % 233280) / 233280); // el mismo tramo sale siempre igual
      const M = pt.im.instanceMatrix.array, C = pt.im.instanceColor!.array;
      let n = 0;
      for (let k = 0; k < CAP; k++) {
        const p = route.at((c + r()) * CH), o = (r() < 0.5 ? -1 : 1) * (half + 0.15 + 21 * r() ** 1.9), x = p.x + p.dirZ * o, z = p.z - p.dirX * o;
        if (!dry(x, z, 1.03) || paved?.(x, z) || (same && roadDist(x, z) < half + 0.1)) continue;
        const lush = fbm(x / 14, z / 14), edge = Math.abs(o) - half;
        if (r() > (0.35 + lush * 1.1) * keep || taken(x, z, -2.6)) continue;
        const y = groundAt(x, z); if (y < sea + 2.9) continue;
        const s = (0.55 + r() * 0.6 + lush * 0.5) * (edge < 0.5 ? 0.55 : 1), a = r() * PI * 2, cs = cos(a) * s, sn = sin(a) * s, g = GR[floor(r() * GR.length)], v = 0.8 + r() * 0.4;
        M.set([cs, 0, -sn, 0, 0, s, 0, 0, sn, 0, cs, 0, x, y - 0.03 + (edge < 0.6 ? 0.1 : 0), z, 1], n * 16);
        C.set([g[0] * v, g[1] * v, g[2] * v], n * 3);
        n++;
      }
      pt.im.geometry = geo[c % 2]; pt.im.count = n; pt.im.visible = n > 0;
      pt.im.instanceMatrix.needsUpdate = true; pt.im.instanceColor!.needsUpdate = true;
      pt.im.boundingSphere = null; pt.im.computeBoundingSphere();
    }
    return {
      geo,
      update(c0: number) {
        let budget = started ? 1 : 99; // un tramo por fotograma como mucho, para no dar tirones
        started = true;
        for (let k = -BEHIND; k <= AHEAD && budget > 0; k++) {
          const c = ((c0 + k) % total + total) % total;
          if (patches.some((p) => p.at === c)) continue;
          const old = patches.find((p) => { const d = ((p.at - c0) % total + total) % total; return p.at < 0 || (d > AHEAD && d < total - BEHIND); });
          if (old) { sow(old, c); budget--; }
        }
      },
    };
  }
  const lawns = [lawn(13, 1500, 4, 0.017), lawn(7, 1800, 7, 0.011)];

  return {
    /** Coloca todo alrededor de la cámara; `s` es tu punto del circuito. */
    update(cam: THREE.PerspectiveCamera, s: number, now: number) {
      kit.time.value = now / 1000;
      if (lake && water) {
        (water.material as THREE.ShaderMaterial).uniforms.time.value = now / 2600;
        water.visible = hypot(cam.position.x - lake.x, cam.position.z - lake.z) < lake.r + 230;
      }
      scatter(cam);
      for (const l of lawns) l.update(floor(s / CH));
    },
    dispose() { lawns.forEach((l) => l.geo.forEach((g) => g.dispose())); [glass, iron].forEach((m) => m.dispose()); models.forEach((m) => m.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose())); },
  };
}
export type Forest = ReturnType<typeof buildForest>;
