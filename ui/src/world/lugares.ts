// Sitios de los mapas realistas: casas con jardín del barrio, faro, templo, mesetas, torre de agua, ciervos y setas.
// Diseño propio en código; texturas CC0.
import * as THREE from 'three';
import { Buf, Build, V, limb, type Piece, type Prop, type PropPart, type Rnd } from './bosque';
import type { Kit, Surface } from './realista';

const { PI, sin, cos, max, floor, sqrt } = Math;

/** Materiales de las piezas: los de textura salen del kit; vidrio, hierro y pintura llevan solo color. */
export function pieceMats(kit: Kit, sky: THREE.Texture, skyYaw: number) {
  const own = <T extends THREE.Material>(m: T) => { kit.own.push(m); return m; };
  const flat: Partial<Record<Piece, THREE.Material>> = {
    vidrio: own(new THREE.MeshStandardMaterial({ color: 0x27323a, vertexColors: true, roughness: 0.08, envMap: sky, envMapIntensity: 1.3 })),
    hierro: own(new THREE.MeshStandardMaterial({ color: 0x23262a, vertexColors: true, roughness: 0.6 })),
    pintura: own(new THREE.MeshStandardMaterial({ color: 0xcfcdc6, vertexColors: true, roughness: 0.65 })),
  };
  (flat.vidrio as THREE.MeshStandardMaterial).envMapRotation.y = skyYaw;
  kit.surface('teja-curva').color.set(0xffc2a6); // la foto es amarillenta: a barro
  return (k: Piece) => flat[k] ?? (flat[k] = k === 'seto' ? kit.foliage('hojas', '0.0') : kit.surface(k as Surface));
}

// ---------- Casas del barrio ----------
interface Villa { w: number; d: number; floors: 1 | 2; wall: 'revoque' | 'ladrillo'; hip: boolean; garage: -1 | 0 | 1; porch: boolean; front: 'cerca' | 'seto' }
const YARD = 6.2; // de la fachada al borde de la banqueta
const VILLAS: Villa[] = [
  { w: 9.4, d: 8.4, floors: 1, wall: 'revoque', hip: false, garage: 1, porch: true, front: 'cerca' },
  { w: 8.8, d: 8, floors: 2, wall: 'revoque', hip: true, garage: -1, porch: false, front: 'seto' },
  { w: 9.8, d: 8.6, floors: 1, wall: 'ladrillo', hip: true, garage: -1, porch: true, front: 'cerca' },
  { w: 8.2, d: 8.2, floors: 2, wall: 'revoque', hip: false, garage: 1, porch: true, front: 'seto' },
  { w: 9, d: 7.8, floors: 2, wall: 'ladrillo', hip: false, garage: 0, porch: false, front: 'cerca' },
];

