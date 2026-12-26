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
- **HUD sobre el mundo 3D** (`has-world` en `styles.css`, pantalla ancha u horizontal): intervalo arriba a la izquierda, recorrido y potencia en un bloque arriba al centro, perfil de la ruta a la derecha y el entrenamiento en una tira abajo; el centro queda libre. A los 3 s sin mouse, toque ni teclado (`wake`/`sleep` en `ride.ts`, clase `idle`) se ocultan los botones, el cursor, el título, la liebre y los datos secundarios. Con el dedo, el primer toque solo los muestra. En vertical y con el mundo apagado se ve todo siempre; la gráfica de 5 min solo sale ahí.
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
  - Lee las páginas 16, 25 y 54. Escribe las 49 (ERG), 50+51 (SIM) y 55 (peso).
  - Las órdenes las lleva `FecControl` (`ICP.Core/Devices`), común con el rodillo por ANT+: guarda la última y la reenvía al reconectar, porque el rodillo la olvida; si una escritura falla, la reintenta cada segundo.

**En `ICP.Host`:**
- `DeviceManager` busca, empareja (`devices.json`, del PC y no del perfil), conecta al arrancar y reparte los roles:
  - el potenciómetro da la potencia y la cadencia;
  - el rodillo solo pone la resistencia, salvo que no haya potenciómetro;
  - la banda, el pulso.
- `RideRunner` recibe `RideSources`: dispositivos reales o banco simulado, nunca mezclados.
  - Con reales, el reloj es el de verdad.
  - Avisa en el HUD si un sensor pierde la señal o se reconecta.
  - Cada 60 s grabados guarda una copia completa: el FIT en su sitio definitivo y `ride-in-progress.json` con su entrada del historial. Si la app muere, `DataStore.RecoverRide` la pasa al historial al volver a abrir. La actividad recuperada no se sube sola: se sube desde el historial.
  - Cerrar la ventana a media actividad la guarda, como «Terminar». Si guardar falla (disco lleno, archivo ocupado), «Terminar» se puede repetir sin perder nada.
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
- `AntFecTrainer`: usa `FecControl`, el mismo de `BleFecTrainer`; aquí una orden cuenta como recibida cuando el rodillo la confirma.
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
- **`ui/src/views/bench.ts`** (`#/prueba`, `#/prueba/auto` la empieza sola): un bot a 36 km/h recorre tu ruta importada (la de edificios reales, si hay), el Bosque del Lago (con la calidad elegida), la isla, el barrio y la selva; 4 s de calentamiento y 25 s de medición por mapa. Se ejecuta sin el tope de 60 fps para ver el margen real. No llama a `ride.start`: no usa dispositivos ni guarda FIT ni historial. Los datos que recibe el mundo son fijos y solo animan.
- **`ui/src/benchstats.ts`**: `summarize` (fps medios, «1 % más lentos» = 1000 / percentil 99 del fotograma, peor fotograma, fotogramas de más de 50 ms) y `verdict`. Pruebas en `benchstats.test.ts`.
- **`World.stats()`**: llamadas de dibujo y triángulos del último fotograma, tarjeta gráfica (`WEBGL_debug_renderer_info`) y resolución.
- **Puente `bench.save`**: guarda el resultado en `data/pruebas/rendimiento-AAAAMMDD-HHMMSS.json`. Prueba en `tests/ICP.Tests/BenchTests.cs`.
- **`--prueba`** (o `--benchmark`) al abrir `IndoorCyclingPlatform.exe` va directo a la prueba.

