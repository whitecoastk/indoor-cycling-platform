// Ciclista y bici low poly, hechos con bloques en código (diseño propio, sin recursos de terceros).
// Ejes locales: +Z hacia delante, +Y arriba, X lateral. Unidades en metros.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface RiderLook { jersey: number; shorts: number; skin: number; helmet: number; bike: number; rims: number; accent: number }

export const LOOKS: Record<string, RiderLook> = {
  me:    { jersey: 0xf5c518, shorts: 0x1d2433, skin: 0xe8b48a, helmet: 0xffffff, bike: 0x2b6cff, rims: 0xff4d6d, accent: 0xff4d6d },
  rayo:  { jersey: 0x3cc26f, shorts: 0x1d2433, skin: 0xc68b5e, helmet: 0x111827, bike: 0xf2f2f2, rims: 0xf5c518, accent: 0xf5c518 },
  coral: { jersey: 0xff6b5e, shorts: 0x26303f, skin: 0xf1c7a0, helmet: 0xff6b5e, bike: 0x111827, rims: 0xffffff, accent: 0xffffff },
  menta: { jersey: 0x4fd1c5, shorts: 0x1d2433, skin: 0x8d5a3b, helmet: 0xffffff, bike: 0xa855f7, rims: 0x4fd1c5, accent: 0x4fd1c5 },
  uva:   { jersey: 0xa855f7, shorts: 0x111827, skin: 0xe8b48a, helmet: 0xf5c518, bike: 0x3cc26f, rims: 0xffffff, accent: 0xffffff },
};

/** Colores guardados del ciclista («#rrggbb») → aspecto 3D. La franja del maillot y las zapatillas van con las llantas. */
export interface AvatarColors { helmet: string; skin: string; bike: string; rims: string; jersey: string; bib: string }
export function lookFromAvatar(a: AvatarColors): RiderLook {
  const c = (s: string, d: number) => (/^#[0-9a-f]{6}$/i.test(s) ? parseInt(s.slice(1), 16) : d);
  const rims = c(a.rims, LOOKS.me.rims);
  return { helmet: c(a.helmet, LOOKS.me.helmet), skin: c(a.skin, LOOKS.me.skin), bike: c(a.bike, LOOKS.me.bike), rims,
    jersey: c(a.jersey, LOOKS.me.jersey), shorts: c(a.bib, LOOKS.me.shorts), accent: rims };
}

const mats = new Map<string, THREE.Material>();
export function mat(color: number, flatShading = true): THREE.Material {
  const key = `${color}${flatShading}`;
  let m = mats.get(key);
  if (!m) { m = new THREE.MeshLambertMaterial({ color, flatShading }); mats.set(key, m); }
  return m;
}

/** Los materiales compartidos no se liberan al cerrar el mundo (se reutilizan). */
export function isShared(m: THREE.Material) { return [...mats.values()].includes(m); }

const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();

/** Coloca una pieza (caja o cilindro de altura 1 en Y) entre dos puntos. */
function between(mesh: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, thickX?: number, thickZ?: number) {
  tmp.subVectors(b, a);
  const len = tmp.length() || 1e-4;
  mesh.position.copy(a).addScaledVector(tmp, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, tmp.normalize());
  mesh.scale.set(thickX ?? mesh.scale.x, len, thickZ ?? mesh.scale.z);
}

const BLACK = 0x14171f, METAL = 0x9aa3b5;
const boxes = new Map<string, THREE.BufferGeometry>();
/** Bloque de cantos redondeados, ya colocado. */
function box(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0, rx = 0) {
  // Redondear es lento y todos los ciclistas llevan las mismas piezas: se calcula una vez y se copia (`fuse` las modifica).
  const key = `${w},${h},${d}`, shape = boxes.get(key) ?? new RoundedBoxGeometry(w, h, d, 2, Math.min(0.035, Math.min(w, h, d) * 0.3));
  boxes.set(key, shape);
  const m = new THREE.Mesh(new THREE.BufferGeometry().copy(shape), mat(color, false));
  m.position.set(x, y, z); m.rotation.x = rx;
  return m;
}
function tube(color: number, r: number, a: THREE.Vector3, b: THREE.Vector3) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 8), mat(color, false));
  between(m, a, b);
  return m;
}
/** Cilindro con el eje a lo ancho de la bici. */
function disc(color: number, r: number, w: number, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 14), mat(color, false));
  m.rotation.z = Math.PI / 2; m.position.set(x, y, z);
  return m;
}
/** Une piezas fijas en una malla por color: mucho detalle con pocas llamadas de dibujo. */
function fuse(...parts: THREE.Object3D[]) {
  const by = new Map<THREE.Material, THREE.BufferGeometry[]>(), out = new THREE.Group();
  for (const p of parts) {
    p.updateMatrixWorld(true);
    p.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry).applyMatrix4(o.matrixWorld), l = by.get(o.material);
      if (l) l.push(g); else by.set(o.material, [g]);
    });
  }
  for (const [m, l] of by) { const mesh = new THREE.Mesh(mergeGeometries(l)!, m); mesh.castShadow = true; out.add(mesh); }
  return out;
}