/** Casa con su terreno: jardín, entrada de coches, cerca o seto. Origen al centro de la casa; +Z, la calle. */
function villa(rnd: Rnd, o: Villa, far: boolean) {
  const b = new Build(rnd), { w, d, floors, wall } = o, g0 = 0.32, fh = 2.8, top = g0 + fh * floors, zf = d / 2, zs = zf + YARD, gx = o.garage * (w / 2 + 1.75), dx = o.garage ? -o.garage * w * 0.12 : w * 0.18;
  b.box('concreto', w + 0.12, 1, d + 0.12, 0, g0 - 0.42, 0, 0, 0, 0, 0.8);
  b.box(wall, w, fh * floors, d, 0, g0 + fh * floors / 2, 0, 0, 0, 0, wall === 'revoque' ? 1.35 : 1);
  /** Ventana en la fachada que mira a `yaw`, a `u` m del centro. */
  const win = (yaw: number, u: number, y: number, ww: number, hh: number, blinds = 0) => {
    const c = cos(yaw), s = sin(yaw), dist = Math.abs(s) > 0.5 ? w / 2 : d / 2;
    const at = (k: Piece, a: number, v: number, out: number, bw: number, bh: number, bd: number, tint = 1) => b.box(k, bw, bh, bd, c * (u + a) + s * (dist + out), y + v, -s * (u + a) + c * (dist + out), 0, yaw, 0, tint);
    at('vidrio', 0, 0, 0.005, ww, hh, 0.04);
    if (far) return;
    if (rnd() < 0.6) for (const sd of [-1, 1]) at('pintura', sd * ww * 0.36, 0, 0.012, ww * 0.24, hh, 0.045, 0.62); // cortinas
    for (const sd of [-1, 1]) { at('pintura', sd * ww / 2, 0, 0.05, 0.09, hh + 0.09, 0.12, 1.25); at('pintura', 0, sd * hh / 2, 0.05, ww + 0.09, 0.09, 0.12, 1.25); if (blinds) at('tabla', sd * (ww / 2 + 0.3), 0, 0.05, 0.46, hh + 0.05, 0.05, blinds); }
    for (let k = 1; k < Math.round(ww / 0.75); k++) at('pintura', -ww / 2 + (k * ww) / Math.round(ww / 0.75), 0, 0.045, 0.05, hh, 0.07, 1.25);
    at('pintura', 0, hh * 0.18, 0.045, ww, 0.04, 0.06, 1.25);
    at('concreto', 0, -hh / 2 - 0.09, 0.11, ww + 0.34, 0.09, 0.26, 1.2);
  };
  const shut = rnd() < 0.5 ? 0.9 : 0;
  // Fachada: puerta, ventanal y, arriba, ventanas; a los lados y atrás, las justas.
  b.box('tabla', 1, 2.1, 0.08, dx, g0 + 1.05, zf + 0.03, 0, 0, 0, 0.8);
  win(0, dx > 0 ? -w * 0.24 : w * 0.24, g0 + 1.45, 2.3, 1.5, 0);
  if (w / 2 - Math.abs(dx) > 2.6) win(0, dx + Math.sign(dx || 1) * 2, g0 + 1.55, 1, 1.2, shut);
  if (floors === 2) for (const u of [-w * 0.3, 0, w * 0.3]) win(0, u, g0 + fh + 1.45, 1.25, 1.35, shut);
  for (const yaw of [PI / 2, -PI / 2]) for (let f = 0; f < floors; f++) for (const u of [-d * 0.24, d * 0.24]) if (!(f === 0 && Math.sign(sin(yaw)) === o.garage)) win(yaw, u, g0 + f * fh + 1.5, 1.2, 1.25, 0);
  if (!far) {
    for (const sd of [-1, 1]) b.box('pintura', 0.1, 2.2, 0.14, dx + sd * 0.55, g0 + 1.1, zf + 0.05, 0, 0, 0, 1.25);
    b.box('pintura', 1.2, 0.1, 0.14, dx, g0 + 2.2, zf + 0.05, 0, 0, 0, 1.25); b.box('hierro', 0.05, 0.16, 0.08, dx + 0.38, g0 + 1.05, zf + 0.1, 0, 0, 0, 4);
    for (const k of [0, 1]) b.box('tabla', 0.72, 0.72, 0.03, dx, g0 + 0.55 + k * 0.92, zf + 0.08, 0, 0, 0, 1.05);
    b.box('concreto', 1.9, 0.3, 1.1, dx, g0 - 0.17, zf + 0.55, 0, 0, 0, 1.15); b.box('concreto', 1.9, 0.15, 0.4, dx, g0 - 0.25, zf + 1.3, 0, 0, 0, 1.15);
    b.box('vidrio', 0.14, 0.24, 0.14, dx + 0.85, g0 + 1.9, zf + 0.12, 0, 0, 0, 6);
    if (floors === 2) for (const [x, z, bw, bd] of [[0, zf, w + 0.1, 0.1], [0, -zf, w + 0.1, 0.1], [w / 2, 0, 0.1, d], [-w / 2, 0, 0.1, d]]) b.box('pintura', bw, 0.16, bd, x, g0 + fh, z, 0, 0, 0, 1.2);
  }
  /** Tejado a dos aguas (cumbrera a lo largo de X) o a cuatro. */
  const roof = (cx: number, cz: number, rw: number, rd: number, y: number, rise: number, hip: boolean, k: Piece) => {
    const e = 0.55, X = rw / 2 + e, Z = rd / 2 + e, drop = (rise * e) / (rd / 2), r = hip ? max(0, X - Z) : X, P = (x: number, yy: number, z: number) => V(cx + x, yy, cz + z), lo = y - drop, hi = y + rise;
    b.poly('teja-curva', [P(-X, lo, Z), P(X, lo, Z), P(r, hi, 0), P(-r, hi, 0)]); b.poly('teja-curva', [P(X, lo, -Z), P(-X, lo, -Z), P(-r, hi, 0), P(r, hi, 0)]);
    if (hip) { b.poly('teja-curva', [P(X, lo, Z), P(X, lo, -Z), P(r, hi, 0)]); b.poly('teja-curva', [P(-X, lo, -Z), P(-X, lo, Z), P(-r, hi, 0)]); }
    else for (const sd of [-1, 1]) b.poly(k, sd > 0 ? [P(rw / 2, y, rd / 2), P(rw / 2, y, -rd / 2), P(rw / 2, hi - 0.05, 0)] : [P(-rw / 2, y, -rd / 2), P(-rw / 2, y, rd / 2), P(-rw / 2, hi - 0.05, 0)], k === 'revoque' ? 1.35 : 1);
    b.poly('pintura', [P(-X, lo - 0.03, -Z), P(X, lo - 0.03, -Z), P(X, lo - 0.03, Z), P(-X, lo - 0.03, Z)], 0.9); // alero por debajo
    if (far) return;
    for (const sd of [-1, 1]) { b.box('pintura', X * 2, 0.2, 0.06, cx, lo - 0.02, cz + sd * Z, 0, 0, 0, 1.15); b.box('hierro', X * 2, 0.1, 0.12, cx, lo + 0.02, cz + sd * (Z + 0.08), 0, 0, 0, 2.4); if (hip) b.box('pintura', 0.06, 0.2, Z * 2, cx + sd * X, lo - 0.02, cz, 0, 0, 0, 1.15); }
    const cap = (p0: THREE.Vector3, p1: THREE.Vector3) => { const c = new Buf(); limb(c, p0, p1, 0.13, 0.13, 7); b.add('teja-curva', c.geo(), 0.85); };
    cap(P(-r, hi, 0), P(r, hi, 0));
    if (hip) for (const sx of [-1, 1]) for (const sz of [-1, 1]) cap(P(sx * X, lo + 0.02, sz * Z), P(sx * r, hi, 0));
    else for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const c = new Buf(); limb(c, P(sx * X, lo + 0.02, sz * Z), P(sx * X, hi, 0), 0.09, 0.09, 6); b.add('teja-curva', c.geo(), 0.85); }
  };
  roof(0, 0, w, d, top, d * 0.24, o.hip, wall);
  if (o.garage) {
    const gd = d * 0.72, gz = zf - gd / 2 - 0.5, gf = gz + gd / 2;
    b.box(wall, 3.5, 2.55, gd, gx, g0 - 0.1 + 1.27, gz, 0, 0, 0, wall === 'revoque' ? 1.35 : 1);
    roof(gx, gz, 3.5, gd, g0 + 2.4, 0.75, true, wall);
    if (far) b.box('pintura', 2.7, 2.1, 0.05, gx, 1.1, gf + 0.02); else { for (let k = 0; k < 5; k++) b.box('pintura', 2.7, 0.4, 0.05, gx, 0.28 + k * 0.42, gf + 0.03, 0, 0, 0, 1.05); for (const sd of [-1, 1]) b.box('pintura', 0.12, 2.25, 0.12, gx + sd * 1.42, 1.12, gf + 0.04, 0, 0, 0, 1.25); b.box('pintura', 2.96, 0.14, 0.12, gx, 2.28, gf + 0.04, 0, 0, 0, 1.25); }
    b.box('concreto', 3, 0.12, zs - gf, gx, 0.02, (zs + gf) / 2, 0, 0, 0, 1.1);
  }
  if (o.porch) {
    const pw = 3.4, pd = 1.9, y = g0 + 2.5;
    b.poly('teja-curva', [V(dx - pw / 2, y, zf + pd), V(dx + pw / 2, y, zf + pd), V(dx + pw / 2, y + 0.55, zf), V(dx - pw / 2, y + 0.55, zf)]);
    b.box('pintura', pw, 0.18, 0.14, dx, y - 0.1, zf + pd - 0.12, 0, 0, 0, 1.2); b.box('concreto', pw, 0.3, pd, dx, g0 - 0.18, zf + pd / 2, 0, 0, 0, 1.1);
    for (const sd of [-1, 1]) { b.box('pintura', 0.17, y - g0 - 0.15, 0.17, dx + sd * (pw / 2 - 0.15), (y + g0) / 2 - 0.05, zf + pd - 0.14, 0, 0, 0, 1.2); b.box('pintura', 0.12, 0.14, pd, dx + sd * (pw / 2 - 0.15), y - 0.02, zf + pd / 2, 0, 0, 0, 1.2); }
  }
  const cx = -o.garage * w * 0.28 || w * 0.3;
  b.box('ladrillo', 0.75, d * 0.24 + 1, 0.75, cx, top + d * 0.12 + 0.4, -d * 0.12); b.box('concreto', 0.95, 0.12, 0.95, cx, top + d * 0.24 + 0.92, -d * 0.12);
  // Terreno: camino a la puerta y cerca de estacas o seto recortado, con paso para el camino y el coche.
  b.box('banqueta', 1.15, 0.1, zs - zf - 1.4, dx, 0.03, (zs + zf + 1.4) / 2, 0, 0, 0, 0.95);
  const W = 15.4, gaps: [number, number][] = [[dx, 0.85], ...(o.garage ? [[gx, 1.75] as [number, number]] : [])].sort((a, c) => a[0] - c[0]) as [number, number][], runs: [number, number][] = [];
  let x0 = -W / 2; for (const [c, h] of gaps) { if (c - h - x0 > 0.4) runs.push([x0, c - h]); x0 = c + h; } if (W / 2 - x0 > 0.4) runs.push([x0, W / 2]);
  for (const [a, c] of runs) {
    const len = c - a, mx = (a + c) / 2, z = zs - 0.3;
    if (o.front === 'cerca') {
      if (far) { b.box('pintura', len, 0.6, 0.03, mx, 0.5, z, 0, 0, 0, 0.9); continue; }
      for (const y of [0.32, 0.72]) b.box('pintura', len, 0.07, 0.04, mx, y, z - 0.03, 0, 0, 0, 1.15);
      const n = Math.round(len / 0.17);
      for (let k = 0; k <= n; k++) { const post = k === 0 || k === n; b.box('pintura', post ? 0.1 : 0.085, post ? 1.1 : 0.9 + (rnd() - 0.5) * 0.02, post ? 0.1 : 0.022, a + (k / n) * len, post ? 0.5 : 0.46, z, 0, 0, 0, 1.2); }
    } else {
      const l = new Buf(), q = new THREE.Quaternion(), e = new THREE.Euler(), m = floor(len * (far ? 9 : 46));
      for (let k = 0; k < m; k++) {
        const f = rnd(), u = (rnd() - 0.5) * len, v = rnd(), p = f < 0.36 ? V(mx + u, 0.95, z + (v - 0.5) * 0.7) : f < 0.92 ? V(mx + u, v * 0.92, z + (rnd() < 0.5 ? -0.38 : 0.38)) : V(rnd() < 0.5 ? a : c, v * 0.92, z + (rnd() - 0.5) * 0.7);
        e.set(rnd() * 6.3, rnd() * 6.3, rnd() * 6.3); q.setFromEuler(e);
        const s = far ? 0.34 : 0.17, i0 = l.p.length / 3, n = V(p.x - mx > len / 2 - 0.05 ? 1 : 0, f < 0.36 ? 1 : 0.35, Math.sign(p.z - z)).normalize(), sh = 0.4 + 0.6 * p.y;
        for (const [ax, ay] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) l.vert(V(ax * s, ay * s, 0).applyQuaternion(q).add(p), n, (ax + 1) / 2, (ay + 1) / 2, sh * 0.85, sh, sh * 0.8);
        l.i.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
      }
      b.raw('seto', l.geo());
    }
  }
  return b;
}

