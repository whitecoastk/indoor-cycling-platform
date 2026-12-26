# 02 · Arquitectura propuesta

## 1. Requisitos que deciden la tecnología

Ordenados por peso en la decisión:

1. **ANT+ es el camino crítico, no un extra.** Hoy controlas el X2 Max por
   ANT+ FE-C y lees el PES P515 por ANT+ ([01 §2](01-investigacion.md)). FTMS
   por BLE no está confirmado.
2. La llave ANT usa el controlador **libusb0** de Dynastream. Cambiarlo con
   Zadig a WinUSB (lo que exigen las bibliotecas ANT de Node y Rust) puede
   dejar de funcionar con Zwift y con Garmin Express.
3. BLE fiable en Windows (FTMS, Cycling Power, FC), con reconexión.
4. FIT auténtico generado con una biblioteca oficial y validable.
5. Uso diario en Windows, durante horas, con 3D ligero: prioridad 3, pero sin
   tener que reescribir la app para añadirlo.

## 2. Alternativas evaluadas

| Criterio | A · Electron + TypeScript | B · Python (bleak/openant) + interfaz web | C · Tauri + Rust | **D · .NET 10 + WebView2 + TypeScript** |
|---|---|---|---|---|
| BLE en Windows | Web Bluetooth de Chromium: aceptable; reconexión y permisos limitados. `noble` exige reemplazar el controlador del adaptador BT | `bleak` sobre WinRT: bueno | `btleplug` sobre WinRT: bueno | **API WinRT nativa** (`Windows.Devices.Bluetooth`), la misma que usa Zwift: la mejor |
| ANT+ con el controlador actual | `node-usb`/libusb-1.0 → **Zadig/WinUSB obligatorio** | pyusb puede usar el backend libusb0, pero openant tiene poco mantenimiento | `rusb` → WinUSB obligatorio | **`ANT_DLL` oficial de Garmin** sobre libusb0: sin tocar controladores, igual que Zwift |
| Biblioteca FIT | `@garmin/fitsdk` (oficial) | `fit-tool` / `fitdecode` (de terceros) | crates de terceros | **`Garmin.FIT.Sdk` (oficial, NuGet)** |
| 3D | Three.js nativo | Three.js en la interfaz web | Three.js en el WebView | **Three.js en WebView2** (Chromium del sistema, con GPU) |
| Empaquetado para Windows | Instalador de unos 150 MB | Python embebido más un proceso aparte: frágil | Pequeño | Un solo ejecutable autocontenido más WebView2, que ya viene en Windows 11 |
| Procesos | 1 a 2 | 2, con comunicación entre procesos | 1 | **1** |
| Pruebas | Jest/Vitest | pytest | cargo test | xUnit (núcleo) y Vitest (interfaz) |
| Coste de entrada | Ninguno | Ninguno | Instalar Rust | Instalar el SDK de .NET 10 (unos 800 MB en C:) |

### Decisión: **D · .NET 10 (C#) para el núcleo y los dispositivos, WebView2 + TypeScript + Three.js para la interfaz**

Motivo principal: es la única opción que usa **las mismas vías probadas que hoy
funcionan en tu equipo** (BLE nativo de Windows y ANT oficial con libusb0) y la
**biblioteca FIT oficial de Garmin**, en un solo proceso. La interfaz web permite
una interfaz moderna, gráficos rápidos y Three.js sin un segundo motor.

Descartes justificados:

- **Godot / Unity como aplicación completa:** excelentes para el mundo 3D, pero
  el 80 % de la app son formularios, editor, historial y gráficos, y el acceso
  a BLE/ANT sería un *plugin* nativo propio. Unity además añade licencia y peso.
- **Babylon.js:** equivalente a Three.js; Three.js pesa menos y tiene más
  ejemplos para terreno procedimental. Si se necesita física o un editor de
  escenas, Babylon se puede cambiar dentro del mismo módulo de renderizado.
- **Python en producción:** perfecto para sondas y validación cruzada (ya lo
  usamos en `tools/probes`), pero añade un segundo proceso y un empaquetado frágil.

## 3. Vista de módulos

