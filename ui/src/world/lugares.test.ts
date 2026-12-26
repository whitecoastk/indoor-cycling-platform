import { expect, test } from 'vitest';
import { LOT_MODELS, driveway, hasGarage, lotDepth, onLot, type Lot } from './lugares';

test('el terreno de una casa separa lo construido del jardín, mire a donde mire', () => {
  for (let model = 0; model < LOT_MODELS; model++) for (const yaw of [0, 0.7, -2.1]) {
    const l: Lot = { x: 100, z: -40, y: 0, yaw, model, front: true }, c = Math.cos(yaw), s = Math.sin(yaw);
    const built = (lx: number, lz: number) => onLot(l, l.x + c * lx + s * lz, l.z - s * lx + c * lz);
    const car = driveway(l), carX = (car.x - l.x) * c - (car.z - l.z) * s;
    expect(built(0, 0)).toBe(true); // la casa
    expect(built(0, -lotDepth(model))).toBe(false); // el patio de atrás
    expect(built(carX > 0 ? -7.4 : 7.4, lotDepth(model) - 1)).toBe(false); // la esquina del jardín sin entrada
    if (hasGarage(l)) expect(onLot(l, car.x, car.z)).toBe(true); // el coche, sobre la entrada
  }
});