/** Terreno de una casa ya colocada: para que el pasto y los árboles respeten la casa, el camino y la entrada. */
export interface Lot { x: number; z: number; y: number; yaw: number; model: number; front: boolean }
/** ¿Hay casa o pavimento en este punto del terreno? `room` agranda la casa (copas de los árboles). */
export function onLot(l: Lot, x: number, z: number, room = 0) {
  const v = VILLAS[l.model], c = cos(l.yaw), s = sin(l.yaw), lx = (x - l.x) * c - (z - l.z) * s, lz = (x - l.x) * s + (z - l.z) * c;
  const gx = v.garage * (v.w / 2 + 1.75), dx = v.garage ? -v.garage * v.w * 0.12 : v.w * 0.18;
  if (Math.abs(lx) < v.w / 2 + 0.3 + room && Math.abs(lz) < v.d / 2 + 0.3 + room) return true;
  if (v.garage && Math.abs(lx - gx) < 1.8 + room && Math.abs(lz) < v.d / 2 + room) return true;
  return lz > 0 && lz < v.d / 2 + YARD + 0.2 && (Math.abs(lx - dx) < (v.porch ? 1 : 0.7) + room || (!!v.garage && Math.abs(lx - gx) < 1.6 + room));
}
export const lotDepth = (model: number) => VILLAS[model].d / 2 + YARD;
export const LOT_MODELS = VILLAS.length;
export const hasGarage = (l: Lot) => VILLAS[l.model].garage !== 0;
/** Dónde se estaciona el coche: a media entrada. */
export function driveway(l: Lot) {
  const v = VILLAS[l.model], gx = v.garage * (v.w / 2 + 1.75), lz = v.d / 2 + YARD * 0.4, c = cos(l.yaw), s = sin(l.yaw);
  return { x: l.x + c * gx + s * lz, z: l.z - s * gx + c * lz };
}
/** Las casas del barrio como objetos repetidos: cada fachada toma su color. */
export function lotProps(rnd: Rnd, lots: Lot[], mats: (k: Piece) => THREE.Material): Prop[] {
  const PAINT = [0xfff1dc, 0xffdcc0, 0xf6e2a8, 0xdfe8ea, 0xffffff, 0xf0c8a8, 0xd8e4c8, 0xf4d4cc];
  const parts = (b: Build): PropPart[] => b.parts(mats).map(([g, m, k]) => [g, m, k !== 'revoque']);
  return VILLAS.map((v, i) => ({ near: parts(villa(rnd, v, false)), far: parts(villa(rnd, v, true)), lod: 110, range: 360,
    at: lots.filter((l) => l.model === i).map((l) => ({ x: l.x, y: l.y, z: l.z, yaw: l.yaw, tint: PAINT[floor(rnd() * PAINT.length)] })) }));
}

