# 05 · Módulos implementados (etapa 2, primera entrega)

Solución: `ICP.slnx` (.NET 10). Pruebas: `dotnet test tests\ICP.Tests` (79 pruebas).

| Proyecto | Contenido | Pruebas |
|---|---|---|
| `ICP.Protocols` | `AntFrame` (trama serie ANT, común a la llave USB y a FE-C sobre BLE) · `FecPages` (comandos 48/49/50/51/55/70; lectura 16/25/54/71) · `AntPowerPages` (0x10 con balance) · `AntHeartRatePages` · `GattIds`, `CyclingPowerParser`, `HeartRateParser`, `CrankCadenceCalculator` | Vectores de bytes calculados a mano a partir de la especificación |
| `ICP.Core` | Contratos `ISensor` / `IControllableTrainer` · `DeviceRoles` (una fuente por rol) y `LiveValues` (caducidad de 3 s y marca de datos simulados) · `MetricsEngine` · `Workout`, `WorkoutEngine`, `ZwoImporter` · `ErgController` · `BikePhysics` · `ActivitySession` · `RideController` (orquestador por segundo) | Unitarias e integración con el banco simulado |
| `ICP.Fit` | `FitActivityWriter` (SDK oficial de Garmin 21.223) y `FitValidator` | Validez, CRC, recuento de mensajes, resumen, detección de corrupción |
| `ICP.Devices.Simulated` | `SimulatedRig`: rodillo, potenciómetro y banda con un ciclista virtual; todo marcado como `Simulated` | Integración |
| `ICP.Console` | `icp simulate` e `icp validate` | Ejecución manual |

## Decisiones tomadas al implementar

- **Sin dato ≠ 0.** Un sensor perdido deja la métrica en «sin dato»: no baja las medias y **no activa la autopausa**. Una prueba de integración detectó que la primera versión pausaba la actividad al perder el potenciómetro.
- **Protección de ERG.** No se evalúa el «sprint» durante los 12 s siguientes a un cambio de objetivo: la media de 10 s todavía refleja el paso anterior. La simulación detectó que, sin esto, ERG se suspendía al pasar de 250 W a 120 W.
- **Power match.** Integrador del 5 %/s sobre el error relativo, limitado a ±15 %, congelado 5 s tras cada cambio de objetivo y con cadencia por debajo de 50 rpm. En la simulación, con un rodillo que lee un 5 % alto, el potenciómetro queda a ±5 % del objetivo en cada paso.
- **FIT.**
  - `target_power` va como **campo de desarrollador** (igual que en los FIT de Zwift), no como un campo estándar inventado.
  - Los sensores simulados no se declaran como `device_info`.
  - De momento no se incluyen los mensajes `workout` / `workout_step`, para minimizar el riesgo de rechazo en Garmin Connect (R8). Se añadirán tras las pruebas de subida.
- **Balance.** En el FIT se guarda el porcentaje de la pierna derecha con el bit «derecha conocida», como en ANT+. En el PES P515 es una estimación.

## Validación del FIT generado

`icp simulate` produce `data\sim.fit`, de 36 min:

1. **Decodificador oficial de Garmin:** VÁLIDO, con 2160 registros con potencia, FC, cadencia y objetivo, 6 vueltas, sesión y actividad.
2. **`fitdecode` (Python, independiente):** CRC OK, con los mismos recuentos y los campos `power`, `heart_rate`, `cadence`, `left_right_balance` y `target_power`.
3. **Subida a Garmin Connect, Strava e Intervals.icu:** pendiente. Debe hacerse con un FIT de una sesión real, no con uno simulado, para no contaminar tu historial.

## Uso

```powershell
dotnet test tests\ICP.Tests
dotnet run --project src\ICP.Console -- simulate --out data\sim.fit
dotnet run --project src\ICP.Console -- simulate --workout "ruta\a\entrenamiento.zwo" --ftp 250
dotnet run --project src\ICP.Console -- validate data\sim.fit
.\.venv\Scripts\python.exe tools\probes\fit_summary.py data\sim.fit
```

## Interfaz de escritorio

