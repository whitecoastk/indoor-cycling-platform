"""Sonda BLE de solo lectura: escanea anuncios y, opcionalmente, lista los
servicios/caracteristicas GATT de un dispositivo. No escribe nada al dispositivo.

Uso:
  python ble_scan.py                 # escaneo de 15 s
  python ble_scan.py --gatt ADDR     # conectar y listar el arbol GATT
"""
import argparse
import asyncio

from bleak import BleakClient, BleakScanner

KNOWN = {
    "00001826-0000-1000-8000-00805f9b34fb": "FTMS (Fitness Machine)",
    "00001818-0000-1000-8000-00805f9b34fb": "Cycling Power",
    "00001816-0000-1000-8000-00805f9b34fb": "Cycling Speed & Cadence",
    "0000180d-0000-1000-8000-00805f9b34fb": "Heart Rate",
    "0000180f-0000-1000-8000-00805f9b34fb": "Battery",
    "0000180a-0000-1000-8000-00805f9b34fb": "Device Information",
    "6e40fec1-b5a3-f393-e0a9-e50e24dcca9e": "Tacx FE-C over BLE",
    "a026ee0b-0a7d-4ab3-97fa-f1500f9feb8b": "Wahoo trainer ext.",
}


def label(u: str) -> str:
    return f"{u} {KNOWN.get(u.lower(), '')}".strip()


async def scan(seconds: float) -> None:
    found = await BleakScanner.discover(timeout=seconds, return_adv=True)
    for addr, (dev, adv) in sorted(found.items(), key=lambda kv: -kv[1][1].rssi):
        name = adv.local_name or dev.name or "?"
        print(f"{addr}  rssi={adv.rssi:4d}  name={name}")
        for u in adv.service_uuids:
            print(f"      svc {label(u)}")
        for cid, data in adv.manufacturer_data.items():
            print(f"      mfr 0x{cid:04x} {data.hex()}")


async def gatt(addr: str) -> None:
    for attempt in range(1, 4):
        dev = await BleakScanner.find_device_by_address(addr, timeout=15)
        if dev is None:
            print(f"Intento {attempt}: no se ve el dispositivo")
            continue
        try:
            await _gatt(dev)
            return
        except (TimeoutError, OSError) as e:
            print(f"Intento {attempt}: fallo de conexión ({type(e).__name__})")
    raise SystemExit("No se pudo leer el árbol GATT tras 3 intentos")


async def _gatt(dev) -> None:
    async with BleakClient(dev, timeout=40) as c:
        for s in c.services:
            print(f"SERVICE {label(s.uuid)}")
            for ch in s.characteristics:
                print(f"   char {ch.uuid}  [{','.join(ch.properties)}]")
                if "read" in ch.properties and s.uuid.startswith("0000180a"):
                    try:
                        v = await c.read_gatt_char(ch)
                        print(f"        = {v.decode(errors='replace')!r}")
                    except Exception as e:  # noqa: BLE001
                        print(f"        (read failed: {e})")
                if ch.uuid.startswith("00002acc"):  # FTMS Feature
                    v = await c.read_gatt_char(ch)
                    print(f"        FTMS feature bytes = {v.hex()}")
                if ch.uuid.startswith("00002ad8"):  # Supported Power Range
                    v = await c.read_gatt_char(ch)
                    print(f"        power range bytes = {v.hex()}")
                if ch.uuid.startswith("00002ad6"):  # Supported Resistance Range
                    v = await c.read_gatt_char(ch)
                    print(f"        resistance range bytes = {v.hex()}")
                if ch.uuid.startswith("00002a65"):  # Cycling Power Feature
                    v = await c.read_gatt_char(ch)
                    print(f"        CP feature bytes = {v.hex()}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--gatt")
    ap.add_argument("--seconds", type=float, default=15)
    a = ap.parse_args()
    asyncio.run(gatt(a.gatt) if a.gatt else scan(a.seconds))
