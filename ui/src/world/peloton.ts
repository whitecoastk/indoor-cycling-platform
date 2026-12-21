// Pelotón virtual: bots, liebre y rebufo. Lógica pura (sin three.js) para poder probarla aparte.
//
// Modelo de rebufo: ir a rueda reduce el CdA. Con la rueda a ~0,3 m el ahorro ronda el 30 % y cae
// de forma exponencial con la distancia (a 2 m ≈ 18 %, a 5 m ≈ 7 %, a 15 m casi nada), en la línea
// de las medidas en túnel de viento y CFD publicadas para dos ciclistas en fila (Blocken et al.,
// 2018; Barry et al., 2015). En fila de varios, cada ciclista extra delante suma un 10 % al ahorro,
// con tope en el 42 %. Si vas desplazado de lado, el rebufo se pierde entre 0,5 y 1 m de desfase.

export const LANE = 1.4;      // carril normal: lado derecho de la calzada (m desde el centro)
export const PASS = 0.1;      // carril para adelantar
export const BIKE_LEN = 1.7;  // de rueda a rueda (m)

export interface Mover {
  id: string;
  s: number;          // distancia recorrida (m), sin dar la vuelta
  lane: number;       // desplazamiento lateral actual (m)
  laneTarget: number;
  v: number;          // velocidad (m/s)
}

export interface Draft { factor: number; leader: Mover | null; gapM: number }

const NO_DRAFT: Draft = { factor: 1, leader: null, gapM: Infinity };

/** Distancia (m) de a hasta b siguiendo el circuito: positiva si b va delante. */
export function gapOnLoop(a: number, b: number, loop: number) {
  let d = (((b - a) % loop) + loop) % loop;
  if (d > loop / 2) d -= loop;
  return d;
}

/** Ahorro de CdA (0-0,30) a rueda de un ciclista, según el hueco entre la rueda delantera propia y la trasera del de delante. */
export function draftSaving(wheelGapM: number) {
  if (!(wheelGapM >= 0) || wheelGapM > 18) return 0;
  return 0.30 * Math.exp(-Math.max(0, wheelGapM - 0.3) / 3.2);
}

/** Cuánto rebufo tiene `me` de los demás: factor del CdA (1 = nada), quién le tapa y a qué distancia. */
export function draftFor(me: Mover, others: Mover[], loop: number): Draft {
  let best = NO_DRAFT, bestSaving = 0;
  for (const o of others) {
    if (o === me) continue;
    const ds = gapOnLoop(me.s, o.s, loop);
    if (ds <= 0.4) continue;
    const side = Math.abs(o.lane - me.lane);
    const lateral = side <= 0.5 ? 1 : side >= 1 ? 0 : 1 - (side - 0.5) / 0.5;
    const saving = draftSaving(ds - BIKE_LEN) * lateral;
    if (saving > bestSaving) { bestSaving = saving; best = { factor: 1, leader: o, gapM: ds }; }
  }
  if (!best.leader) return NO_DRAFT;
  // Fila: cuántos más van encadenados delante del que me tapa (cada uno a menos de 3,5 m de rueda).
  let n = 1, head = best.leader;
  for (let k = 0; k < 6; k++) {
    const next = others.find((o) => o !== me && o !== head && Math.abs(o.lane - head.lane) < 0.7
      && gapOnLoop(head.s, o.s, loop) > 0.4 && gapOnLoop(head.s, o.s, loop) - BIKE_LEN < 3.5);
    if (!next) break;
    n++; head = next;
  }
  const total = Math.min(0.42, bestSaving * (1 + 0.1 * (n - 1)));
  return { factor: 1 - total, leader: best.leader, gapM: best.gapM };
}

/** Velocidad de equilibrio (m/s) para una potencia, pendiente, masa y rebufo dados. */
export function steadySpeed(watts: number, grade: number, massKg = 82, cdaFactor = 1) {
  const g = 9.81, crr = 0.004, cda = 0.32 * cdaFactor, rho = 1.225, th = Math.atan(grade / 100);
  const climb = crr * massKg * g * Math.cos(th) + massKg * g * Math.sin(th);
  let lo = 0, hi = 30;
  for (let i = 0; i < 32; i++) {
    const v = (lo + hi) / 2;
    if (climb * v + 0.5 * rho * cda * v ** 3 < Math.max(0, watts) * 0.976) lo = v; else hi = v;
  }
  return lo;
}

/**
 * Carril: si alguien va justo delante y más lento, sale a adelantar; vuelve a su carril cuando no
 * tiene a nadie al lado. `pullAt` es el hueco (de centro a centro) al que se abre y `soloV` la
 * velocidad que llevaría sin rebufo.
 */
