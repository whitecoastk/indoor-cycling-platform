# 04 · Protocolo de verificación con hardware

Estas pruebas responden a las preguntas H1 a H5 de la investigación. Las sondas
son de **solo lectura**, salvo la prueba H3, que cambia la resistencia del
rodillo y se hace con el ciclista sobre la bici.

## Preparación

1. Cerrar Zwift, Garmin Express y la app de Thinkrider (todos acaparan la llave ANT o la conexión BLE).
2. Encender el X2 Max y despertar el potenciómetro y la banda (girar las bielas y ponerse la banda).
3. Ventana de PowerShell en la carpeta del proyecto.

## H1 · Servicios BLE del rodillo

```powershell
.\.venv\Scripts\python.exe tools\probes\ble_scan.py --seconds 20
```

Busca la línea `Think X211-…` y copia su dirección (XX:XX:…). Después:

```powershell
.\.venv\Scripts\python.exe tools\probes\ble_scan.py --gatt XX:XX:XX:XX:XX:XX
```

Resultado esperado: la lista de servicios. Si aparece `FTMS (Fitness Machine)`,
el rodillo admite control por BLE estándar; la sonda también imprime los bytes
de funciones (`2ACC`) y los rangos de potencia y resistencia admitidos.

## H1 · Resultado (19 dic 2026) ✅

El X2 Max (firmware V1.1.5, hardware V1.0.0) se anuncia como `Think X211-0010001`
con los servicios **Cycling Power** (0x1818), **FE-C sobre BLE**
(`6e40fec1-…`, el mismo esquema que usan los rodillos Tacx) y uno propio
(0xFFF0). Árbol GATT completo:

| Servicio | Características | Uso |
|---|---|---|
| FE-C sobre BLE `6e40fec1` | `fec2` notify · `fec3` write | Control ERG/SIM y datos: mensajes ANT FE-C completos dentro de BLE |
| Cycling Power 0x1818 | 2A63 notify · 2A65 (features `0e000000`: par acumulado, rueda y **biela**) · 2A66 control point | Potencia y cadencia del rodillo |
| 0xFFF0 (propio) | FFF1 write · FFF4 notify | Protocolo de Thinkrider, no se usa |
| 0xFD00 (propio) | FD09/FD19 notify · FD0A/FD1A write | Probablemente los cambios virtuales; no se usa |
| Device Information | fabricante «ThinkRider», HW V1.0.0, FW V1.1.5 | — |

**No hay FTMS (0x1826).** Conclusión: el rodillo se controla con FE-C por los
dos transportes, ANT+ o BLE, y la app usará **un único codificador de páginas
FE-C** con dos transportes.

**Fiabilidad observada:** con −85 dBm y el adaptador CSR genérico, 1 de cada 2
conexiones agota el tiempo durante la lectura de servicios, y el rodillo dejó de
anunciarse tras unos minutos parado. La reconexión con reintentos es obligatoria
desde el primer día.

Sonda de control por BLE (solo con el rodillo despierto):

```powershell
.\.venv\Scripts\python.exe tools\probes\fec_ble.py read AA:BB:CC:DD:EE:01
.\.venv\Scripts\python.exe tools\probes\fec_ble.py command AA:BB:CC:DD:EE:01 --watts 100
```

`command` envía la página 49 y comprueba en la página 71 que el rodillo la
**acepta** y devuelve el mismo objetivo. Después lo libera con la página 48.
Sin nadie pedaleando no tiene efecto físico: valida el canal de control, no el
lazo de potencia (eso es H3).

## H5 · Abrir la llave ANT sin Zadig ✅ (19 dic 2026)

```powershell
.\.venv\Scripts\python.exe tools\probes\ant_probe.py info
```