## Aspecto realista (todos los mapas)
- **Qué mapas**: todos, los del catálogo y los importados, según su tema. En `world.ts`, `scenery` decide qué hay en cada tema; con edificios de OpenStreetMap se añade además la ciudad, sea cual sea el tema. `lake: [s0, s1]` (en `route.ts`) es el tramo que cruza el lago por el puente; `world.ts` hace el hueco en el terreno y quita ahí el asfalto. Con calidad ligera, cada mapa se ve con el estilo de bloques de siempre.
- **`AIR`** (en `realista.ts`): una fila por tema con cielo, neblina, luz, las dos o tres texturas del suelo y la de la orilla. Para cambiar el ambiente de un mapa se empieza por ahí.
- **Costa** (`isla`, solo circuitos propios): la ladera baja a una playa y sigue bajo el agua. El mar usa la misma cuadrícula que el fondo, así que sabe lo hondo que es en cada punto: turquesa y espuma en la orilla, azul mar adentro. Una ruta importada con este tema no lleva mar, porque no se sabe dónde está.
- **`ui/src/world/lugares.ts`**: sitios de cada mapa, de diseño propio: casas con jardín, garaje y cerca (cinco modelos, con versión lejana) y tanque de agua en el barrio; faro en la costa; pirámide escalonada, estelas y columnas en la selva; mesetas y agujas en el desierto; ciervos y setas en el bosque. `onLot` dice qué parte del terreno está construida, para que no crezca pasto ni árboles encima. Prueba en `lugares.test.ts`.
- **`ui/src/world/quality.ts`**: tipo de calidad (`localStorage`, `icp.quality`: `alta` es el Modo realista y `ligera`, el Modo rendimiento). `askQuality` lo pregunta la primera vez que se abre la app, con una foto de cada modo (`ui/public/img`), y luego se cambia en Perfil → Gráficos; con `--prueba` no pregunta. Aquí está también `frameGate`, el tope de 60 fps de todos los mapas. Prueba en `quality.test.ts`.
- **`ui/src/world/realista.ts`**: no depende del mapa. `createKit` carga texturas y crea materiales (superficies con relieve, hojas que dejan pasar la luz, viento). `createFinish` dibuja la escena en HDR y la compone con oclusión ambiental (GTAO a media resolución), resplandor y rayos de sol en la neblina, halo suave, tono y viñeta.
- **`ui/src/world/bosque.ts`**: plantas de cuatro climas (`flora`: templado, costa, desierto y selva; el barrio usa el templado con jardines), con versión cercana y lejana de cada árbol, sotobosque, pasto, casas de entramado (tejas sueltas, porche, mirador, chimenea con humo), puente y lago (`Water` de three.js). Cuántas plantas hay en cada sitio (`wild`), cuántos abetos (`firShare`) y dónde no hay pasto (`paved`) lo decide `world.ts`; el puente y el agua solo salen si el mapa tiene lago, y las cabañas, donde diga `homes`. Se siembra por celdas de 50 m según te acercas, siempre igual para el mismo mapa; cada 6 m se rellenan las mallas instanciadas con lo que rodea a la cámara. El pasto va en tramos de 12 m que se resiembran por delante, uno por fotograma como mucho.
- **`ui/src/world/ciudad.ts`**: los edificios reales de OpenStreetMap con fachada genérica (revoque pintado, ladrillo o concreto; ventanas con cortinas, rejas, balcones, zaguanes, locales con cortina o toldo, pretil, tinacos), postes con cables, farolas y autos. Solo la planta y la altura son reales: colores, puertas y rótulos se inventan. Las paredes pegadas a un vecino van lisas, y los edificios que pisaría la calzada (el cierre recto de un circuito importado) no se dibujan. El relieve se pone solo en las fachadas a menos de 42 m de la carretera; más lejos, la ventana es una imagen.
- **Por trozos**: `stream` (en `realista.ts`) crea el suelo (112 m) y la ciudad (120 m) que tienes a la vista (hasta donde llega la neblina, 330 m como mínimo; la ciudad, 400 m), uno por fotograma, y borra los que dejas atrás. Así una ruta de 72 km carga en ~1 s y el detalle no depende de lo larga que sea.
- **Que nada aparezca de golpe**: `kit.fade` (en `realista.ts`) hace que cada planta entre punteada según la distancia, y las copas, hoja por hoja; el modelo lejano se queda hasta que el cercano está entero (cambio entre 52 y 95 m), y los dos salen de la misma tirada para tener la misma silueta. Los árboles llegan a 420 m (560 en la costa) y el pasto a 156 m, en dos siembras. La sombra usa `SunLight` de three.js, con dos tramos hasta 180 m: en el nítido dan sombra los modelos cercanos y en el otro los sencillos (`onBeforeShadow`); los ciclistas, a menos de 80 m. En modo rendimiento la sombra llega a unos 77 m por delante.
- **Calles repetidas**: `mergePasses` (`route.ts`) junta las pasadas por la misma calle, que el GPS separa unos metros, y dibuja una sola. No cambia la distancia ni la pendiente. Solo en el aspecto realista. Prueba en `route.test.ts`.
- **Ciudad o campo**: un tramo es ciudad si hay al menos tres edificios en la celda; ahí van banqueta, postes y raya discontinua. Fuera, raya doble continua, hojarasca y bosque, con más abetos cuanto más alto.
- **Texturas**: `ui/public/tex` (WebP, ~10 MB), de Poly Haven (CC0), salvo las hojas de palma y plátano y la piel de cactus, dibujadas por código. `tools/texturas-bosque.py` hace las que falten. `DevServer` sirve `.webp`.
- **`rider.ts`**: el ciclista sigue siendo de bloques, ahora redondeados, con bolsillos, guantes, calcetines, casco ventilado, manillar de carretera, cadena, bidones y luz trasera. Las piezas fijas se unen por color, así que el detalle no suma llamadas de dibujo. Se ve en todos los mapas.
- **Alternativas**: modelos de árboles de Poly Haven (40-950 MB cada uno, demasiado para la app) o bibliotecas de posprocesado (otra dependencia; three.js ya trae GTAO). Hojas y corteza vienen de esas texturas y la forma se genera en código.