/** Tanque de agua elevado del barrio. */
export function waterTower(rnd: Rnd) {
  const b = new Build(rnd), cyl = (k: Piece, r0: number, r1: number, h: number, y: number, tint = 1, n = 28) => b.add(k, new THREE.CylinderGeometry(r0, r1, h, n).translate(0, y, 0), tint);
  const leg = (y: number) => 3.9 - y * 0.055, H = 21;
  for (let k = 0; k < 6; k++) {
    const a = (k * PI) / 3, a2 = a + PI / 3, p = (t: number, y: number) => V(cos(t) * leg(y), y, sin(t) * leg(y)), l = new Buf();
    limb(l, p(a, -1), p(a, H), 0.24, 0.2, 8);
    for (const y of [0.5, 7, 13.5]) { limb(l, p(a, y), p(a2, y + 6.5), 0.045, 0.045, 4); limb(l, p(a2, y), p(a, y + 6.5), 0.045, 0.045, 4); limb(l, p(a, y + 6.5), p(a2, y + 6.5), 0.09, 0.09, 5); }
    b.add('pintura', l.geo(), 0.8); b.box('concreto', 1.1, 0.8, 1.1, p(a, 0).x, 0.1, p(a, 0).z);
  }
  cyl('pintura', 0.35, 0.35, H, H / 2, 0.75, 12); cyl('pintura', 4.9, 3.2, 1.6, H + 0.4, 0.95); cyl('pintura', 4.9, 4.9, 5.4, H + 3.9, 1.1); cyl('pintura', 0.2, 5.15, 2.2, H + 7.7, 0.75); cyl('hierro', 5.7, 5.7, 0.12, H + 1.2, 2);
  for (let k = 0; k < 24; k++) { const a = (k / 24) * PI * 2; b.box('hierro', 0.05, 1.05, 0.05, cos(a) * 5.6, H + 1.75, sin(a) * 5.6, 0, 0, 0, 2); }
  b.add('hierro', new THREE.TorusGeometry(5.6, 0.04, 5, 40).rotateX(PI / 2).translate(0, H + 2.25, 0), 2);
  for (const y of [H + 2.9, H + 5]) b.add('hierro', new THREE.TorusGeometry(4.92, 0.05, 5, 40).rotateX(PI / 2).translate(0, y, 0), 3);
  return b;
}

