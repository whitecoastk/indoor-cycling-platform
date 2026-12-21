"""Sonda ANT+ de solo lectura para la llave ANT USB Stick 2 (0FCF:1008).

Usa el controlador libusb0 que ya está instalado (el mismo que usa Zwift), por
medio de pyusb y su backend libusb0. No hace falta Zadig.

Modos:
  python ant_probe.py info
      Reinicia la llave y lee versión, número de serie y capacidades.
      No necesita la clave de red ANT+.

  python ant_probe.py listen --seconds 30 [--fec 10001] [--pwr 20002] [--hr 30003]
      Abre canales esclavos hacia los dispositivos indicados (0 = cualquiera)
      y decodifica las páginas recibidas. Necesita la clave de red ANT+ en
      config/ant-network-key.txt (16 dígitos hexadecimales). Esa clave no se
      publica en el repositorio.

La única transmisión hacia un sensor es la petición de la página 54
(capacidades del rodillo) mediante la página 70, que no cambia la resistencia.
"""
from __future__ import annotations

import argparse
import pathlib
import sys
import time

import usb.backend.libusb0
import usb.core

VID, PID = 0x0FCF, 0x1008
SYNC = 0xA4
ROOT = pathlib.Path(__file__).resolve().parents[2]
KEY_FILE = ROOT / "config" / "ant-network-key.txt"

# Perfiles ANT+: tipo de dispositivo y periodo de canal (1/32768 s)
PROFILES = {"fec": (0x11, 8192), "pwr": (0x0B, 8182), "hr": (0x78, 8070)}


def checksum(b: bytes) -> int:
    c = 0
    for x in b:
        c ^= x
    return c


def frame(msg_id: int, data: bytes) -> bytes:
    body = bytes([SYNC, len(data), msg_id]) + data
    return body + bytes([checksum(body)])


class Stick:
    def __init__(self) -> None:
        backend = usb.backend.libusb0.get_backend()
        if backend is None:
            sys.exit("No se encontró libusb0.dll (backend libusb0).")
        self.dev = usb.core.find(idVendor=VID, idProduct=PID, backend=backend)
        if self.dev is None:
            sys.exit("No se encontró la llave ANT USB Stick 2 (0FCF:1008).")
        self.dev.set_configuration()
        intf = self.dev.get_active_configuration()[(0, 0)]
        self.ep_out = usb.util.find_descriptor(intf, custom_match=lambda e: usb.util.endpoint_direction(e.bEndpointAddress) == usb.util.ENDPOINT_OUT)
        self.ep_in = usb.util.find_descriptor(intf, custom_match=lambda e: usb.util.endpoint_direction(e.bEndpointAddress) == usb.util.ENDPOINT_IN)
        self.buf = bytearray()

    def send(self, msg_id: int, data: bytes) -> None:
        self.ep_out.write(frame(msg_id, data), timeout=1000)

    def read_messages(self, timeout_ms: int = 100):
        try:
            self.buf += bytes(self.ep_in.read(64, timeout=timeout_ms))
        except usb.core.USBTimeoutError:
            pass
        except usb.core.USBError as e:  # libusb0 da los tiempos agotados sin errno
            if "timeout" not in str(e):
                raise
        out = []
        while True:
            try:
                i = self.buf.index(SYNC)
            except ValueError:
                self.buf.clear()
                break
            del self.buf[:i]
            if len(self.buf) < 4:
                break
            n = self.buf[1]
            if len(self.buf) < n + 4:
                break
            msg = bytes(self.buf[: n + 4])
            del self.buf[: n + 4]
            if checksum(msg[:-1]) == msg[-1]:
                out.append((msg[2], msg[3:-1]))
        return out

    def wait_for(self, msg_id: int, seconds: float = 2.0):
        end = time.time() + seconds
        while time.time() < end:
            for mid, data in self.read_messages():
                if mid == msg_id:
                    return data
        return None

    def reset(self) -> bool:
        self.send(0x4A, b"\x00")
        time.sleep(0.6)
        return self.wait_for(0x6F, 2.0) is not None  # Startup message