## App de Android (`src/ICP.Mobile`)
- Carcasa .NET MAUI de cinco archivos. La interfaz (`ui/dist`) y el núcleo (`ICP.Host`) son los mismos de Windows, sin copias.
  - `PhoneApp.cs`: ventana web (`HybridWebView`), puente, pantalla encendida durante la actividad, pantalla completa, «Atrás», enlaces externos y claves cifradas (`PhoneSecrets`, Keystore). El núcleo vive en la aplicación, no en la ventana, porque Android puede destruir la ventana.
  - `PhoneBle.cs`: `IBleRadio` e `IGattLink` con Plugin.BLE 3.3.0 (Apache-2.0). Se eligió frente a Shiny.BluetoothLE, cuya versión actual ya exige .NET 11, y frente a escribirlo dos veces (Android e iOS). El permiso se pide al usar el Bluetooth, no al abrir la app.
  - `Platforms/Android/PhoneAnt.cs`: ANT+ del teléfono (apartado siguiente).
  - `Platforms/Android`: permisos y lo que la ventana web de MAUI no atiende (elegir archivos y preguntas de confirmación).
- **`bridge.ts`** reconoce el teléfono por la dirección `0.0.0.1`, desde la que MAUI sirve la interfaz (`bridge.phone`). En el teléfono no salen la clave de ANT+ ni las rutas de carpetas, y el FIT se saca con «Compartir FIT».
- **Compilar**: `tools\publicar-android.cmd` → `publicado\android\IndoorCyclingPlatform.apk`. No está en `ICP.slnx`, para que la app de Windows se compile sin estas herramientas. Hacen falta, en `D:\Android-dev` (o donde diga `ANDROID_DEV`):
  - `dotnet`: SDK de .NET 10 en zip, con `dotnet workload install maui-android`;
  - `jdk`: Microsoft OpenJDK 21;
  - `sdk`: Android SDK con `platforms/android-36`, `build-tools/36.0.0` y `platform-tools` (y `emulator` con una imagen de sistema, para probar sin aparato).
  - `src\ICP.Mobile\libs\antpluginlib_3-9-0.aar`: biblioteca oficial de ANT+. Es de código cerrado y git la ignora. Se descarga de [ANT-Android-SDKs](https://github.com/ant-wireless/ANT-Android-SDKs/tree/0e8cea714a231fb9565170d4ed01eafa868f9798/ANT%2B_Android_SDK/API) (353 869 bytes, SHA-256 `ba0ead4f393209ca5742738fde058672f4cfe3fd1a6553f12022076d8c279559`).
- **Firma**: `config\android.keystore`, que git ignora. Android solo actualiza la app si la firma es la misma: hay que guardar ese archivo.
- **Límites**: al minimizarla sigue contando, pero Android puede pararla sin avisar; mientras se pedalea debe estar a la vista. Si la cierra, se recupera la copia del último minuto.

### ANT+ en el teléfono
- **Requisitos**: un teléfono con chip ANT+ y dos apps gratuitas de Google Play, [ANT Radio Service](https://play.google.com/store/apps/details?id=com.dsi.ant.service.socket) y [ANT+ Plugins Service](https://play.google.com/store/apps/details?id=com.dsi.ant.plugins.antplus) (algunos teléfonos ya las traen). Sin ANT+, la app funciona igual por Bluetooth; Dispositivos dice qué falta.
- **Alternativas comparadas**:

| Opción | A favor | En contra |
|---|---|---|
| **Biblioteca oficial ANT+ Plugins** (elegida) | No necesita nuestra clave de red; busca, lee pulso y potencia y controla rodillos FE-C | Código cerrado, sin cambios desde 2023; pide las dos apps de servicio |
| Canales ANT directos (`ANTLib`) | Mismo código de páginas que en el PC | La guía oficial no da acceso a la red ANT+ por esta vía |
| Llave USB con cable OTG | Reutiliza `AntStick` | Hay que llevar la llave conectada y meter la clave de red en el APK |

- **Cómo encaja**: `IAntRadio` es la radio, sea la llave USB (`AntRadio`) o el teléfono (`PhoneAnt`). La biblioteca entrega los datos ya descifrados; `PhoneAntLink` los vuelve a poner en páginas ANT+ y los da a los mismos sensores del PC. Las órdenes al rodillo hacen el camino contrario. Así se conservan la reconexión, los reintentos y el control ERG/SIM ya probados.
- La biblioteca calla cuando un dato no cambia. `PhoneAntLink` repite el último cada segundo mientras el dispositivo sigue a la escucha, y el aviso de «piernas paradas» pone la potencia en 0.
- No se usan los logotipos de ANT+: son solo para apps certificadas.
- **Probado en el celular virtual** (Android 16): los tres estados (sin ANT+, faltan apps, sin radio), búsqueda y emparejado sin chip con reintentos, y Bluetooth en paralelo. Con datos de prueba puestos a la entrada de `PhoneAntLink`: pedaleo, 20 s de piernas paradas (0 W, sin dar la señal por perdida), corte y recuperación. **Sin probar**: recepción y control con un chip ANT+ real; el modo de emulador de ANT Radio Service se cierra solo en Android 16.

## Interfaz en tablet y celular
- **`ui/src/styles.css`**, sección «Tablet y celular»: es la misma interfaz, sin pantallas aparte. Hasta 1000 px de ancho (o 500 de alto) el menú se estrecha a iconos con nombre; hasta 640 px pasa a una barra inferior de cinco botones, y Ciclista, Conexiones y Perfil quedan en «Más» (`extra` en `NAV`, `main.ts`).
- **Actividad**: en vertical el mundo ocupa la parte de arriba (`--world-h`) y los datos van debajo; en celular horizontal, datos arriba y botones abajo. En el celular no salen NP, TSS, IF, trabajo ni medias (están en el resumen) y se ignora el tamaño de «Pantalla de entrenamiento» del perfil.
- **Dedos** (`pointer: coarse`): zonas de toque de 44 px y campos de 16 px. Sin elegir calidad, una pantalla táctil usa el Modo rendimiento (`isHd`).
- **Historial**: en celular cada actividad es una ficha; los nombres de las columnas salen de `data-label`.