// ---------- Costa ----------
/** Faro encalado con franjas, balcón y linterna, sobre un basamento de piedra. */
export function lighthouse(rnd: Rnd) {
  const b = new Build(rnd), H = 17, r = (y: number) => 2.6 - 1.0 * (y / H) ** 0.8;
  b.add('piedra', new THREE.CylinderGeometry(4.6, 5.4, 3, 30).translate(0, -0.7, 0), 1.1); b.add('concreto', new THREE.CylinderGeometry(4.75, 4.75, 0.18, 30).translate(0, 0.85, 0), 1.2);
  for (let k = 0; k < 5; k++) { // franjas blancas y rojas
    const y0 = 0.9 + (k * H) / 5, y1 = 0.9 + ((k + 1) * H) / 5, g = new THREE.CylinderGeometry(r(y1 - 0.9), r(y0 - 0.9), y1 - y0, 36, 1, true).translate(0, (y0 + y1) / 2, 0), n = g.attributes.position.count, c = new Float32Array(n * 3), uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) { c.set(k % 2 ? [1.5, 0.22, 0.16] : [2, 1.98, 1.95], i * 3); uv.setXY(i, uv.getX(i) * 5, uv.getY(i) * 1.4); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); b.raw('revoque', g);
  }
  for (let k = 0; k < 4; k++) { const y = 3.6 + k * 3.7, a = PI / 2 - k * 0.5, rr = r(y - 0.9) + 0.02; b.box('pintura', 0.85, 1.25, 0.2, cos(a) * rr, y, sin(a) * rr, 0, PI / 2 - a, 0, 1.2); b.box('vidrio', 0.6, 1, 0.24, cos(a) * rr, y, sin(a) * rr, 0, PI / 2 - a); }
  b.box('tabla', 1.1, 2.1, 0.3, 0, 1.95, 2.55, 0, 0, 0, 0.7); b.box('pintura', 1.4, 2.35, 0.2, 0, 2, 2.5, 0, 0, 0, 1.2);
  const y = 0.9 + H;
  b.add('pintura', new THREE.CylinderGeometry(2.7, 1.7, 0.7, 32).translate(0, y - 0.1, 0), 1.2); b.add('concreto', new THREE.CylinderGeometry(2.8, 2.8, 0.16, 32).translate(0, y + 0.32, 0), 1.2);
  for (let k = 0; k < 26; k++) { const a = (k / 26) * PI * 2; b.box('hierro', 0.05, 1.05, 0.05, cos(a) * 2.65, y + 0.9, sin(a) * 2.65); }
  for (const h of [0.85, 1.4]) b.add('hierro', new THREE.TorusGeometry(2.65, 0.035, 5, 40).rotateX(PI / 2).translate(0, y + h, 0));
  b.add('pintura', new THREE.CylinderGeometry(1.3, 1.3, 0.7, 20).translate(0, y + 0.7, 0), 1.1); b.add('vidrio', new THREE.CylinderGeometry(1.2, 1.2, 1.9, 16).translate(0, y + 1.95, 0), 3);
  for (let k = 0; k < 8; k++) { const a = (k / 8) * PI * 2; b.box('hierro', 0.07, 1.9, 0.07, cos(a) * 1.22, y + 1.95, sin(a) * 1.22); }
  b.add('pintura', new THREE.SphereGeometry(0.42, 14, 10).translate(0, y + 1.9, 0), 9);
  const dome = new THREE.SphereGeometry(1.45, 24, 10, 0, PI * 2, 0, PI / 2).scale(1, 0.75, 1).translate(0, y + 2.9, 0); b.add('hierro', dome, 1.6); b.add('hierro', new THREE.SphereGeometry(0.16, 10, 8).translate(0, y + 4.1, 0), 2); b.box('hierro', 0.05, 1.2, 0.05, 0, y + 4.7, 0);
  return b;
}