def cmd_info(stick: Stick) -> None:
    print("Reinicio:", "OK" if stick.reset() else "sin mensaje de arranque")
    stick.send(0x4D, bytes([0, 0x3E]))
    v = stick.wait_for(0x3E)
    print("Versión ANT:", v.rstrip(b"\x00").decode(errors="replace") if v else "?")
    stick.send(0x4D, bytes([0, 0x61]))
    s = stick.wait_for(0x61)
    print("Serie USB:", int.from_bytes(s[:4], "little") if s else "?")
    stick.send(0x4D, bytes([0, 0x54]))
    c = stick.wait_for(0x54)
    if c:
        print(f"Capacidades: canales={c[0]} redes={c[1]} opciones={c[2:].hex()}")


def decode(kind: str, d: bytes) -> str | None:
    page = d[0]
    if kind == "hr":
        return f"FC={d[7]} lpm"
    if kind == "pwr":
        if page == 0x10:
            bal = "n/d" if d[2] == 0xFF else f"{d[2] & 0x7F}% {'der' if d[2] & 0x80 else 'sin ref.'}"
            cad = "n/d" if d[3] == 0xFF else d[3]
            return f"P10 potencia={int.from_bytes(d[6:8], 'little')} W cadencia={cad} balance={bal}"
        if page == 0x12:
            return f"P12 par biela: cadencia={d[3]}"
        return None
    if kind == "fec":
        if page == 0x10:
            speed = int.from_bytes(d[4:6], "little") / 1000 * 3.6
            return f"P16 velocidad={speed:.1f} km/h equipo=0x{d[1]:02x} estado=0x{d[7]:02x}"
        if page == 0x19:
            power = d[5] | ((d[6] & 0x0F) << 8)
            return f"P25 potencia={power} W cadencia={d[2]} estado_rodillo=0x{d[6] >> 4:x} flags=0x{d[7]:02x}"
        if page == 0x36:
            max_n = int.from_bytes(d[5:7], "little")
            caps = d[7]
            modes = [m for bit, m in ((0, "resistencia"), (1, "potencia objetivo/ERG"), (2, "simulación/SIM")) if caps >> bit & 1]
            return f"P54 CAPACIDADES resistencia_max={max_n} N modos={modes}"
        if page == 0x47:
            return f"P71 estado de comando: último={d[1]} resultado={d[3]}"
        if page in (0x50, 0x51):
            return f"P{page} {'fabricante' if page == 0x50 else 'producto'}: {d.hex()}"
        return None
    return None