Resultado: reinicio OK, firmware **AP2USB1.05**, 8 canales, 3 redes. La llave
se abre con pyusb y `libusb0.dll` 1.2.4, que ya estaba instalada junto con el
controlador de la llave ANT. **No hace falta cambiar el controlador** y las demás
apps que usan la llave siguen funcionando. Para .NET esto significa que podemos hablar el protocolo serie ANT
directamente sobre libusb0, sin depender de `ANT_DLL` (resuelve el riesgo R5).

## H2, H4 · Lectura ANT+ (requiere la clave de red)

Con la clave en `config/ant-network-key.txt` y los sensores despiertos:

```powershell
.\.venv\Scripts\python.exe tools\probes\ant_probe.py listen --seconds 60 --fec 10001 --pwr 20002 --hr 30003
```

Muestra las páginas FE-C 16 y 25, pide la página 54 (capacidades: modos ERG y
SIM, resistencia máxima), las páginas 0x10 del PES P515 (con el byte de balance)
y la FC. Al final indica el **porcentaje de mensajes recibidos** por sensor, que
sirve para medir el problema de recepción R2 (antes y después del alargador USB).

## H3 · Primer ERG real

⚠ Cambia la resistencia del rodillo: ejecútalo **solo pedaleando** a unas 85 rpm.

```powershell
.\.venv\Scripts\python.exe tools\probes\ant_probe.py erg --fec 10001 --pwr 20002 --steps 150:30,200:60,120:60
```

1. 150 W durante 30 s, luego 200 W durante 60 s y 120 W durante 60 s.
2. En cada escalón mide el tiempo hasta que la media de 3 s del PES P515 está
   dentro de ±5 % del objetivo.
3. Al terminar, libera el rodillo (resistencia básica 0 %).

Cada fila del CSV `data/h3_erg.csv` contiene el objetivo, la potencia del rodillo,
la del potenciómetro, la cadencia y las confirmaciones (*acknowledged*) correctas
o fallidas.

## Bluetooth en la app · Resultado (19 dic 2026)

- **El adaptador se colgó:** Windows registró «A command sent to the adapter has timed out» y la radio dejó de oír anuncios sin dar ningún error. Se arregló desenchufándolo y volviéndolo a enchufar. Ahora la app lo sugiere cuando una búsqueda no oye ningún aparato.
- **Búsqueda:** encontró `Think X211-0010001` (−80 a −91 dBm) y la banda `H613_30003`. El PES P515 no apareció: sin bici estaba dormido.
- **Conexión:** la banda dio pulso en vivo en la app. El X2 Max se conectó y envió las páginas FE-C 16 y 25. Para lograrlo, la app lee primero los servicios que Windows tiene guardados; leer el árbol completo con tan poca señal agotaba el tiempo.
- **Límite del adaptador CSR genérico (VID 0A12, PID 0001): una sola conexión BLE a la vez.**
  - Con la banda conectada, el rodillo da «Unreachable»; al quitar el rodillo, la banda conecta en 10 s.
  - Con el rodillo y el potenciómetro a la vez no se puede entrenar con este adaptador.
  - **Decisión:** ANT+ pasa a ser el transporte principal. Su llave admite 8 canales y ya se abre sin Zadig (H5). Para usar BLE con todo a la vez haría falta un adaptador Bluetooth 5.x de marca.
## ANT+ en la app · Resultado (19 dic 2026)

- Con la clave guardada, la sonda `ant_probe.py listen` oyó a la vez el X2 Max (n.º 10001) y la banda (n.º 30003). El X2 Max envió las páginas 16, 25, 54 (resistencia, ERG y SIM), 80 y 81. El PES P515 no emitía (sin bici).
- `ant_probe.py` trataba el tiempo agotado de libusb0 como error (llega sin errno). Corregido.
- En la app, la búsqueda ANT+ encontró el rodillo. Al añadirlo, quedó «Conectado» con potencia, cadencia y velocidad (0, sin pedalear) y volvió a conectarse solo al reiniciar la app.
- Pendiente: banda y PES P515 por ANT+ con ellos despiertos, y el primer ERG real con bici (H3).