// ---------- Selva ----------
/** Pirámide escalonada con escalinata, santuario y crestería. */
export function temple(rnd: Rnd) {
  const b = new Build(rnd), tiers = 5, th = 3, half = (k: number) => 12.5 - k * 2.05, mossy = () => 0.75 + rnd() * 0.45;
  for (let k = 0; k < tiers; k++) {
    const h = half(k), y = k * th;
    b.box('sillar', h * 2, th * 0.62, h * 2, 0, y + th * 0.31, 0, 0, 0, 0, mossy()); // talud
    b.box('sillar', h * 2 + 0.5, th * 0.4, h * 2 + 0.5, 0, y + th * 0.8, 0, 0, 0, 0, mossy()); b.box('sillar', h * 2 + 0.75, 0.24, h * 2 + 0.75, 0, y + th - 0.1, 0, 0, 0, 0, 1.25);
    for (let j = 0; j < 9 - k; j++) for (const [x, z] of [[-1, 0], [1, 0], [0, -1]]) { const t = ((j + 0.5) / (9 - k) - 0.5) * h * 1.9, q = h + 0.3; b.box('sillar', x ? 0.16 : 0.85, 0.7, x ? 0.85 : 0.16, x ? x * q : t, y + th * 0.8, x ? t : z * q, 0, 0, 0, 0.55); } // nichos
  }
  const top = tiers * th, z0 = half(tiers - 1) + 0.4, z1 = half(0) + 3.4, n = 46;
  b.box('sillar', 1.1, 1, 1.1, -3.6, 0.4, z1 + 0.2); b.box('sillar', 1.1, 1, 1.1, 3.6, 0.4, z1 + 0.2);
  for (let k = 0; k < n; k++) { const t = k / n, y = top * (1 - t), z = z0 + (z1 - z0) * t; b.box('sillar', 6, y + 0.6, (z1 - z0) / n + 0.02, (rnd() - 0.5) * 0.03, y / 2 - 0.3 + (rnd() - 0.5) * 0.03, z, 0, 0, 0, 0.85 + rnd() * 0.35); }
  for (const sd of [-1, 1]) { const a = V(sd * 3.35, top + 0.35, z0 - 0.2), c = V(sd * 3.35, 0.4, z1 + 0.1), L = a.distanceTo(c), g = new THREE.BoxGeometry(0.75, L, 0.9), uv = g.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.4, uv.getY(i) * L / 2.6); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), a.clone().sub(c).normalize())).translate(sd * 3.35, (a.y + c.y) / 2, (a.z + c.z) / 2); b.add('sillar', g, 1.1); }
  // Santuario: muros con tres vanos, friso y crestería calada.
  const sw = 3.2, sh = 3.4;
  b.box('sillar', sw * 2 + 0.6, 0.5, sw * 1.6 + 0.6, 0, top + 0.2, -0.4, 0, 0, 0, 1.1); b.box('sillar', sw * 2, sh, 0.6, 0, top + 0.4 + sh / 2, -0.4 - sw * 0.8 + 0.3);
  for (const sd of [-1, 1]) b.box('sillar', 0.6, sh, sw * 1.6, sd * (sw - 0.3), top + 0.4 + sh / 2, -0.4);
  for (const x of [-2.55, -0.95, 0.95, 2.55]) b.box('sillar', x > 2 || x < -2 ? 1.3 : 0.75, sh, 0.7, x, top + 0.4 + sh / 2, -0.4 + sw * 0.8 - 0.35);
  b.box('sillar', sw * 2, 0.9, 0.72, 0, top + 0.4 + sh - 0.45, -0.4 + sw * 0.8 - 0.35); b.box('hierro', sw * 1.8, sh, 0.1, 0, top + 0.4 + sh / 2, -0.4 + sw * 0.8 - 1.4, 0, 0, 0, 0.4);
  b.box('sillar', sw * 2 + 0.7, 0.35, sw * 1.6 + 0.7, 0, top + sh + 0.5, -0.4, 0, 0, 0, 1.25); b.box('sillar', sw * 2 - 0.2, 1.1, sw * 1.6 - 0.3, 0, top + sh + 1.2, -0.4, 0, 0, 0, 0.9); b.box('sillar', sw * 2 + 0.3, 0.28, sw * 1.6 + 0.3, 0, top + sh + 1.85, -0.4, 0, 0, 0, 1.2);
  for (let r = 0; r < 3; r++) for (let k = 0; k <= 5 - r; k++) b.box('sillar', 0.5, 0.95, 0.5, (k / (5 - r) - 0.5) * (4.6 - r * 0.9), top + sh + 2.4 + r * 1.2, -0.4, 0, 0, 0, mossy());
  for (let r = 0; r < 3; r++) b.box('sillar', 5.2 - r * 0.9, 0.28, 0.6, 0, top + sh + 3 + r * 1.2, -0.4, 0, 0, 0, 1.1);
  return { build: b, radius: 15.5, ledge: (k: number) => ({ half: half(k), y: (k + 1) * th }) };
}
/** Estela o columna rota junto al camino. */
export function ruin(rnd: Rnd, column: boolean) {
  const b = new Build(rnd);
  b.box('sillar', 1.35, 0.4, 1.35, 0, 0.12, 0); 
  if (column) { let y = 0.3; for (let k = 0; k < 4; k++) { const h = 0.62, g = new THREE.CylinderGeometry(0.4, 0.42, h, 14).rotateY(rnd() * 3).translate((rnd() - 0.5) * 0.08, y + h / 2, (rnd() - 0.5) * 0.08); b.add('sillar', g, 0.8 + rnd() * 0.4); y += h; } b.add('sillar', new THREE.CylinderGeometry(0.4, 0.42, 1.3, 14).rotateZ(PI / 2).translate(1.5, 0.35, 0.7)); }
  else { b.box('sillar', 0.95, 2.6, 0.45, 0, 1.55, 0, 0.03, 0, 0.04); b.box('sillar', 0.6, 0.6, 0.12, 0, 2.2, 0.25, 0.03, 0, 0.04, 0.7); b.box('sillar', 0.6, 0.9, 0.12, 0, 1.25, 0.25, 0.03, 0, 0.04, 0.7); b.box('sillar', 1.1, 0.25, 0.6, 0.05, 2.9, 0, 0.03, 0, 0.04, 1.2); }
  return b;
}