| Proyecto | Contenido |
|---|---|
| `ICP.Host` | `AppService` (puente: peticiones `{id, type, payload}`, respuestas `{id, ok, data}` y eventos `{event, data}`) · `DataStore` (perfil, historial e índice, en JSON con escritura atómica) · `WorkoutLibrary` (incluidos, `data\workouts` e importación de los ZWO de Zwift; TSS e IF previstos) · `RideRunner` (actividad a 1 Hz en segundo plano, que escribe y valida el FIT al terminar) · `DevServer` (estáticos y WebSocket `/bridge`, solo en localhost) |
| `ICP.App` | Ventana WPF con WebView2. Sirve `ui\dist` como `https://app.icp`, usa `postMessage` y tiene pantalla completa |
| `ui/` | TypeScript y Vite, sin framework. Fuentes Barlow incluidas e iconos Lucide |

**Peticiones:**
- `state.get`, `profile.save`, `workouts.importZwift`;
- `ride.start`, `ride.pause`, `ride.resume`, `ride.lap`, `ride.grade`, `ride.series`, `ride.finish`, `ride.discard`;
- `sim.rider` (solo en simulación) y `app.fullscreen`.

**Evento:** `ride.tick`, una vez por segundo.

**Carpeta de datos:** se busca en este orden:
1. la variable `ICP_DATA_DIR`;
2. `data\` del repositorio;
3. `%LOCALAPPDATA%\IndoorCyclingPlatform`.

**Decisiones de interfaz:**
- No hay ventanas emergentes durante el entrenamiento. Terminar y Descartar exigen mantener pulsado 1,5 s, y los avisos aparecen en el HUD.
- Las secciones aún no construidas (editor, recorridos, estadísticas) no aparecen en el menú. Las conexiones disponibles se ven en Dispositivos › Conexiones.
- Con la URL `?x=N` la simulación va N veces más rápido. Es solo para pruebas.
## ICP.Devices.Ble · Bluetooth LE

**Alternativas comparadas:**

| Opción | A favor | En contra |
|---|---|---|
| **WinRT `Windows.Devices.Bluetooth`** (elegida) | De Microsoft, sin dependencias, la misma pila que ya usaba `bleak` en las sondas | Solo Windows 10 2004 o posterior (`net10.0-windows10.0.19041.0`) |
| InTheHand.BluetoothLE | API multiplataforma | Envuelve la misma WinRT en Windows; añade una dependencia sin ganar nada aquí |
| Plugin.BLE | Popular en móvil | Orientado a MAUI; en escritorio WPF no aporta |
| Proceso Python con `bleak` | Ya probado en H1 | Dos lenguajes, otro proceso que instalar y vigilar |

**Estructura:**
- `IGattLink` e `IBleRadio` separan la lógica de la pila de Windows (`WinRt/WinRtBle.cs`). Las pruebas usan conexiones falsas.
- `BleSensor` mantiene la conexión. Si Windows avisa de la caída o hay 10 s sin datos, reintenta con espera de 1, 2, 4 y 8 s, y luego cada 10 s, hasta que se le pida desconectar.
- `BlePowerMeter` (Cycling Power 0x1818): potencia, cadencia por revoluciones de biela y balance, guardado como % de la pierna derecha.
- `BleHeartRateMonitor` (0x180D). Un 0 ppm significa «sin contacto» y no cuenta como dato.
- `BleFecTrainer`: FE-C sobre BLE (`6e40fec1`), con tramas ANT completas.
  - Lee las páginas 16, 25, 54 y 71.
  - Escribe las páginas 49 (ERG), 50+51 (SIM), 48 (resistencia) y 55 (peso).
  - Guarda la última orden y la reenvía al reconectar, porque el rodillo la olvida. Si una escritura falla, la reintenta cada segundo.

**En `ICP.Host`:**
- `DeviceManager` busca, empareja (`devices.json`, del PC y no del perfil), conecta al arrancar y reparte los roles:
  - el potenciómetro da la potencia y la cadencia;
  - el rodillo solo pone la resistencia, salvo que no haya potenciómetro;
  - la banda, el pulso.
- `RideRunner` recibe `RideSources`: dispositivos reales o banco simulado, nunca mezclados.
  - Con reales, el reloj es el de verdad.
  - Avisa en el HUD si un sensor pierde la señal o se reconecta.
  - Al terminar deja el rodillo en llano (SIM 0 %) y los sensores conectados para la próxima actividad.
- No se puede empezar una actividad real si ningún dispositivo está conectado.

**Peticiones nuevas:** `devices.radio`, `devices.scan {on}`, `devices.add {address, kind, name}`, `devices.remove {id}` y `ride.start {simulated}`.
**Evento nuevo:** `devices.changed`, como mucho dos veces por segundo.

**Clasificación en la búsqueda:**
- El X2 Max solo anuncia Cycling Power, así que se reconoce como rodillo por su nombre («Think…»).
- Al conectar se comprueba que tenga el servicio FE-C. Si no lo tiene, el error lo dice.
## ICP.Devices.Ant (transporte principal)

**Por qué es el principal.** La llave ANT USB-m/USB2 mantiene 8 canales a la vez. El adaptador Bluetooth CSR genérico de este PC solo mantiene una conexión, así que no puede tener el rodillo, el potenciómetro y la banda juntos. BLE queda de reserva.

**Cómo se habla con la llave.** Comparamos tres opciones:

| Opción | A favor | En contra |
|---|---|---|
| `libusb0.dll` por P/Invoke (elegida) | Ya está instalada con Zwift/Garmin; sin Zadig ni paquetes; probada en H5 | API C antigua; hay que recorrer sus estructuras a mano |
| LibUsbDotNet | API .NET cómoda | Paquete extra, mantenimiento irregular, mismo controlador debajo |
| ANT_DLL / ANT+ SDK de Garmin | Oficial | Requiere su controlador y licencia; no es redistribuible libremente |

**Piezas.**
- `IAntUsb` / `LibUsb0Stick`: bytes en bruto. Busca 0FCF:1008/1009 y reclama la interfaz. Si otra app la tiene: «La llave ANT+ está en uso por otra app».
- `AntStick`: hilo de lectura, separación de tramas, respuestas a órdenes, envío confirmado (espera `EVENT_TRANSFER_TX_COMPLETED/FAILED`). Pide la identidad y el RSSI del emisor en cada mensaje (0x6E, o 0x66 en llaves viejas).
- `AntRadio`: mantiene la llave abierta. Si se desenchufa, la busca cada 2 s y reabre todos los canales. Reparte los canales y avisa de su estado: sin controlador, sin llave, en uso, sin clave o lista.
  - Búsqueda de baja prioridad e infinita (no estorba a los canales abiertos). Si la llave no la admite, busca 10 s y el canal se reabre.
  - Búsqueda de dispositivos: un canal comodín por tipo. Al oír uno lo anota, lo añade a la lista de exclusión y sigue buscando otro.
- `AntSensor`: «Buscando» hasta el primer dato, «Conectado», «Reconectando» si la llave avisa de señal perdida (`RX_FAIL_GO_TO_SEARCH`) o hay 5 s sin datos.
- `AntFecTrainer`: misma lógica de órdenes que `BleFecTrainer`. Guarda la última orden, la reenvía al volver a oír el rodillo y reintenta cada segundo si no llega confirmación.
- `AntPowerMeter`: página 0x10; el balance solo se usa si indica que es de la pierna derecha.
- `AntHeartRateMonitor`: byte 7 de cualquier página.

**Clave de red.** No va en el repositorio. Se busca en la carpeta de datos (`ant-network-key.txt`) y, si se ejecuta desde el repositorio, en `config/`. Sin clave la llave se abre, pero no escucha. Dispositivos muestra entonces un campo para pegarla; acepta `0123…`, `01 23 …` o `0x01, 0x23, …`.

**Detalles vistos con el hardware.**
- El X2 Max emite también un perfil de potencia con su mismo número. Sale en la búsqueda como «Potencia del rodillo», al final.
- La llave USB2 manda RSSI 0, que no se muestra.
- Con los canales de búsqueda abiertos, el canal del dispositivo recién añadido tardaba en engancharse. Por eso añadir un dispositivo ANT+ cierra la búsqueda (lo encontrado sigue en la lista).

## Editor de entrenamientos
- **Núcleo (WorkoutLibrary)**: `Validate` devuelve el problema en español o null; `Save(id, workout)` guarda en `workouts/<nombre>.json` (sobrescribe si ya era tuyo, crea copia si era incluido y convierte los ZWO a JSON moviendo el original a `workouts/papelera`); `Delete` nunca borra: mueve a la papelera. Los incluidos no se pueden borrar.
- **Puente**: `workouts.get`, `workouts.preview` (validación + duración/TSS/IF sin guardar), `workouts.save`, `workouts.delete`.
- **Interfaz (ui/src/views/editor.ts)**: paleta de bloques prediseñados a la izquierda; pasos con nombre, tipo, duración, objetivo fijo o rampa; bloques «Repetir N veces»; unidad % FTP o vatios (se convierte con el FTP del perfil); vista previa del perfil en vivo. Rutas `#/editor/nuevo` y `#/editor/<id>`.
- **Alternativa descartada**: editar con un arrastrable tipo lienzo. Se eligió la lista de pasos con campos numéricos porque es más precisa para fijar vatios y segundos, y funciona igual con teclado.

