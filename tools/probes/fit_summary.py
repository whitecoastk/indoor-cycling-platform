"""Resume la estructura de un archivo FIT: mensajes presentes, campos de 'record'
y metadatos de file_id/device_info. Solo lectura. Sirve para estudiar los FIT de
referencia (p. ej., los que exporta Zwift) y validar los que genere nuestra app.

Uso: python fit_summary.py archivo.fit
"""
import collections
import sys

import fitdecode


def main(path: str) -> None:
    counts = collections.Counter()
    record_fields = collections.Counter()
    firsts = {}
    with fitdecode.FitReader(path, check_crc=fitdecode.CrcCheck.ENABLED) as fr:
        for frame in fr:
            if isinstance(frame, fitdecode.FitDataMessage):
                counts[frame.name] += 1
                if frame.name == "record":
                    for f in frame.fields:
                        if f.value is not None:
                            record_fields[f.name] += 1
                if frame.name in ("file_id", "device_info", "session", "activity", "sport", "lap", "workout", "workout_step", "event") and frame.name not in firsts:
                    firsts[frame.name] = {f.name: f.value for f in frame.fields if f.value is not None}
    print("CRC OK. Mensajes:")
    for k, v in counts.most_common():
        print(f"  {k:24s} {v}")
    print("Campos con valor en 'record':")
    for k, v in record_fields.most_common():
        print(f"  {k:24s} {v}")
    for k, d in firsts.items():
        print(f"Primer '{k}':")
        for fk, fv in d.items():
            print(f"    {fk} = {fv}")


if __name__ == "__main__":
    main(sys.argv[1])