// ---------- Desierto ----------
/** Meseta o aguja de roca roja: talud, pared con estrías y estratos, y techo plano. */
export function mesa(rnd: Rnd, R: number, H: number) {
  const N = R > 20 ? 110 : 40, b = new Buf(), ph = [rnd() * 9, rnd() * 9, rnd() * 9, rnd() * 9], slim = R < 20;
  // Perfil: radio y altura relativos; los escalones son capas duras que sobresalen.
  const prof: [number, number][] = slim ? [[1.9, -0.08], [1.5, 0.05], [1.15, 0.14], [0.98, 0.2], [0.9, 0.34], [1.02, 0.4], [0.84, 0.46], [0.78, 0.62], [0.92, 0.68], [0.74, 0.74], [0.8, 0.86], [0.95, 0.92], [0.7, 0.99], [0, 1.02]]
    : [[1.75, -0.12], [1.5, 0.04], [1.3, 0.16], [1.16, 0.28], [1.1, 0.34], [1.02, 0.36], [1, 0.46], [1.03, 0.48], [0.985, 0.51], [0.97, 0.62], [0.99, 0.64], [0.955, 0.67], [0.94, 0.8], [0.97, 0.82], [0.92, 0.86], [0.905, 0.95], [0.88, 0.985], [0.6, 1.01], [0.3, 1.015], [0, 1.02]];
  prof.forEach(([r, y], j) => {
    for (let k = 0; k <= N; k++) {
      const a = (k / N) * PI * 2, big = 0.16 * sin(a * 2 + ph[0]) + 0.1 * sin(a * 3 + ph[1]) + 0.05 * sin(a * 7 + ph[2]), wall = y > 0.3 && y < 0.99 ? 1 : 0.35;
      const flute = (Math.abs(sin(a * (slim ? 5 : 13) + ph[3] + sin(a * 5) * 1.5)) - 0.5) * 0.055 * wall + (Math.abs(sin(a * 29 + y * 2 + ph[1])) - 0.5) * 0.02 * wall;
      const rr = R * r * (1 + big + flute), yy = H * y * (1 + (y > 0.9 ? 0.035 * sin(a * 3 + ph[2]) : 0)), band = 0.85 + 0.2 * sin(y * 31 + ph[0]) + 0.12 * sin(y * 83 + a), talus = max(0, 1 - max(0, y) / 0.3);
      b.vert(V(cos(a) * rr, yy, sin(a) * rr), V(0, 1, 0), (k / N) * Math.round((R * 6.3) / 7), (yy + (y < 0.3 || y > 0.99 ? R * (1.8 - r) * 0.8 : 0)) / 7, 1.12 * band + talus * 0.5, 0.92 * band + talus * 0.28, 0.8 * band + talus * 0.1);
      if (j && k) { const q = j * (N + 1) + k; b.i.push(q - N - 2, q - 1, q - N - 1, q - N - 1, q - 1, q); }
    }
  });
  const g = b.geo(); g.computeVertexNormals(); // y se casan las normales donde se cierra la vuelta
  const nn = g.attributes.normal as THREE.BufferAttribute, v = V(), v2 = V();
  for (let j = 0; j < prof.length; j++) { const i0 = j * (N + 1); v.fromBufferAttribute(nn, i0).add(v2.fromBufferAttribute(nn, i0 + N)).normalize(); nn.setXYZ(i0, v.x, v.y, v.z); nn.setXYZ(i0 + N, v.x, v.y, v.z); }
  return g;
}