```mermaid
flowchart TB
  subgraph UI["Interfaz · TypeScript en WebView2"]
    Screens["Pantallas: Inicio · Dispositivos · Recorridos · Entrenamientos · Editor · Actividad · Historial · Estadísticas · Ajustes"]
    HUD["HUD + gráficos en vivo (uPlot)"]
    World["Virtual World Renderer (Three.js)"]
  end
  Bridge["App Bridge · mensajes JSON tipados (WebView2 postMessage | WebSocket en desarrollo)"]
  subgraph Core[".NET 10 · ICP.Core (sin dependencias de Windows)"]
    Session["Activity Session (máquina de estados)"]
    Workout["Workout Engine"]
    Erg["ERG Controller (+ power match)"]
    Sim["Simulation Engine (física + pendiente)"]
    Metrics["Metrics Engine (3 s, 10 s, NP, IF, TSS, kcal, zonas)"]
    Roles["Device Manager (roles y fuentes)"]
  end
  subgraph Dev["Adaptadores de dispositivos"]
    Ble["ICP.Devices.Ble · WinRT: FTMS, CPS, HRS"]
    Ant["ICP.Devices.Ant · serie ANT sobre libusb0: FE-C, PWR, HR"]
    Fake["ICP.Devices.Simulated · marcados como SIMULADO"]
  end
  subgraph Data["Persistencia"]
    Fit["FIT Exporter (Garmin.FIT.Sdk)"]
    Db["Activity Database (SQLite)"]
  end
  Screens & HUD & World <--> Bridge <--> Session
  Session --> Workout & Erg & Sim & Metrics
  Roles --> Ble & Ant & Fake
  Erg & Sim --> Roles
  Session --> Fit & Db
```

### Proyectos de la solución

| Proyecto | Responsabilidad | Depende de |
|---|---|---|
| `ICP.Core` | Dominio: muestras, roles, sesión, motor de entrenamiento, ERG, simulación y métricas. **Sin E/S**, completamente probable | — |
| `ICP.Protocols` | Codificación y decodificación pura de bytes: FTMS, CPS, HRS, páginas ANT+ FE-C, PWR y HR. Probado con vectores de la especificación | — |
| `ICP.Devices.Ble` | Escaneo, conexión, suscripciones y escritura GATT con WinRT; reconexión | Protocols, Core |
| `ICP.Devices.Ant` | Protocolo serie ANT propio sobre `libusb0.dll` (P/Invoke; validado en H5); búsqueda, emparejamiento y mensajes *acknowledged* con reintentos | Protocols, Core |
| `ICP.Devices.Simulated` | Rodillo, potenciómetro y banda virtuales con el mismo contrato | Core |
| `ICP.Fit` | Generación y validación de FIT | Core, Garmin.FIT.Sdk |
| `ICP.Storage` | SQLite: actividades, muestras, entrenamientos, dispositivos y ajustes | Core |
| `ICP.Console` | **Consola de pruebas de hardware:** escanear, conectar, leer, fijar ERG y grabar FIT sin interfaz gráfica | todo lo anterior |
| `ICP.App` | Ventana WPF que aloja WebView2 y el puente de mensajes | todo lo anterior |
| `ui/` | Interfaz TypeScript (Vite) más Three.js | contrato del puente |

Cada módulo se puede sustituir sin tocar los demás porque el núcleo solo
conoce **interfaces** (sección 4).

## 4. Contratos centrales

```csharp
// Cada muestra lleva su procedencia: nunca se mezclan datos reales con simulados.
enum DataOrigin { Real, Simulated }
enum Metric { Power, Cadence, Speed, HeartRate, PedalBalance }
record Sample(Metric Metric, double Value, DateTimeOffset At, string DeviceId, DataOrigin Origin);

interface ISensor {            // potenciómetro, banda, rodillo (lectura)
  string Id { get; }           // "ant:0B:20002", "ble:AABBCCDDEE02", "sim:power"
  DeviceKind Kind { get; }
  Transport Transport { get; } // Ant, Ble, Simulated
  ConnectionState State { get; }       // Searching, Connected, Lost, Reconnecting…
  SignalQuality Quality { get; }       // paquetes recibidos/esperados en 10 s, RSSI
  IReadOnlySet<Metric> Provides { get; }
  IObservable<Sample> Samples { get; }
}

interface IControllableTrainer : ISensor {
  TrainerCapabilities Capabilities { get; }  // ERG, SIM, resistencia; límites
  Task SetTargetPowerAsync(int watts, CancellationToken ct);
  Task SetSimulationAsync(SimParams p, CancellationToken ct); // pendiente, Crr, CdA, viento
}
```

