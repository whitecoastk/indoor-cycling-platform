"""Sonda FE-C sobre BLE para el Thinkrider X2 Max.

El rodillo no expone FTMS; expone el servicio FE-C sobre BLE (UUID 6e40fec1…),
que transporta mensajes ANT completos:
  - notificaciones en FEC2: [A4, 09, 4E, 05, página(8 bytes), checksum]
  - escrituras en FEC3:     [A4, 09, 4F, 05, página(8 bytes), checksum]

Modos:
  python fec_ble.py read  ADDR            # solo lectura: páginas 16/25, capacidades (54), CPS
  python fec_ble.py command ADDR --watts 100
      Envía la página 49 (potencia objetivo) y comprueba que el rodillo la
      acepta mediante la página 71 (estado de comando). Después lo libera con
      la página 48 (resistencia 0 %). Sin nadie pedaleando no tiene efecto físico.
"""
from __future__ import annotations

import argparse
import asyncio
import time

from bleak import BleakClient, BleakScanner

FEC_NOTIFY = "6e40fec2-b5a3-f393-e0a9-e50e24dcca9e"
FEC_WRITE = "6e40fec3-b5a3-f393-e0a9-e50e24dcca9e"
CP_MEASUREMENT = "00002a63-0000-1000-8000-00805f9b34fb"

STATUS = {0: "aceptado", 1: "fallido", 2: "no soportado", 3: "rechazado", 4: "pendiente", 255: "sin iniciar"}


def ant_frame(page: bytes) -> bytes:
    body = bytes([0xA4, 0x09, 0x4F, 0x05]) + page
    c = 0
    for b in body:
        c ^= b
    return body + bytes([c])


def request_page(page_no: int) -> bytes:  # página 70
    return ant_frame(bytes([0x46, 0xFF, 0xFF, 0xFF, 0xFF, 0x02, page_no, 0x01]))


class State:
    def __init__(self) -> None:
        self.t0 = time.time()
        self.pages: dict[int, int] = {}
        self.last71: bytes | None = None
        self.caps: bytes | None = None

    def log(self, text: str) -> None:
        print(f"[{time.time() - self.t0:5.1f}s] {text}")


def on_fec(st: State, _h, data: bytearray) -> None:
    if len(data) < 13 or data[0] != 0xA4:
        st.log(f"FEC2 trama no reconocida: {bytes(data).hex()}")
        return
    p = bytes(data[4:12])
    n = p[0]
    st.pages[n] = st.pages.get(n, 0) + 1
    if n == 0x10 and st.pages[n] % 4 == 1:
        st.log(f"P16 equipo=0x{p[1]:02x} velocidad={int.from_bytes(p[4:6], 'little') / 1000 * 3.6:.1f} km/h estado=0x{p[7]:02x}")
    elif n == 0x19 and st.pages[n] % 4 == 1:
        st.log(f"P25 potencia={p[5] | (p[6] & 0x0F) << 8} W cadencia={p[2]} estado_rodillo=0x{p[6] >> 4:x}")
    elif n == 0x36:
        st.caps = p
        modes = [m for bit, m in ((0, "resistencia"), (1, "potencia objetivo (ERG)"), (2, "simulación (SIM)")) if p[7] >> bit & 1]
        st.log(f"P54 CAPACIDADES resistencia_max={int.from_bytes(p[5:7], 'little')} N modos={modes}")
    elif n == 0x47:
        st.last71 = p
        st.log(f"P71 último comando=página {p[1]} secuencia={p[2]} estado={STATUS.get(p[3], p[3])} datos={p[4:].hex()}")
    elif n in (0x50, 0x51):
        st.log(f"P{n} {'fabricante' if n == 0x50 else 'producto'}: {p.hex()}")
    elif n not in (0x10, 0x19):
        if st.pages[n] == 1:
            st.log(f"P{n} (primera vez): {p.hex()}")


def on_cp(st: State, _h, data: bytearray) -> None:
    if not hasattr(st, "cp_n"):
        st.cp_n = 0
    st.cp_n += 1
    if st.cp_n % 4 == 1:
        flags = int.from_bytes(data[0:2], "little")
        power = int.from_bytes(data[2:4], "little", signed=True)
        st.log(f"CPS potencia={power} W flags=0x{flags:04x}")


async def run(addr: str, mode: str, watts: int) -> None:
    for attempt in range(1, 4):
        # Se acepta la dirección o un prefijo de nombre (p. ej. "Think X2")
        dev = await BleakScanner.find_device_by_filter(
            lambda d, adv: d.address.upper() == addr.upper() or (adv.local_name or d.name or "").startswith(addr),
            timeout=60,
        )
        if dev is None:
            print(f"Intento {attempt}: no se ve el rodillo")
            continue
        try:
            t = time.time()
            await _session(dev, mode, watts)
            return
        except (TimeoutError, OSError) as e:
            print(f"Intento {attempt}: fallo de conexión tras {time.time() - t:.0f} s ({type(e).__name__})")
    raise SystemExit("Sin conexión tras 5 intentos")


async def _session(dev, mode: str, watts: int) -> None:
    st = State()
    async with BleakClient(dev, timeout=40) as c:
        st.log(f"Conectado a {dev.name}")
        await c.start_notify(FEC_NOTIFY, lambda h, d: on_fec(st, h, d))
        await c.start_notify(CP_MEASUREMENT, lambda h, d: on_cp(st, h, d))
        st.log("Suscrito a FE-C y Cycling Power")
        await asyncio.sleep(4)
        await c.write_gatt_char(FEC_WRITE, request_page(0x36), response=True)
        for p in (0x50, 0x51):
            await c.write_gatt_char(FEC_WRITE, request_page(p), response=True)
            await asyncio.sleep(0.5)
        await asyncio.sleep(4)
        if mode == "command":
            q = watts * 4
            st.log(f"→ Página 49: potencia objetivo {watts} W")
            await c.write_gatt_char(FEC_WRITE, ant_frame(bytes([0x31, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, q & 0xFF, q >> 8])), response=True)
            await asyncio.sleep(1)
            await c.write_gatt_char(FEC_WRITE, request_page(0x47), response=True)
            await asyncio.sleep(3)
            ok_erg = st.last71 is not None and st.last71[1] == 0x31 and st.last71[3] == 0
            target_echo = int.from_bytes(st.last71[6:8], "little") / 4 if st.last71 else None
            st.log(f"ERG aceptado: {'SÍ' if ok_erg else 'NO'} (objetivo devuelto por el rodillo: {target_echo} W)")
            st.log("→ Página 48: resistencia 0 % (liberar)")
            await c.write_gatt_char(FEC_WRITE, ant_frame(bytes([0x30, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00])), response=True)
            await asyncio.sleep(1)
            await c.write_gatt_char(FEC_WRITE, request_page(0x47), response=True)
            await asyncio.sleep(3)
            released = st.last71 is not None and st.last71[1] == 0x30 and st.last71[3] == 0
            st.log(f"Liberación aceptada: {'SÍ' if released else 'NO'}")
        else:
            await asyncio.sleep(8)
    print("Páginas FE-C recibidas:", {f"P{k}": v for k, v in sorted(st.pages.items())})


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["read", "command"])
    ap.add_argument("addr")
    ap.add_argument("--watts", type=int, default=100)
    a = ap.parse_args()
    asyncio.run(run(a.addr, a.mode, a.watts))