// ---------- Bosque ----------
/** Ciervo. El tinte del ejemplar da el pelaje; aquí solo hay claros y oscuros. */
export function deer(rnd: Rnd, mats: (k: Piece) => THREE.Material): PropPart[] {
  const b = new Build(rnd), ball = (x: number, y: number, z: number, rx: number, ry: number, rz: number, tint: number, tilt = 0) => b.add('pintura', new THREE.SphereGeometry(1, 14, 10).scale(rx, ry, rz).rotateX(tilt).translate(x, y, z), tint);
  const bone = (a: THREE.Vector3, c: THREE.Vector3, r0: number, r1: number, tint: number) => { const l = new Buf(); limb(l, a, c, r0, r1, 7); b.add('pintura', l.geo(), tint); };
  ball(0, 1.05, 0, 0.24, 0.28, 0.6, 1); ball(0, 1.1, 0.42, 0.22, 0.29, 0.28, 1); ball(0, 1.08, -0.42, 0.23, 0.28, 0.26, 0.95); ball(0, 0.93, 0.02, 0.19, 0.2, 0.5, 1.5); ball(0, 1.15, -0.68, 0.07, 0.13, 0.05, 2.4, 0.4);
  bone(V(0, 1.2, 0.5), V(0, 1.62, 0.78), 0.15, 0.085, 1); ball(0, 1.7, 0.86, 0.085, 0.095, 0.15, 1); ball(0, 1.65, 1.02, 0.05, 0.055, 0.11, 0.7); ball(0, 1.655, 1.12, 0.03, 0.03, 0.025, 0.1);
  for (const x of [-1, 1]) {
    ball(x * 0.13, 1.78, 0.76, 0.07, 0.035, 0.03, 0.8); ball(x * 0.075, 1.73, 0.93, 0.015, 0.018, 0.018, 0.06);
    for (const [z, k] of [[0.42, 1], [-0.45, -1]]) { bone(V(x * 0.13, 0.95, z), V(x * 0.13, 0.5, z - k * 0.05), 0.09, 0.042, 0.9); bone(V(x * 0.13, 0.5, z - k * 0.05), V(x * 0.13, 0.07, z + 0.02), 0.038, 0.026, 0.75); bone(V(x * 0.13, 0.08, z + 0.02), V(x * 0.13, -0.02, z + 0.05), 0.035, 0.045, 0.15); }
    const tips = [V(x * 0.05, 1.78, 0.8), V(x * 0.17, 1.98, 0.7), V(x * 0.27, 2.18, 0.72), V(x * 0.25, 2.38, 0.84)];
    for (let k = 0; k < 3; k++) { bone(tips[k], tips[k + 1], 0.02 - k * 0.004, 0.016 - k * 0.004, 1.9); bone(tips[k + 1], tips[k + 1].clone().add(V(x * 0.02, 0.13, 0.13)), 0.012, 0.004, 1.9); }
  }
  return b.parts(mats).map(([g, m]) => [g, m]);
}
/** Seta roja con motas: el pie y las motas no toman el tinte. */
export function mushroom(mats: (k: Piece) => THREE.Material): PropPart[] {
  const paint = (g: THREE.BufferGeometry, c: number) => { g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(g.attributes.position.count * 3).fill(c), 3)); return g; };
  const lathe = (pts: number[][], n: number) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), n);
  const plain = new Build(() => 0.5); plain.raw('pintura', paint(lathe([[0, -0.03], [0.055, -0.03], [0.04, 0.08], [0.035, 0.2], [0.03, 0.22]], 9), 1.1)); plain.raw('pintura', paint(lathe([[0.03, 0.21], [0.16, 0.2]], 12), 0.9));
  for (let k = 0; k < 9; k++) { const a = k * 2.4, t = 0.25 + 0.6 * sqrt(k / 9), r = 0.165 * sin(t * 1.5), y = 0.2 + 0.13 * cos(t * 1.5) ** 0.8; plain.raw('pintura', paint(new THREE.SphereGeometry(0.017, 6, 5).scale(1, 0.5, 1).translate(cos(a) * r, y, sin(a) * r), 1.3)); }
  const cap = paint(lathe([[0.165, 0.2], [0.17, 0.215], [0.15, 0.27], [0.1, 0.315], [0.05, 0.33], [0, 0.335]], 14), 1);
  return [...plain.parts(mats).map(([g, m]) => [g, m, true] as PropPart), [cap, mats('pintura')]];
}