export function chooseLane(me: Mover, others: Mover[], loop: number, pullAt = BIKE_LEN + 0.9, soloV = me.v) {
  if (me.laneTarget === LANE) {
    for (const o of others) {
      if (o === me || Math.abs(o.lane - LANE) > 0.7) continue;
      const ds = gapOnLoop(me.s, o.s, loop);
      // Solo se sale a pasar si sin rebufo también se va más rápido; si no, se queda a rueda
      // (y solo se aparta si llega a meterse encima de la rueda de delante).
      if (ds > 0 && ((ds < pullAt && soloV > o.v + 0.15) || ds < BIKE_LEN + 0.2)) return PASS;
    }
    return LANE;
  }
  // Sigue fuera mientras tenga a alguien al lado o justo delante (con margen sobre `pullAt`, para
  // no ir y volver entre carriles en el umbral).
  for (const o of others) {
    if (o === me || Math.abs(o.lane - LANE) > 0.7) continue;
    const ds = gapOnLoop(me.s, o.s, loop);
    if (ds > -(BIKE_LEN + 0.6) && ds < pullAt + 0.5) return PASS;
  }
  return LANE;
}

// ---------- Bots ----------
export interface BotSpec { id: string; name: string; watts: number; massKg: number; s: number; pacer?: boolean; group?: number }
export interface Bot extends Mover { spec: BotSpec; phase: number; draft: Draft }

const NAMES = ['Lucía', 'Mateo', 'Valentina', 'Santi', 'Camila', 'Diego', 'Sofía', 'Andrés', 'Paula', 'Nico', 'Elena', 'Hugo', 'Marta', 'Leo'];

/**
 * Reparto de bots según el FTP del usuario: un grupo tranquilo delante, otro más rápido detrás que
 * te alcanza, y sueltos. Así siempre hay alguien a quien coger la rueda.
 */
export function rosterFor(ftp: number, rnd: () => number): BotSpec[] {
  const out: BotSpec[] = [];
  let k = 0;
  const add = (ratio: number, s: number, group?: number) => {
    const mass = 64 + rnd() * 24;
    out.push({ id: `bot${k}`, name: NAMES[k % NAMES.length], watts: Math.round(ftp * ratio * (0.97 + rnd() * 0.06)), massKg: mass + 8, s, group });
    k++;
  };
  for (let i = 0; i < 4; i++) add(0.62 + rnd() * 0.06, 70 - i * 2.6, 1);     // grupeta tranquila, 70 m delante
  for (let i = 0; i < 4; i++) add(0.86 + rnd() * 0.06, -170 - i * 2.6, 2);   // grupo rápido, te pilla por detrás
  add(0.75, 260); add(0.95, 520); add(0.55, -420); add(1.05, -900);          // sueltos
  return out;
}

export function makeBot(spec: BotSpec): Bot {
  return { id: spec.id, spec, s: spec.s, lane: LANE, laneTarget: LANE, v: 0, phase: spec.group ? spec.group * 2.1 : spec.s * 0.37, draft: NO_DRAFT };
}

/**
 * Avanza los bots dt segundos. Cada bot rueda a su potencia (con algo de variación y apretando un
 * poco en las subidas) y aprovecha el rebufo. Con alguien a menos de 6 m delante intenta quedarse
 * a su rueda (puede apretar hasta un 15 % para no descolgarse) salvo que solo, sin rebufo, sea
 * claramente más rápido: entonces sale a adelantar. Los de una misma grupeta varían su ritmo a la vez. La liebre no varía su potencia
 * ni chupa rueda; solo afloja un 7 % si te quedas entre 8 y 120 m detrás, para esperarte.
 */
export function stepBots(bots: Bot[], me: Mover, gradeAt: (s: number) => number, loop: number, t: number, dt: number) {
  const all: Mover[] = [me, ...bots];
  for (const b of bots) {
    const g = gradeAt(b.s);
    let w = b.spec.watts;
    if (b.spec.pacer) {
      const behind = gapOnLoop(me.s, b.s, loop);
      if (behind > 8 && behind < 120) w *= 0.93;
      b.draft = NO_DRAFT;
    } else {
      w *= 1 + 0.06 * Math.sin(t / 37 + b.phase) + (g > 3 ? 0.08 : 0);
      b.draft = draftFor(b, all, loop);
    }
    let want = steadySpeed(w, g, b.spec.massKg, b.draft.factor);
    const L = b.draft.leader;
    if (L && !b.spec.pacer && b.laneTarget === LANE && b.draft.gapM - BIKE_LEN < 6) {
      const solo = steadySpeed(w, g, b.spec.massKg, 1);
      if (solo < L.v + 0.3) {
        const hold = L.v + (b.draft.gapM - BIKE_LEN - 0.8) * 0.4; // a rueda, a ~0,8 m
        want = Math.min(steadySpeed(w * 1.15, g, b.spec.massKg, b.draft.factor), hold);
      }
    }
    b.v += (want - b.v) * Math.min(1, dt / 2.5);
  }
  for (const b of bots) {
    b.s += b.v * dt;
    b.laneTarget = chooseLane(b, all, loop);
    b.lane += (b.laneTarget - b.lane) * Math.min(1, dt * 1.6);
  }
}
