# 03 · Riesgos técnicos y roadmap

## Riesgos

| # | Riesgo | Prob. | Impacto | Mitigación |
|---|---|---|---|---|
| R1 | **Confirmado por H1:** el X2 Max no tiene FTMS, pero sí **FE-C sobre BLE** | — | Bajo | Un codificador FE-C común con dos transportes (ANT+ y BLE). FTMS queda para otros rodillos |
| R1b | Conexión BLE inestable: 1 de cada 2 intentos agota el tiempo a −85 dBm con el adaptador CSR; el rodillo deja de anunciarse en reposo | Alta | Alto | Reintentos con espera creciente; acercar el PC o el adaptador; ANT+ como transporte alternativo; considerar un adaptador BT 5.x |
| R2 | **Recepción ANT+ deficiente:** 11 225 «Rx Fail» y 565 órdenes fallidas en una sola sesión real | Alta | Alto | Cable alargador USB con la llave cerca del rodillo; mensajes *acknowledged* con reintentos; reenvío del objetivo cada 2 s; indicador de calidad de señal |
| R3 | **Clave de red ANT+:** necesaria solo para el transporte ANT+. Garmin la distribuye bajo licencia a los *ANT+ Adopters* (registro gratuito). No se debe publicar en el repositorio. Tras H1 deja de bloquear: el rodillo, el PES P515 y la banda Magene también funcionan por BLE | Segura | Medio | Te registras en thisisant.com y la guardas en un archivo local fuera de git (`config/ant-network-key.txt`). La app la pide si falta |
| R4 | **Uso exclusivo de la llave ANT:** Zwift, Garmin Express y nuestra app no pueden usarla a la vez | Segura | Bajo | Detectar «dispositivo ocupado» y mostrar qué programa cerrar |
| R5 | ~~Licencia y redistribución de `ANT_DLL`~~ **Resuelto por H5:** el protocolo serie ANT funciona directamente sobre libusb0 (`libusb0.dll` ya instalada), así que no necesitamos `ANT_DLL` | — | — | `ICP.Devices.Ant` implementará el protocolo serie ANT (unos 15 mensajes) llamando a `libusb0.dll` por P/Invoke |
| R6 | Radio Bluetooth CSR genérica (VID 0A12) poco estable con 3 conexiones BLE simultáneas | Media | Medio | Combinar transportes: rodillo y potenciómetro por ANT+, banda por BLE o ANT+. Si falla, un adaptador BT 5.x de Intel o Realtek |
| R7 | Oscilación del **power match** (bucle de la app encima del bucle ERG del rodillo) | Media | Medio | Corrección lenta y limitada (±15 %); pruebas con el ciclista; opción para desactivarla |
| R8 | Garmin Connect o Strava rechazan algún FIT (fabricante *development*, campos de desarrollador) | Baja | Alto | Estructura FIT estándar de actividad virtual; pruebas reales de subida antes de dar el módulo por terminado |
| R9 | La espiral de ERG a baja cadencia (resistencia máxima, rueda bloqueada) | Media | Medio | Suspender ERG por debajo de 40 rpm (§5.2 de arquitectura) |
| R10 | Alcance enorme (9 fases) | Alta | Alto | Etapas con criterios de salida verificables; el 3D no empieza hasta que el entrenamiento sea fiable |
| R11 | Instalar el SDK de .NET 10 en C: (unos 800 MB) | Baja | Bajo | C: tiene 89,7 GB libres. Hay que instalarlo con tu permiso |

## Roadmap por etapas

Cada etapa termina con **pruebas reales**, no con algo que solo aparece en pantalla.

### Etapa 0 · Investigación (esta entrega) ✅
Documentos 01 a 04 y sondas `tools/probes`.

### Etapa 1 · Pruebas técnicas con hardware (requiere tu presencia y el rodillo encendido)
- H1: árbol GATT del X2 Max (¿FTMS?).
- H5: abrir la llave ANT con el controlador actual; recibir FE-C 10001, PWR 20002 y HR 30003.
- H2 y H4: capacidades FE-C y balance del PES P515.
- H3: **primer ERG real**: fijar 150 W y luego 200 W mientras pedaleas; medir el tiempo hasta ±5 %.
- **Salida:** un informe con lo que funciona por cada transporte. Si H5 falla, se decide entre implementar ANT propio o usar Zadig.

### Etapa 2 · Núcleo y consola de entrenamiento (Prioridad 1, sin interfaz gráfica)
- `ICP.Protocols` con pruebas por vectores de bytes (FTMS, CPS, HRS, FE-C 16/25/48/49/51/54/55/71, PWR 0x10/0x12, HR).
- `ICP.Devices.Ant`, `ICP.Devices.Ble` y `ICP.Devices.Simulated`; Device Manager con roles y reconexión.
- Motor de entrenamiento, ERG Controller con power match y Metrics Engine.
- `ICP.Fit` con validación doble; `ICP.Storage`.
- `ICP.Console ride --workout z2.json --power ant:0B:20002 --trainer ant:11:10001 --hr ant:78:30003`.
- **Salida:** completas un entrenamiento real de 20 minutos desde la consola, con cambios de intervalo automáticos en el rodillo, una desconexión provocada y recuperada, y un FIT que se sube bien a Intervals.icu, Strava y Garmin Connect.

### Etapa 3 · Aplicación de escritorio (Prioridad 1)
- `ICP.App` (WPF + WebView2) y el puente de mensajes.
- Pantallas: Inicio, Dispositivos (buscar, conectar, roles, señal, conocidos), Entrenamientos (lista y selección), Actividad en curso (HUD y gráfico) y Ajustes (FTP, peso, zonas, dificultad).
- **Salida:** la misma prueba de la etapa 2, pero desde la app.

### Etapa 4 · Prioridad 2
- Historial, detalle con gráficas, comparación, reexportar el FIT y eliminar.
- Estadísticas (semanal y mensual, curva de potencia, TSS).
- Editor visual de intervalos (vatios o % del FTP, repeticiones, gráfico) e importación ZWO/ERG/MRC; tus `.zwo` de Zwift.
- Modo SIM con recorridos de perfil 2D (pendiente → rodillo).

### Etapa 5 · Prioridad 3: mundo virtual
- Recorridos propios generados a partir de un perfil de elevación más un trazado (montaña, bosque, costa, llanura, circuito urbano, velódromo, puerto largo, pendientes variables).
- Three.js: terreno procedimental, carretera por *spline*, ciclista animado con la cadencia real y cámaras (persecución, lateral, primera persona).
- Prueba de sincronización: la distancia recorrida en el mundo coincide con la del FIT (±0,5 %).

## Requisitos de hardware y software documentados

- Llave ANT USB Stick 2 (ya la tienes) y, recomendado, un **cable alargador USB** de 1 a 2 m.
- Registro gratuito como ANT+ Adopter para obtener la clave de red y los perfiles FE-C y PWR.
- SDK de .NET 10 para desarrollar. El usuario final no lo necesita (ejecutable autocontenido).
- Cerrar Zwift y Garmin Express mientras se usa ICP con ANT+.
