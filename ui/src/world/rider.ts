// Ciclista y bici low poly, hechos con bloques en código (diseño propio, sin recursos de terceros).
// Ejes locales: +Z hacia delante, +Y arriba, X lateral. Unidades en metros.
import * as THREE from 'three';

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

const mats = new Map<number, THREE.Material>();
export function mat(color: number): THREE.Material {
  let m = mats.get(color);
  if (!m) { m = new THREE.MeshLambertMaterial({ color, flatShading: true }); mats.set(color, m); }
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

function box(w: number, h: number, d: number, color: number) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.castShadow = true;
  return m;
}
function tube(color: number, r: number) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 6), mat(color));
  m.castShadow = true;
  return m;
}

function wheel(look: RiderLook) {
  const g = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.045, 5, 14), mat(0x14171f));
  tyre.rotation.y = Math.PI / 2; tyre.castShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.035, 4, 14), mat(look.rims));
  rim.rotation.y = Math.PI / 2;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 6), mat(0x9aa3b5));
  hub.rotation.z = Math.PI / 2;
  g.add(tyre, rim, hub);
  for (let i = 0; i < 3; i++) {
    const spoke = box(0.025, 0.5, 0.04, 0xd6dbe5);
    spoke.rotation.x = (i * Math.PI) / 3;
    g.add(spoke);
  }
  return g;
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
  private readonly torso: THREE.Mesh;
  private readonly head = new THREE.Group();
  private readonly hips: THREE.Mesh;
  private readonly arms: THREE.Mesh[] = [];
  private readonly thighs: THREE.Mesh[] = [];
  private readonly shins: THREE.Mesh[] = [];
  private readonly shoes: THREE.Mesh[] = [];

  // Puntos de la bici (en el grupo `bike`).
  static readonly BB = new THREE.Vector3(0, 0.3, 0);
  static readonly SEAT = new THREE.Vector3(0, 0.98, -0.2);
  static readonly BAR = new THREE.Vector3(0, 1.0, 0.5);
  static readonly CRANK = 0.17;
  static readonly THIGH = 0.48;
  static readonly SHIN = 0.48;

  constructor(readonly look: RiderLook) {
    const L = look;
    this.front = wheel(look); this.rear = wheel(look);
    const rearAxle = new THREE.Vector3(0, 0.34, -0.55), frontAxle = new THREE.Vector3(0, 0.34, 0.58);
    const headTop = new THREE.Vector3(0, 0.9, 0.42), headLow = new THREE.Vector3(0, 0.66, 0.46);
    const seatTop = new THREE.Vector3(0, 0.88, -0.17);
    this.rear.position.copy(rearAxle); this.front.position.copy(frontAxle);
    const frame: [THREE.Vector3, THREE.Vector3, number][] = [
      [Rider.BB, seatTop, 0.035], [seatTop, headTop, 0.035], [Rider.BB, headLow, 0.04],
      [headTop, headLow, 0.04], [Rider.BB, rearAxle, 0.025], [seatTop, rearAxle, 0.022],
      [headLow, frontAxle, 0.025], [seatTop, Rider.SEAT.clone().setY(0.96), 0.02], [headTop, new THREE.Vector3(0, 0.98, 0.47), 0.025],
    ];
    for (const [a, b, r] of frame) { const t = tube(L.bike, r); between(t, a, b); this.bike.add(t); }
    const saddle = box(0.12, 0.05, 0.26, 0x14171f); saddle.position.set(0, 0.98, -0.2);
    const bar = box(0.44, 0.04, 0.04, 0x14171f); bar.position.copy(Rider.BAR);
    this.crankArm.position.copy(Rider.BB);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.02, 8), mat(0x9aa3b5));
    ring.rotation.z = Math.PI / 2; ring.position.x = 0.07;
    for (const side of [-1, 1]) {
      const arm = box(0.025, Rider.CRANK, 0.03, 0x2a2f3a);
      arm.position.set(side * 0.09, side * -Rider.CRANK / 2, 0);
      this.crankArm.add(arm);
    }
    this.crankArm.add(ring);
    this.bike.add(this.rear, this.front, saddle, bar, this.crankArm);

    // Cuerpo con bloques: caderas, torso, cabeza con casco, brazos rectos, piernas de dos piezas.
    this.hips = box(0.34, 0.18, 0.3, L.shorts);
    this.torso = box(0.42, 0.56, 0.26, L.jersey);
    const stripe = box(0.43, 0.08, 0.27, L.accent); stripe.position.y = 0.06; this.torso.add(stripe);
    // Tirantes del culotte por encima del maillot (delante y detrás).
    for (const x of [-0.11, 0.11]) { const strap = box(0.07, 0.5, 0.27, L.shorts); strap.position.set(x, -0.02, 0); this.torso.add(strap); }
    const face = box(0.4, 0.4, 0.4, L.skin);
    const helmet = box(0.46, 0.18, 0.48, L.helmet); helmet.position.set(0, 0.22, -0.02);
    const visor = box(0.42, 0.05, 0.14, 0x14171f); visor.position.set(0, 0.11, 0.21);
    const eyes = [-0.09, 0.09].map((x) => { const e = box(0.06, 0.08, 0.02, 0x14171f); e.position.set(x, 0.02, 0.2); return e; });
    const smile = box(0.14, 0.03, 0.02, 0x7a3b2e); smile.position.set(0, -0.1, 0.2);
    this.head.add(face, helmet, visor, ...eyes, smile);
    this.body.add(this.hips, this.torso, this.head);
    for (let i = 0; i < 2; i++) {
      const arm = box(1, 1, 1, L.jersey); arm.scale.set(0.12, 1, 0.12);
      const thigh = box(1, 1, 1, L.shorts); thigh.scale.set(0.15, 1, 0.16);
      const shin = box(1, 1, 1, L.skin); shin.scale.set(0.12, 1, 0.12);
      const shoe = box(0.11, 0.07, 0.24, L.accent);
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
      between(this.arms[i], shoulder, hand, 0.12, 0.12);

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
      between(this.thighs[i], h, knee, 0.15, 0.16);
      between(this.shins[i], knee, reach, 0.12, 0.12);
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