function wheel(look: RiderLook, rear: boolean) {
  const ring = (r: number, t: number, color: number) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, t, 6, 26), mat(color, false)); m.rotation.y = Math.PI / 2; return m; };
  const spokes = Array.from({ length: 7 }, (_, i) => { const m = box(0.012, 0.52, 0.012, 0xd6dbe5); m.rotation.x = (i * Math.PI) / 7; return m; });
  return fuse(ring(0.318, 0.034, BLACK), ring(0.272, 0.03, look.rims), disc(METAL, 0.028, 0.12), disc(METAL, 0.075, 0.008, -0.05), ...spokes,
    ...(rear ? [disc(METAL, 0.055, 0.03, 0.05)] : []));
}

export interface RiderPose {
  crank: number;        // ángulo de biela (rad)
  wheelSpin: number;    // giro de ruedas (rad)
  stand: number;        // 0 sentado · 1 de pie
  celebrate: number;    // 0..1 brazos arriba
  sway: number;         // balanceo lateral de pie (rad)
}

export class Rider {
  readonly root = new THREE.Group();     // se orienta con la carretera
  private readonly bike = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly front: THREE.Group;
  private readonly rear: THREE.Group;
  private readonly crankArm = new THREE.Group();
  private readonly torso: THREE.Object3D;
  private readonly head: THREE.Object3D;
  private readonly hips: THREE.Object3D;
  private readonly arms: THREE.Object3D[] = [];
  private readonly thighs: THREE.Object3D[] = [];
  private readonly shins: THREE.Object3D[] = [];
  private readonly shoes: THREE.Object3D[] = [];

  // Puntos de la bici (en el grupo `bike`).
  static readonly BB = new THREE.Vector3(0, 0.3, 0);
  static readonly SEAT = new THREE.Vector3(0, 0.98, -0.2);
  static readonly BAR = new THREE.Vector3(0, 1.0, 0.5);
  static readonly CRANK = 0.17;
  static readonly THIGH = 0.48;
  static readonly SHIN = 0.48;