def cmd_listen(stick: Stick, seconds: float, targets: dict[str, int]) -> None:
    if not KEY_FILE.exists():
        sys.exit(f"Falta la clave de red ANT+ en {KEY_FILE} (ver docs/03, riesgo R3).")
    key = bytes.fromhex(KEY_FILE.read_text().strip().replace(" ", ""))
    if len(key) != 8:
        sys.exit("La clave de red debe tener 8 bytes (16 dígitos hexadecimales).")
    stick.reset()
    stick.send(0x46, bytes([0]) + key)
    stick.wait_for(0x40)
    stick.send(0x66, bytes([0, 1]))  # mensajes con ID extendido del dispositivo
    stick.wait_for(0x40)
    channels = {}
    for ch, (kind, devnum) in enumerate(targets.items()):
        dtype, period = PROFILES[kind]
        for mid, data in (
            (0x42, bytes([ch, 0x00, 0])),  # canal esclavo bidireccional, red 0
            (0x51, bytes([ch, devnum & 0xFF, devnum >> 8, dtype, 0])),
            (0x43, bytes([ch, period & 0xFF, period >> 8])),
            (0x45, bytes([ch, 57])),  # 2457 MHz
            (0x44, bytes([ch, 12])),  # búsqueda de 30 s
            (0x4B, bytes([ch])),
        ):
            stick.send(mid, data)
            stick.wait_for(0x40, 0.5)
        channels[ch] = kind
        print(f"Canal {ch}: {kind} (tipo 0x{dtype:02x}) dispositivo={devnum or 'cualquiera'}")

    fec_ch = next((c for c, k in channels.items() if k == "fec"), None)
    asked_caps = False
    stats = {c: 0 for c in channels}
    seen = {}
    t0 = time.time()
    end = t0 + seconds
    while time.time() < end:
        for mid, data in stick.read_messages(50):
            if mid in (0x4E, 0x4F, 0x50) and len(data) >= 9:
                ch, payload = data[0], data[1:9]
                if ch not in channels:
                    continue
                stats[ch] += 1
                if len(data) >= 14 and data[9] & 0x80:
                    dev = data[10] | data[11] << 8
                    if seen.get(ch) != dev:
                        seen[ch] = dev
                        print(f"  canal {ch} emparejado con dispositivo {dev} (tipo 0x{data[12]:02x})")
                text = decode(channels[ch], payload)
                if text and stats[ch] % 4 == 1 or (text and payload[0] in (0x36, 0x47, 0x50, 0x51)):
                    print(f"[{time.time() - t0:5.1f}s] {channels[ch]:3s} {text}")
                if ch == fec_ch and not asked_caps and stats[ch] > 8:
                    # Página 70: pedir 2 veces la página 54 (capacidades). Solo lectura.
                    stick.send(0x4F, bytes([ch, 0x46, 0xFF, 0xFF, 0xFF, 0xFF, 0x02, 0x36, 0x01]))
                    asked_caps = True
            elif mid == 0x40 and len(data) >= 3 and data[1] == 1:
                ev = data[2]
                if ev in (0x01, 0x08):  # RX_SEARCH_TIMEOUT, RX_FAIL_GO_TO_SEARCH
                    print(f"  canal {data[0]}: evento 0x{ev:02x} ({'búsqueda agotada' if ev == 1 else 'señal perdida, buscando'})")
    for ch in channels:
        stick.send(0x4C, bytes([ch]))  # cerrar canal
    elapsed = time.time() - t0
    print("\nResumen de recepción:")
    for ch, kind in channels.items():
        _, period = PROFILES[kind]
        expected = elapsed * 32768 / period
        print(f"  {kind:3s}: {stats[ch]} mensajes, {100 * stats[ch] / expected:.0f}% de los esperados")


def open_channels(stick: Stick, targets: dict[str, int]) -> dict[int, str]:
    key = bytes.fromhex(KEY_FILE.read_text().strip().replace(" ", ""))
    stick.reset()
    stick.send(0x46, bytes([0]) + key)
    stick.wait_for(0x40)
    channels = {}
    for ch, (kind, devnum) in enumerate(targets.items()):
        dtype, period = PROFILES[kind]
        for mid, data in (
            (0x42, bytes([ch, 0x00, 0])),
            (0x51, bytes([ch, devnum & 0xFF, devnum >> 8, dtype, 0])),
            (0x43, bytes([ch, period & 0xFF, period >> 8])),
            (0x45, bytes([ch, 57])),
            (0x44, bytes([ch, 12])),
            (0x4B, bytes([ch])),
        ):
            stick.send(mid, data)
            stick.wait_for(0x40, 0.5)
        channels[ch] = kind
    return channels