**Roles (Device Manager).** El usuario asigna una fuente por rol: *Potencia*,
*Cadencia*, *Velocidad*, *FC* y *Rodillo controlable*. El rol de potencia
**solo escucha una fuente**; la potencia del rodillo se sigue registrando aparte
para el diagnóstico, pero nunca compite con el potenciómetro. Las asignaciones
se guardan y se restauran al abrir, como dispositivos conocidos.

## 5. Control del rodillo

### 5.1 Comandos por transporte

| Acción | ANT+ FE-C (tipo 17, 4 Hz) | BLE FTMS (0x1826, punto de control 0x2AD9) |
|---|---|---|
| Tomar control | — | `0x00` Request Control |
| ERG | Página 49 *Target Power* (0,25 W) | `0x05` Set Target Power (W) |
| SIM | Página 51 *Track Resistance* (pendiente 0,01 %, Crr) + página 55 *User Config* (pesos, rueda) | `0x11` Indoor Bike Simulation (viento, pendiente, Crr, CdA) |
| Resistencia libre | Página 48 *Basic Resistance* (0,5 %) | `0x04` Set Target Resistance |
| Pausa / reanudar | Mantener el objetivo; el registro se pausa | `0x08` Stop/Pause · `0x07` Start/Resume |
| Confirmación | Mensaje *acknowledged* + página 71 *Command Status* | Indicación `0x80` con código de resultado |

Política de envío: cada orden se confirma; si no hay confirmación, se reintenta
con espera creciente. **El objetivo vigente se reenvía cada 2 s** para cubrir
pérdidas de paquetes (en tu registro hay 565 órdenes fallidas por radio).

### 5.2 ERG con potenciómetro externo (*power match*)

El rodillo regula con **su propio** sensor. Si la fuente elegida es el PES P515,
el ERG Controller corrige el objetivo que se envía:

`objetivo_enviado = objetivo + clamp(Ki · Σ(objetivo − potencia_PM_10s), ±15 %)`

- La corrección es lenta (constante de unos 20 s) para no oscilar con el bucle interno del rodillo.
- Se congela durante los primeros 5 s de cada intervalo y cuando la cadencia es menor de 50 rpm.
- Se puede desactivar en Ajustes.

**Protección.** Si la cadencia baja de 40 rpm durante más de 3 s, o la potencia
supera el objetivo en más de un 50 % durante 3 s (un sprint), ERG se suspende y
se pasa a SIM. Vuelve tras 5 s estables. El aviso aparece **en el HUD, nunca en
una ventana emergente**.

### 5.3 Simulación (modo SIM)

- La **velocidad virtual** se calcula a partir de la potencia real con el modelo
  `P·η = v·(m·g·(Crr·cosθ + sinθ) + ½·ρ·CdA·v²) + m·v·dv/dt` (masa del ciclista
  más la bici, η = 0,976). Así el avance en el recorrido depende de tu potencia,
  no del volante del rodillo.
- La pendiente enviada al rodillo es `pendiente_recorrido × dificultad`
  (de 0 a 100 %, como el ajuste de dificultad habitual) y se limita a −10 %…+18 %
  (máximo del X2 Max).

## 6. Métricas

| Métrica | Definición |
|---|---|
| 3 s / 10 s | Media móvil sobre muestras a 1 Hz de la fuente de potencia |
| NP | ⁴√(media((media móvil 30 s)⁴)); solo a partir de 30 s de datos |
| IF | NP / FTP |
| TSS | (s · NP · IF) / (FTP · 3600) · 100 |
| kcal | kJ de trabajo × 1,0 (eficiencia bruta ≈ 24 %) |
| Zonas FC | 5 zonas configurables (por defecto, % de la FC máxima) |

Los huecos de señal se marcan como **sin dato**, no como 0, y se excluyen de las medias.

## 7. Sesión de actividad (máquina de estados)

`Idle → Ready (dispositivos asignados) → Recording ⇄ Paused (auto o manual) → Finished → Saved`

- **Autopausa:** potencia 0 y cadencia 0 durante 3 s.
- **Autoguardado:** el registro en curso se escribe en SQLite cada 10 s, de modo
  que un cierre inesperado no pierde la actividad.
- **Reconexión:** si un sensor pasa a `Lost`, la sesión sigue. Su métrica queda
  marcada como sin dato, el Device Manager reintenta (ANT: reabrir el canal con
  el número conocido; BLE: reconectar y volver a suscribirse) y, al recuperarse,
  **se reenvía el objetivo ERG o la pendiente vigentes**.

## 8. FIT

Biblioteca: **Garmin FIT SDK para C#** (`Garmin.FIT.Sdk`). Mensajes:

`file_id` (tipo activity, fabricante *development*) · `device_info` creador + uno
por sensor · `event` timer start/stop (incluidas las pausas) · `record` a 1 Hz
(tiempo, distancia, velocidad, altitud, potencia, cadencia, FC, balance,
`target_power`, pendiente en un campo de desarrollador) · `lap` por intervalo ·
`workout` + `workout_step` · `session` (`cycling` / `virtual_activity`, NP, IF,
TSS) · `activity`.

Validación en tres niveles:

1. Decodificar con el decodificador oficial (comprueba el CRC y la integridad).
2. Decodificar con `fitdecode` (Python) como validación cruzada independiente.
3. Pruebas de interoperabilidad manuales en Garmin Connect, Strava e
   Intervals.icu, con una lista de verificación por plataforma.

## 9. Interfaz

- WebView2 aloja una SPA TypeScript (Vite). Durante el desarrollo, el mismo
  contrato de mensajes funciona por WebSocket local, para iterar la interfaz
  sin recompilar .NET.
- Gráficos en vivo con **uPlot** (ligero y pensado para series temporales).
- Durante la actividad: HUD mínimo con 4 cifras grandes (potencia, objetivo,
  FC y cadencia), una franja inferior con el gráfico del entrenamiento y,
  opcionalmente, la vista 3D detrás. Sin ventanas emergentes.
- Indicador permanente de procedencia: una etiqueta **«SIMULADO»** visible si
  cualquier fuente activa es simulada.

## 10. Datos locales

`D:\…\IndoorCyclingPlatform\data` (configurable): `icp.db` (SQLite) y
`activities\*.fit`. Tablas: `devices`, `role_assignments`, `settings`,
`workouts`, `activities`, `activity_samples` (1 Hz), `laps`.

## 11. Android y iOS

Objetivo: la misma app en tablet y celular, sin mantener dos programas.

| Criterio | A · Página web instalable (PWA) | B · Capacitor + núcleo en TypeScript | **C · .NET MAUI con la interfaz web dentro** | D · Dos apps nativas (.NET Android y .NET iOS) sin MAUI |
|---|---|---|---|---|
| Bluetooth en iPhone y iPad | No: Safari no tiene Web Bluetooth | Con un complemento | Con una biblioteca o CoreBluetooth | CoreBluetooth |
| Núcleo C# (ERG, métricas, FIT, FE-C, rutas, subidas; ~6.900 líneas con 182 pruebas) | Reescribir | Reescribir | **Se reutiliza sin cambios** | Se reutiliza |
| Interfaz y mundo 3D | Igual | Igual | **Igual** (`HybridWebView`) | Igual, con el puente hecho a mano dos veces |
| Proyectos nuevos | 0 | 1 más un núcleo nuevo | **1** | 2 |

**Decisión: C.** Lo que cambia por sistema es solo la carcasa: ventana web, radio
Bluetooth (`IBleRadio` e `IGattLink`), almacén de claves (`ISecretStore`) y mantener
la pantalla encendida.

Hecho para Android en `src/ICP.Mobile` (detalle en `docs/05-modulos.md`). Falta iOS.

`ICP.Host` e `ICP.Devices.Ble` compilan para `net10.0` además de para Windows; la
radio WinRT solo entra en la versión de Windows. Comprobación:
`dotnet build src/ICP.Host -f net10.0`.

Límites y requisitos:

- **Sensores por Bluetooth y, si el teléfono trae el chip, por ANT+.** La llave USB usa
  libusb0, que es de Windows; en Android se usa la biblioteca oficial de ANT+
  (`docs/05-modulos.md`). El iPhone no tiene ANT+. El X2 Max se controla por FE-C sobre BLE
  (no tiene FTMS): conecta en Windows y en el celular.
- **iPhone y iPad no dan la MAC** del aparato, sino un identificador propio. El
  adaptador de iOS tendrá que guardar la equivalencia con la dirección que usa el núcleo.
- **Compilar para iOS exige una Mac con Xcode** (propia o de un servicio de
  integración). Con un Apple ID gratuito, la app instalada caduca a los 7 días; para
  que dure o se publique hace falta la cuenta de desarrollador de pago.
- **Compilar para Android** necesita JDK 21, el SDK de Android y la carga de trabajo
  `maui-android`: ~1,5 GB de descarga. Con emulador, ~2,4 GB más. El emulador no
  tiene Bluetooth real: los sensores se prueban en un aparato.