## App ejecutable
`tools\publicar-app.cmd` (doble clic) compila la interfaz y publica `ICP.App` como un único `IndoorCyclingPlatform.exe` autocontenido (win-x64, ~160 MB) en `publicado\ICP`, con la interfaz en `publicado\ICP\ui`. Se comparó con una publicación dependiente del runtime (5 MB pero obliga a instalar .NET 10 en el PC del amigo) y con un instalador (pendiente). Dentro del repositorio usa `data` y `config`; copiada a otro PC guarda los datos en `%LOCALAPPDATA%\IndoorCyclingPlatform` y pide la clave ANT+ en Dispositivos. Necesita WebView2 Runtime (viene con Windows 11).

## Mundo 3D (rama `mundo-3d`)
- **Tecnología**: three.js dentro de la misma WebView2. Se comparó con Unity/Godot (mejor 3D, pero otro programa y otro puente con el núcleo) y con Roblox (sin acceso a USB/ANT+/BLE y con reglas de uso propias). three.js no añade procesos y reutiliza la interfaz y el puente actuales.
- **Separación**: `ui/src/world/` solo dibuja. Recibe distancia, velocidad, cadencia y potencia de la física del núcleo (`ride.tick`) y nunca inventa datos de entrenamiento. Si WebGL falla, la actividad sigue sin mundo.
- **`route.ts`**: catálogo de rutas (`ROUTES`) y generador `randomRoute(semilla)`. Cada ruta es un circuito cerrado por tramos (longitud, pendiente), suavizado y con altitud integrada; el desnivel sobrante se compensa con un tramo final para que cierre. El trazado es un radio con armónicos (suma de amplitudes < 0,45, así no se cruza). `at(s)` da posición, altitud, pendiente y dirección; `nextClimb` busca la próxima subida.
- **Temas** (`world.ts`, `STYLES`): cielo, niebla, luces, agua o suelo lejano, montaña central, colores del terreno y de la carretera, y su paisaje. Los modelos se hacen con piezas de color por vértice unidas en una geometría (`merged`) y se dibujan instanciados; `placeNear` coloca cerca de la carretera, que es lo que se ve.
- **Ciclista a medida**: `world.json` en la carpeta de datos (`WorldSettings`: `avatar` en «#rrggbb» y `routeId`). Petición `world.save`; `ride.start` acepta `routeId` y lo devuelve en `state.ride`. Se valida en el núcleo (colores e identificador de mapa). Pantalla `views/rider.ts` con vista previa `world/preview.ts`; selector `views/routepicker.ts`.
- **`peloton.ts`** (lógica pura, sin three.js): bots, liebre, carriles y rebufo. `draftSaving(huecoRueda)` = 0,30·e^(−(hueco−0,3)/3,2), 0 a más de 18 m; `draftFor` suma +10 % por ciclista encadenado delante (tope 42 %) y lo pierde con 0,5-1 m de desfase lateral. Los bots ruedan a su potencia con la misma física que el núcleo (CdA 0,32 × rebufo) y se quedan a rueda si solos no podrían pasar. El mundo los avanza con tiempo real en pasos de 0,1 s.
- **Rebufo en el núcleo**: `BikePhysics.DraftFactor` multiplica el CdA (0,5-1). `RideController.DraftFactor` lo aplica y, en SIM, reenvía `SimParams(..., Drafting)` al rodillo cuando cambia (FE-C página 50, byte 7). Petición `ride.draft {factor}`; el tick lleva `draft`. La interfaz lo manda redondeado al 2 % y siempre una vez al abrir el HUD.
- **`rider.ts`**: ciclista y bici con cajas y cilindros (diseño propio, sin recursos de terceros); piernas con IK de dos huesos hasta los pedales, de pie y celebración.
- **`world.ts`**: terreno por ruido determinista, carretera como cinta, árboles instanciados, bots con física de velocidad estable, confeti, cámara de persecución unida a la ruta. El avance se predice desde el último dato y se suaviza, sin depender de los fotogramas por segundo.
- **Rodillo**: en el paseo libre con «Seguir la ruta», `ride.ts` manda `ride.grade` cuando la pendiente redondeada a 0,5 % cambia. En ERG el mundo solo se ve; el rodillo sigue el objetivo de potencia.

## Subidas (`ICP.Host/Sync`)
- **Alternativas comparadas para Strava**: (1) API oficial con la aplicación propia del usuario: automática, pero desde junio de 2026 Strava exige suscripción para cualquier app de la API; (2) pasar por Intervals.icu: no sirve, Intervals no envía actividades a Strava; (3) automatizar la web de Strava con la sesión del usuario: va contra sus condiciones y se rompe, descartado; (4) ayuda manual (abrir la página de subida + el FIT en el Explorador): sin requisitos. Se implementan (1) y (4).
- **`Secrets.cs`**: `ISecretStore`; `DpapiSecretStore` usa `CryptProtectData` de crypt32 (P/Invoke, sin NuGet) con entropía propia. Un archivo `.bin` por secreto; nombres validados.
- **`Clients.cs`**: `IntervalsClient` (Basic `API_KEY:<clave>`) y `StravaClient` (OAuth, refresco, subida y sondeo de `/uploads/{id}`). Errores como `SyncException(mensaje, Retry)`: 401/403/404 no se reintentan; red, 429 y 5xx sí.
- **`SyncService.cs`**: conexiones (`sync.json`), registro por actividad y servicio (`uploads.json`: pending, uploading, done, duplicate, failed), cola `Channel` con un trabajador, `LoopbackAuth` (servidor mínimo en 127.0.0.1 con puerto aleatorio que comprueba `state` y el permiso concedido).
- **Puente**: `sync.get`, `sync.intervals.save {athleteId, apiKey?, auto}`, `sync.intervals.remove`, `sync.strava.save {clientId, clientSecret?, auto}`, `sync.strava.connect`, `sync.strava.disconnect`, `sync.strava.remove`, `sync.options`, `sync.upload {activityId, target}`, `sync.strava.manual {activityId}`. Evento `sync.changed`; `state.get` incluye `sync`. `ride.finish` encola la subida sin esperarla.
- **Pruebas** (`SyncTests`): servidor HTTP falso para ambos servicios (cabeceras, campos multipart, refresco, sondeo, duplicados, 403 sin suscripción, reintentos), OAuth completo por el puerto local, DPAPI de ida y vuelta, y errores del puente.

## Rutas importadas (GPX/FIT)
- **`ICP.Fit/TrackReader.cs`**: GPX con `XmlReader` (sin DTD), FIT con el decodificador de Garmin (mensajes Record con posición y altitud; nombre del curso si lo hay).
- **`ICP.Host/Routes.cs`**: `RouteBuilder` (proyección equirectangular alrededor del primer punto, x este / z sur; remuestreo cada 10 m; suavizado; circuito o ida y vuelta; desnivel y pendiente máxima en 100 m; paisaje propuesto) y `RouteLibrary` (`<datos>/routes/ruta-xxxxxxxx.json`, id de mapa «ruta:xxxxxxxx»). El origen geográfico se guarda pero no sale hacia la interfaz.
- **Puente**: `routes.list`, `routes.get {id}`, `routes.import {fileName, data (base64), name?, theme?}`, `routes.update {id, name?, theme?}`, `routes.delete {id}` (si era el último mapa elegido, se olvida).
- **`route.ts`**: `RouteDef.track` con los puntos; `buildTrackRoute` pasa a muestras de 5 m; ida y vuelta = ida + giro (4 muestras quietas en el extremo con la dirección girando: el carril derecho dibuja el semicírculo) + vuelta invertida + giro en la salida, así la distancia sigue siendo periódica. `Route.roadLength`/`roadEnd` marcan la parte con calzada propia (la carretera, hitos y casas solo se ponen una vez).
- **`world.ts`**: en rutas reales el terreno sigue la altitud de la carretera más cercana (sin «isla» ni mar), la rejilla llega a 440 celdas y la franja llana cubre al menos una celda; el paisaje se escala con la longitud (×0,6 a ×2,5).

## Idiomas (i18n)
- **`ui/src/i18n.ts`**: `t('texto en español', ...args)` busca la traducción en el diccionario del idioma elegido; si no la hay, deja el español. `{0}`, `{1}`… se rellenan con los argumentos (cifras, nombres ya escapados, iconos). `lang` y `locale` se fijan al cargar (localStorage `icp.lang`, si no `navigator.languages`, si no `es`); `setLang` guarda y recarga.
- **Diccionarios**: `ui/src/i18n/{en,fr,de,pt,zh,hi}.json`, con la frase en español como clave. Las frases con negritas o enlaces son una sola clave con su HTML, para que cada idioma pueda reordenarlas.
- **`ui/src/i18n/core.ts`**: textos que llegan del núcleo (entrenamientos incluidos, nombres de actividad, transportes, aparatos simulados, avisos ANT+/Bluetooth) o de datos (terreno). La interfaz los pasa por `t()` al mostrarlos; si cambian en C# hay que cambiarlos aquí.
- **Prueba**: `ui/src/i18n.test.ts` (vitest) extrae las claves de todo `ui/src` y comprueba cada diccionario.
- **Alternativa descartada**: traducir el DOM ya pintado (buscar textos y sustituirlos). Era menos código, pero frágil con frases que llevan cifras y costoso en el HUD, que se repinta cada segundo.

## Edificios de OpenStreetMap
- **`src/ICP.Host/Osm.cs`**: `OsmBuildings.Query` (consulta Overpass con el trazado cada ~100 m y `around:150`), `FetchAsync` (servidor principal y espejo; 429/502/503/504 = ocupado), `Parse` (proyección igual que `RouteBuilder`, alturas, filtro de calzada con rejilla de 50 m, máximo 30,000 edificios). Pruebas en `tests/ICP.Tests/OsmTests.cs`.
- **`RouteLibrary`**: `GetOsm`, `SaveOsm`, `DeleteOsm`, `HasOsm`; borrar la ruta borra sus edificios. Puente: `routes.osm.fetch`, `routes.osm.get`, `routes.osm.delete`; `routes.get/list` llevan `osm: true/false`.
- **UI**: `attachOsm` en `world/route.ts`; `ensureRoute` carga los edificios guardados antes de crear el mundo; en `world/world.ts` el bloque «Edificios reales» construye las mallas y las máscaras `isUrban`/`free` que usan `place`, `placeNear` y `roadside`.
- **Parques y agua**: la misma consulta trae vías y multipolígonos con `leisure`, `landuse`, `natural` o `waterway` a 250 m (trazado cada ~200 m). `AreaKind` los clasifica en park, pitch, wood, cemetery y water; `Rings` une los tramos exteriores de un multipolígono; los ríos entubados (`tunnel`, capa negativa) se descartan. En el mundo, `groundAt` da la altura exacta de la malla del terreno y las capas se subdividen hasta ~24 m cerca de la carretera; `areaAt` (rejilla de 100 m) decide dónde van árboles y evita poner paisaje en el agua.
- **Reintentos**: `RetryDelays` (0, 8 y 25 s) por los dos servidores; una respuesta 200 que no es JSON cuenta como ocupado.
- **Alternativas**: teselas vectoriales (más rápidas, pero hace falta un servicio con clave) o un extracto .pbf local (descarga de cientos de MB). Overpass no pide clave y solo trae la franja de la ruta.

## Prueba de rendimiento
- **`ui/src/views/bench.ts`** (`#/prueba`, `#/prueba/auto` la empieza sola): un bot a 36 km/h recorre tu ruta importada (la de edificios reales, si hay) y la isla, el barrio y la selva; 4 s de calentamiento y 25 s de medición por mapa. No llama a `ride.start`: no usa dispositivos ni guarda FIT ni historial. Los datos que recibe el mundo son fijos y solo animan.
- **`ui/src/benchstats.ts`**: `summarize` (fps medios, «1 % más lentos» = 1000 / percentil 99 del fotograma, peor fotograma, fotogramas de más de 50 ms) y `verdict`. Pruebas en `benchstats.test.ts`.
- **`World.stats()`**: llamadas de dibujo y triángulos del último fotograma, tarjeta gráfica (`WEBGL_debug_renderer_info`) y resolución.
- **Puente `bench.save`**: guarda el resultado en `data/pruebas/rendimiento-AAAAMMDD-HHMMSS.json`. Prueba en `tests/ICP.Tests/BenchTests.cs`.
- **`--prueba`** (o `--benchmark`) al abrir `IndoorCyclingPlatform.exe` va directo a la prueba.