  constructor(readonly look: RiderLook) {
    const L = look;
    this.front = wheel(look, false); this.rear = wheel(look, true);
    const rearAxle = new THREE.Vector3(0, 0.34, -0.55), frontAxle = new THREE.Vector3(0, 0.34, 0.58);
    const headTop = new THREE.Vector3(0, 0.9, 0.42), headLow = new THREE.Vector3(0, 0.66, 0.46);
    const seatTop = new THREE.Vector3(0, 0.88, -0.17);
    this.rear.position.copy(rearAxle); this.front.position.copy(frontAxle);
    const frame: [THREE.Vector3, THREE.Vector3, number][] = [
      [Rider.BB, seatTop, 0.035], [seatTop, headTop, 0.035], [Rider.BB, headLow, 0.04],
      [headTop, headLow, 0.04], [Rider.BB, rearAxle, 0.025], [seatTop, rearAxle, 0.022],
      [headLow, frontAxle, 0.025], [seatTop, Rider.SEAT.clone().setY(0.96), 0.02], [headTop, new THREE.Vector3(0, 0.98, 0.47), 0.025],
    ];
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), sides = [-1, 1];
    // Manillar de carretera: barra, curva hacia abajo, manetas y palancas.
    const drops = sides.flatMap((s) => {
      const curve = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.014, 6, 10, Math.PI).rotateZ(-Math.PI / 2), mat(BLACK, false));
      curve.rotation.y = -Math.PI / 2; curve.position.set(s * 0.22, Rider.BAR.y - 0.075, Rider.BAR.z + 0.05);
      return [curve, tube(BLACK, 0.014, V(s * 0.22, 0.85, 0.55), V(s * 0.22, 0.85, 0.44)), box(0.034, 0.06, 0.1, BLACK, s * 0.22, Rider.BAR.y + 0.025, Rider.BAR.z + 0.09), tube(METAL, 0.007, V(s * 0.22, 1.0, 0.65), V(s * 0.22, 0.88, 0.63))];
    });
    const bottle = (a: THREE.Vector3, b: THREE.Vector3) => { const top = a.clone().lerp(b, 1.22); return [tube(L.accent, 0.036, a, b), tube(BLACK, 0.02, b, top)]; };
    this.bike.add(fuse(
      ...frame.map(([a, b, r]) => tube(L.bike, r, a, b)),
      box(0.13, 0.045, 0.15, BLACK, 0, 0.985, -0.27), box(0.06, 0.04, 0.2, BLACK, 0, 0.985, -0.13),
      box(0.08, 0.08, 0.12, 0x2a2f3a, 0, 0.91, -0.3), box(0.045, 0.045, 0.02, 0xff2a1c, 0, 0.91, -0.37), // bolsita y luz trasera
      tube(BLACK, 0.016, V(-0.23, Rider.BAR.y, Rider.BAR.z), V(0.23, Rider.BAR.y, Rider.BAR.z)), ...drops,
      ...bottle(V(0, 0.45, 0.13), V(0, 0.55, 0.26)), ...bottle(V(0, 0.45, 0.01), V(0, 0.6, -0.035)),
      tube(BLACK, 0.007, V(0.07, 0.4, 0), V(0.05, 0.395, -0.55)), tube(BLACK, 0.007, V(0.07, 0.2, 0), V(0.06, 0.21, -0.53)), // cadena
      box(0.02, 0.13, 0.035, 0x2a2f3a, 0.065, 0.25, -0.54), ...sides.map((s) => box(0.02, 0.05, 0.03, BLACK, s * 0.04, 0.68, -0.4)),
    ), this.rear, this.front, this.crankArm);
    this.crankArm.position.copy(Rider.BB);
    this.crankArm.add(fuse(disc(METAL, 0.1, 0.012, 0.07), disc(0x2a2f3a, 0.06, 0.02, 0.07), ...sides.flatMap((s) => [
      box(0.025, Rider.CRANK + 0.03, 0.03, 0x2a2f3a, s * 0.09, (s * -Rider.CRANK) / 2), box(0.09, 0.022, 0.07, BLACK, s * 0.14, s * -Rider.CRANK)])));

    // Cuerpo con bloques: caderas, torso, cabeza con casco, brazos rectos, piernas de dos piezas.
    this.hips = fuse(box(0.34, 0.18, 0.3, L.shorts), box(0.2, 0.05, 0.31, BLACK, 0, -0.07));
    this.torso = fuse(
      box(0.42, 0.56, 0.26, L.jersey), box(0.43, 0.08, 0.27, L.accent, 0, 0.06), box(0.24, 0.05, 0.22, L.accent, 0, 0.285), box(0.43, 0.03, 0.27, L.accent, 0, -0.265),
      // Tirantes del culotte por encima del maillot (delante y detrás) y tres bolsillos en la espalda.
      ...[-0.11, 0.11].map((x) => box(0.06, 0.5, 0.275, L.shorts, x, -0.02)), box(0.02, 0.5, 0.268, BLACK, 0, 0, 0.004),
      ...[-0.13, 0, 0.13].flatMap((x) => [box(0.12, 0.15, 0.05, L.jersey, x, -0.17, -0.13), box(0.12, 0.018, 0.055, L.accent, x, -0.095, -0.13)]),
      box(0.05, 0.09, 0.03, 0xffffff, 0.13, -0.07, -0.13), // barrita asomando
    );
    this.head = fuse(
      box(0.4, 0.4, 0.4, L.skin), box(0.2, 0.1, 0.18, L.skin, 0, -0.22, -0.02), ...sides.map((s) => box(0.04, 0.09, 0.07, L.skin, s * 0.205, 0, -0.02)),
      box(0.41, 0.17, 0.1, 0x33241b, 0, 0.05, -0.165), // pelo bajo el casco
      box(0.46, 0.17, 0.5, L.helmet, 0, 0.215, -0.02), box(0.38, 0.06, 0.42, L.helmet, 0, 0.315, -0.02), box(0.36, 0.1, 0.06, L.helmet, 0, 0.12, -0.235),
      ...[-0.12, 0, 0.12].flatMap((x) => [box(0.055, 0.02, 0.3, BLACK, x, 0.34, -0.02), box(0.055, 0.075, 0.02, BLACK, x, 0.22, -0.267), box(0.055, 0.06, 0.02, BLACK, x, 0.235, 0.228)]),
      box(0.465, 0.03, 0.505, L.accent, 0, 0.15, -0.02), box(0.42, 0.04, 0.14, BLACK, 0, 0.12, 0.21),
      ...sides.map((s) => box(0.012, 0.3, 0.03, BLACK, s * 0.206, -0.03, 0.06, 0.25)), box(0.3, 0.02, 0.03, BLACK, 0, -0.2, 0.12),
      ...[-0.09, 0.09].map((x) => box(0.06, 0.08, 0.02, BLACK, x, 0.02, 0.2)), box(0.14, 0.03, 0.02, 0x7a3b2e, 0, -0.1, 0.2),
    );
    this.body.add(this.hips, this.torso, this.head);
    // Piezas de altura 1 que `between` estira: -0,5 es el lado del cuerpo y +0,5 la mano o el pie.
    for (let i = 0; i < 2; i++) {
      const arm = fuse(box(0.13, 0.46, 0.13, L.jersey, 0, -0.27), box(0.137, 0.05, 0.137, L.accent, 0, -0.05), box(0.1, 0.5, 0.1, L.skin, 0, 0.14), box(0.12, 0.2, 0.12, BLACK, 0, 0.42));
      const thigh = fuse(box(0.155, 0.86, 0.165, L.shorts, 0, -0.07), box(0.16, 0.06, 0.17, L.accent, 0, 0.34), box(0.135, 0.3, 0.14, L.skin, 0, 0.37));
      const shin = fuse(box(0.12, 0.8, 0.125, L.skin, 0, -0.1), box(0.1, 0.34, 0.1, 0xf4f4f4, 0, 0.33), box(0.105, 0.04, 0.105, L.accent, 0, 0.2));
      const shoe = fuse(box(0.11, 0.075, 0.25, L.accent), box(0.115, 0.022, 0.26, BLACK, 0, -0.04), box(0.114, 0.02, 0.04, 0xf4f4f4, 0, 0.032, 0.03), box(0.1, 0.05, 0.08, L.accent, 0, 0.04, -0.07));
      this.arms.push(arm); this.thighs.push(thigh); this.shins.push(shin); this.shoes.push(shoe);
      this.body.add(arm, thigh, shin, shoe);
    }
    this.root.add(this.bike, this.body);
    this.bike.add(this.body);
    this.pose({ crank: 0, wheelSpin: 0, stand: 0, celebrate: 0, sway: 0 });
  }

  private readonly hip = new THREE.Vector3();
  private readonly v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  pose(p: RiderPose) {
    this.front.rotation.x = p.wheelSpin; this.rear.rotation.x = p.wheelSpin;
    this.crankArm.rotation.x = p.crank;
    this.bike.rotation.z = p.sway * p.stand;

    // Caderas: sentado en el sillín; de pie, más altas y adelantadas.
    this.hip.set(0, 1.06 + 0.16 * p.stand, -0.2 + 0.2 * p.stand);
    this.hips.position.copy(this.hip);
    const lean = THREE.MathUtils.lerp(-1.0, -0.55, p.stand) + 0.6 * p.celebrate; // inclinación del torso
    const torsoLen = 0.56;
    const top = new THREE.Vector3(0, Math.cos(lean) * torsoLen, -Math.sin(lean) * torsoLen).add(this.hip);
    this.torso.position.copy(this.hip).lerp(top, 0.5);
    this.torso.rotation.set(-lean, 0, 0);
    this.head.position.copy(top).add(new THREE.Vector3(0, 0.22, 0.08));
    this.head.rotation.x = 0.25 - 0.25 * p.celebrate;

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const shoulder = this.v[0].copy(top).add(new THREE.Vector3(side * 0.27, -0.06, 0));
      const hand = p.celebrate > 0.01
        ? this.v[1].set(side * 0.32, 0, 0).add(top).add(new THREE.Vector3(0, 0.55 * p.celebrate + 0.0, 0.1 * (1 - p.celebrate))).lerp(new THREE.Vector3(side * 0.2, Rider.BAR.y, Rider.BAR.z), 1 - p.celebrate)
        : this.v[1].set(side * 0.2, Rider.BAR.y + 0.02, Rider.BAR.z);
      between(this.arms[i], shoulder, hand, 1, 1);

      // Pierna: cadera → pedal con IK de dos huesos en el plano YZ (rodilla hacia delante).
      const a = p.crank + (i === 0 ? 0 : Math.PI);
      const foot = this.v[2].set(side * 0.13, Rider.BB.y + Math.cos(a) * Rider.CRANK, Rider.BB.z + Math.sin(a) * Rider.CRANK);
      const h = this.v[3].copy(this.hip).setX(side * 0.1);
      const dz = foot.z - h.z, dy = foot.y - h.y;
      let d = Math.hypot(dz, dy);
      const L1 = Rider.THIGH, L2 = Rider.SHIN;
      d = Math.min(d, L1 + L2 - 1e-3);
      const uz = dz / (Math.hypot(dz, dy) || 1), uy = dy / (Math.hypot(dz, dy) || 1);
      const along = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
      const up = Math.sqrt(Math.max(0, L1 * L1 - along * along));
      const knee = new THREE.Vector3(h.x, h.y + uy * along + uz * up, h.z + uz * along - uy * up);
      const reach = new THREE.Vector3(h.x, h.y + uy * d, h.z + uz * d);
      between(this.thighs[i], h, knee, 1, 1);
      between(this.shins[i], knee, reach, 1, 1);
      this.shoes[i].position.set(reach.x, reach.y - 0.02, reach.z + 0.04);
    }
  }
}

/** Cartel con nombre que flota sobre un ciclista. */
export function nameTag(text: string, color = '#ffffff'): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.font = '700 30px "Barlow Semi Condensed", system-ui, sans-serif';
  const w = Math.min(248, g.measureText(text).width + 28);
  g.fillStyle = 'rgba(11,15,24,0.72)';
  g.beginPath(); g.roundRect((256 - w) / 2, 8, w, 46, 12); g.fill();
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
  s.scale.set(1.6, 0.4, 1);
  s.position.y = 2.15;
  return s;
}