def cmd_erg(stick: Stick, fec: int, pwr: int | None, steps: list[tuple[int, int]], csv_path: pathlib.Path) -> None:
    """H3: CAMBIA LA RESISTENCIA DEL RODILLO. Solo con el ciclista pedaleando.

    Envía la página 49 (potencia objetivo) con mensajes acknowledged, la reenvía
    cada 2 s y mide cuánto tarda la potencia en quedar dentro de ±5 % del objetivo,
    según el potenciómetro (si se indica) o el propio rodillo.
    """
    if not KEY_FILE.exists():
        sys.exit(f"Falta la clave de red ANT+ en {KEY_FILE}.")
    targets = {"fec": fec} | ({"pwr": pwr} if pwr is not None else {})
    channels = open_channels(stick, targets)
    fec_ch = 0
    ref_kind = "pwr" if pwr is not None else "fec"
    print("Esperando datos del rodillo…")
    t0 = time.time()
    last = {"fec": None, "pwr": None, "cad": None}
    acks = {"ok": 0, "fail": 0}
    window: list[float] = []
    with csv_path.open("w", encoding="utf-8") as csv:
        csv.write("t,objetivo_w,rodillo_w,potenciometro_w,cadencia_rpm,evento\n")

        def pump(duration: float, target: int | None, step_start: float | None, reached: list):
            end = time.time() + duration
            next_send = 0.0
            while time.time() < end:
                now = time.time()
                if target is not None and now >= next_send:
                    q = target * 4  # unidades de 0,25 W
                    stick.send(0x4F, bytes([fec_ch, 0x31, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, q & 0xFF, q >> 8]))
                    next_send = now + 2.0
                for mid, data in stick.read_messages(50):
                    ev = ""
                    if mid == 0x40 and len(data) >= 3 and data[0] == fec_ch and data[1] == 1:
                        if data[2] == 0x05:
                            acks["ok"] += 1
                            ev = "ack_ok"
                        elif data[2] == 0x06:
                            acks["fail"] += 1
                            ev = "ack_fallido"
                    elif mid in (0x4E, 0x4F) and len(data) >= 9 and data[0] in channels:
                        kind, p = channels[data[0]], data[1:9]
                        if kind == "fec" and p[0] == 0x19:
                            last["fec"] = p[5] | ((p[6] & 0x0F) << 8)
                            last["cad"] = p[2]
                        elif kind == "pwr" and p[0] == 0x10:
                            last["pwr"] = int.from_bytes(p[6:8], "little")
                            if p[3] != 0xFF:
                                last["cad"] = p[3]
                        else:
                            continue
                        ref = last[ref_kind]
                        if ref is not None and kind == ref_kind:
                            window.append(ref)
                            del window[:-12]  # ~3 s a 4 Hz
                            avg = sum(window) / len(window)
                            if target and step_start and not reached and abs(avg - target) <= 0.05 * target:
                                reached.append(time.time() - step_start)
                    else:
                        continue
                    csv.write(f"{time.time() - t0:.2f},{target or ''},{last['fec'] or ''},{last['pwr'] or ''},{last['cad'] or ''},{ev}\n")

        pump(5, None, None, [])
        if last["fec"] is None:
            print("No llegan datos FE-C del rodillo: ¿está encendido y libre de otras apps?")
        for watts, secs in steps:
            reached: list = []
            print(f"→ Objetivo {watts} W durante {secs} s")
            pump(secs, watts, time.time(), reached)
            r = f"{reached[0]:.1f} s" if reached else "no alcanzado"
            print(f"   Dentro de ±5 % ({ref_kind}): {r} · última potencia rodillo={last['fec']} PM={last['pwr']} cad={last['cad']}")
        # Liberar: resistencia básica 0 % (página 48)
        stick.send(0x4F, bytes([fec_ch, 0x30, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00]))
        pump(2, None, None, [])
    for ch in channels:
        stick.send(0x4C, bytes([ch]))
    print(f"Confirmaciones: {acks['ok']} correctas, {acks['fail']} fallidas. CSV: {csv_path}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("info")
    lp = sub.add_parser("listen")
    lp.add_argument("--seconds", type=float, default=30)
    lp.add_argument("--fec", type=int)
    lp.add_argument("--pwr", type=int)
    lp.add_argument("--hr", type=int)
    ep = sub.add_parser("erg", help="CAMBIA LA RESISTENCIA: solo pedaleando")
    ep.add_argument("--fec", type=int, required=True)
    ep.add_argument("--pwr", type=int)
    ep.add_argument("--steps", default="150:30,200:60,120:60", help="vatios:segundos,…")
    ep.add_argument("--csv", default=str(ROOT / "data" / "h3_erg.csv"))
    a = ap.parse_args()
    stick = Stick()
    if a.cmd == "info":
        cmd_info(stick)
    elif a.cmd == "erg":
        steps = [tuple(int(x) for x in s.split(":")) for s in a.steps.split(",")]
        csv_path = pathlib.Path(a.csv)
        csv_path.parent.mkdir(parents=True, exist_ok=True)
        cmd_erg(stick, a.fec, a.pwr, steps, csv_path)
    else:
        targets = {k: v for k, v in (("fec", a.fec), ("pwr", a.pwr), ("hr", a.hr)) if v is not None}
        if not targets:
            sys.exit("Indica al menos --fec, --pwr o --hr (0 = cualquiera).")
        cmd_listen(stick, a.seconds, targets)
