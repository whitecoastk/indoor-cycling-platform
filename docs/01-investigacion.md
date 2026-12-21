# 01 · Investigación: hardware y protocolos

Fecha: 19 dic 2026 · Fase 1 del proyecto *Indoor Cycling Platform* (ICP).

Cada hallazgo lleva su tipo de evidencia:

- **[OBS]** observado con el hardware de desarrollo (escaneos y pruebas propias).
- **[PUB]** documentación o fuentes públicas.
- **[INF]** inferencia razonada, pendiente de confirmar.

ICP no copia código, recursos gráficos, mapas, textos ni datos de ninguna otra
aplicación de ciclismo. Todo lo que hace con los aparatos sale de los perfiles
públicos de ANT+ y Bluetooth y de pruebas propias.

> Versión pública. Las notas de la primera investigación (registros y
> configuración del equipo de desarrollo, números de serie de los aparatos)
> se quedaron fuera del repositorio.

---

## 1. Equipo de desarrollo

| Elemento | Uso |
|---|---|
| Windows 11 | Sistema de destino |
| Rodillo de transmisión directa con ANT+ FE-C y BLE | Control de resistencia (ERG y pendiente) |
| Potenciómetro en la araña con ANT+ y BLE | Potencia y cadencia |
| Bandas de frecuencia cardíaca ANT+ / BLE | FC |
| Llave **ANT USB Stick 2** (`VID_0FCF&PID_1008`), controlador libusb-win32 | Radio ANT+ |
| Adaptador Bluetooth USB genérico | Radio BLE |

## 2. Aparatos probados

### 2.1 Thinkrider X2 Max

- **[PUB]** Transmisión directa, freno electromagnético, ±2 % de precisión,
  hasta 2000 W de resistencia, pendiente simulada máxima del 18 %, ANT+ y BLE.
- **[OBS]** Por ANT+ expone FE-C (páginas 49 potencia objetivo, 51 *track
  resistance* y 55 datos del ciclista) y el perfil de potencia.
- **[PUB]** Thinkrider ofrece cambios virtuales con su mando (VS200) y su app;
  según un manual, los cambios virtuales se desactivan en modo ERG.

### 2.2 Magene PES P515

- **[PUB]** Medidor de potencia **en la araña** (no son pedales), 110BCD,
  ±1 %, de 0 a 2500 W, ANT+ y BLE.
- **[PUB]** El balance izquierda/derecha **es una estimación**, no una medición
  por pierna. Se muestra como «balance estimado» cuando el dispositivo lo envía.
- **[OBS]** Por ANT+ entrega potencia y cadencia.

### 2.3 Bandas de frecuencia cardíaca

- **[OBS]** Bandas duales (ANT+ y BLE, servicio estándar 0x180D).

## 3. Calidad de la señal ANT+ (riesgo importante)

- **[OBS]** Con la llave USB lejos del rodillo se pierden muchos paquetes y
  algunas órdenes al rodillo no se confirman.
- **[INF]** La causa más probable es la distancia o los obstáculos entre la
  llave USB y el rodillo o el potenciómetro. Lo habitual es usar un cable
  alargador USB y colocar la llave a menos de 1 m del rodillo.
- **Consecuencia para el diseño:** las órdenes de control se envían como
  mensajes ANT *acknowledged* con reintentos, y el objetivo vigente (vatios o
  pendiente) se reenvía periódicamente, no una sola vez.

## 4. Qué necesita una app de rodillo (requisitos propios)

1. **Flujo:** conectar aparatos, elegir entrenamiento o ruta, rodar, guardar.
2. **Conexión:** búsqueda ANT+ y BLE a la vez; cada aparato cumple uno o varios
   **roles** (rodillo controlable, potencia, cadencia, FC) y se recuerda para
   reconectar solo.
3. **Actividad:** autoguardado periódico para no perder una salida larga.
4. **ERG:** se suspende si el ciclista se sale mucho del objetivo (sprint) y
   vuelve cuando se estabiliza; mientras tanto se manda la pendiente.
5. **Entrenamientos estructurados:** propios (editor) e importados de formatos
   abiertos y documentados por la comunidad (ZWO, ERG, MRC). La app no incluye
   entrenamientos de terceros: solo importa los archivos que el usuario ya tiene.
6. **FIT:** `sport=cycling`, `sub_sport=virtual_activity`, `record` a 1 Hz con
   potencia, FC, cadencia, velocidad, distancia y potencia objetivo (campo de
   desarrollador), `lap`, `session` y `activity`. Fabricante **development**.

### 4.1 Decisiones propias

- Registrar en el FIT un `device_info` por cada sensor (rodillo, potenciómetro
  y banda) y los pasos del entrenamiento (`workout` / `workout_step`).
- Distinguir siempre los datos **simulados** de los reales.
- Mostrar en pantalla la calidad de la señal y la fuente de cada métrica,
  sin ventanas emergentes.
- Sin cuenta ni servidor: todo es local.

## 5. Preguntas que requerían el hardware

| # | Pregunta | Cómo se responde |
|---|---|---|
| H1 | ¿El X2 Max expone FTMS por BLE? | Rodillo encendido y `ble_scan.py --gatt` |
| H2 | ¿Qué páginas FE-C admite (capacidades, página 54)? | Prueba ANT de solo lectura |
| H3 | ¿Responde a la página 49 (potencia objetivo) y en cuánto tiempo se estabiliza? | Prueba ERG a 150 W, con el ciclista pedaleando |
| H4 | ¿El PES P515 envía el balance por ANT+ (página 0x10, byte 2)? | Prueba ANT de solo lectura |
| H5 | ¿Funciona la pila ANT con el controlador libusb0, sin Zadig? | Prueba técnica de ANT |

Procedimiento detallado: [04-verificacion-hardware.md](04-verificacion-hardware.md).

## Fuentes públicas consultadas

- Fichas del Thinkrider X2 Max: [manuals.plus](https://manuals.plus/asin/B0DJKNNHPL), [Bikable](https://bikable.com/accessories/hometrainer-and-accessories/thinkrider-x2-max-interactive-home-trainer)
- Mando VS200: [manual](https://manuals.plus/asin/B0GCQX8WKL)
- Magene PES P515: [Magene](https://www.magene.com/en/pes/217-pes-p515-power-meter-set.html), [ProCyclingUK](https://procyclinguk.com/magene-pes-p515-power-meter-review/)
- ANT+ y controladores: [incyclist-ant-plus](https://unpkg.com/incyclist-ant-plus@0.3.5/README.md), [openant](https://pypi.org/project/openant)
- Perfiles ANT+ FE-C, Bicycle Power y Heart Rate: [thisisant.com](https://www.thisisant.com/developer/ant-plus/device-profiles)
- Bluetooth FTMS, Cycling Power y Heart Rate: [bluetooth.com](https://www.bluetooth.com/specifications/specs/)
