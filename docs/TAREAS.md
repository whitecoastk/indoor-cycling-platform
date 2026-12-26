# Tareas

## Completadas
- [x] Inspección del entorno de desarrollo (runtimes, GPU, radio BT, llave ANT, disco).
- [x] Estudio de los perfiles ANT+ y BLE de los aparatos y de la estructura FIT de una actividad virtual.
- [x] Identificación de tus dispositivos y de la asignación de roles actual.
- [x] Investigación pública: Thinkrider X2 Max, Magene PES P515, bibliotecas ANT.
- [x] Sondas `tools/probes/ble_scan.py` y `fit_summary.py`.
- [x] Arquitectura, riesgos y roadmap.

- [x] H5: la llave ANT se abre con libusb0 sin Zadig (AP2USB1.05, 8 canales).
- [x] Sonda ANT `ant_probe.py` (info, listen y erg).
- [x] SDK de .NET 10.0.405 instalado.

- [x] H1: el X2 Max no tiene FTMS; tiene FE-C sobre BLE y Cycling Power (FW V1.1.5).

## Pendientes · Etapa 1 (requiere hardware y tu presencia)
- [ ] Control por BLE: `fec_ble.py command` (página 49 aceptada según la página 71) con el rodillo despierto. No requiere bici.
- [x] Clave de red ANT+ guardada solo en este PC (`config/ant-network-key.txt`, fuera de Git), 19 dic 2026.
- [x] H2 (parcial): `ant_probe.py listen` oye el X2 Max (páginas 16, 25, 54, 80, 81) y la banda a la vez. Falta el PES P515 con bici.
- [ ] H3: primer ERG real (150 → 200 → 120 W) **con bici**. Pospuesta hasta que haya bici.
- [ ] Conseguir un cable alargador USB para la llave ANT (R2).

## Etapa 2 · Completadas
- [x] Solución .NET 10 (`ICP.slnx`) con 6 proyectos y 79 pruebas.
- [x] `ICP.Protocols`: FE-C (ANT+ y BLE), potencia y FC ANT+, Cycling Power y FC BLE, cadencia por biela.
- [x] `ICP.Core`: roles, métricas (3 s, 10 s, NP, IF, TSS, kcal, zonas), entrenamientos (W o % FTP, rampas, repeticiones, JSON, ZWO), ERG con power match y protección, física, sesión con autopausa y vueltas, orquestador `RideController`.
- [x] `ICP.Fit`: FIT con el SDK oficial y validación; validación cruzada con fitdecode.
- [x] Banco simulado y consola `icp simulate` / `icp validate`.
- [x] Importados y ejecutados tus `.zwo` de Zwift (FIT válido).

## Pendientes · Etapa 2 (siguiente entrega)
- [x] `ICP.Devices.Ble`: WinRT, FE-C sobre BLE para el X2 Max, Cycling Power (PES P515), FC; reconexión con reintentos (13 pruebas con conexiones falsas).
- [x] Pantalla Dispositivos: buscar, añadir, quitar, estado y datos en vivo; actividades con dispositivos reales.
- [x] Prueba con hardware (19 dic 2026), tras desenchufar el adaptador, que se había colgado:
  - la búsqueda encuentra el X2 Max y la banda H613;
  - la banda da pulso en vivo (125-146 ppm);
  - el X2 Max se conecta y envía páginas FE-C (0 W y 0 rpm, sin pedalear).
- [x] **El adaptador CSR (VID 0A12) solo mantiene una conexión BLE a la vez:** con la banda conectada el rodillo no entra, y al revés. Resuelto pasando a ANT+ como transporte principal; BLE queda de reserva.
- [ ] PES P515 por BLE: no apareció en la búsqueda; sin bici estaba dormido.
- [ ] Primer ERG real con bici (H3) desde la app.
- [x] `ICP.Devices.Ant`: llave por libusb0 (sin Zadig ni librerías), canales, búsqueda con exclusión, rodillo FE-C, potenciómetro y banda; reconexión al desenchufar la llave. 15 pruebas con una llave falsa.
- [x] ANT+ en la app: búsqueda por ANT+ y BLE a la vez (ANT+ primero), etiqueta de transporte, campo para guardar la clave si falta. Probado con tu llave: el X2 Max se conecta por ANT+ y vuelve solo al reiniciar la app.
- [ ] Probar por ANT+ la banda y el PES P515 despiertos, y el primer ERG real (H3) con bici.
- [ ] `icp ride` con hardware real y prueba de desconexión provocada.
- [ ] Validar el control por BLE (página 49 aceptada) con el rodillo despierto.
- [ ] `ICP.Storage` (SQLite).
- [ ] Subir un FIT real a Intervals.icu, Strava y Garmin Connect.
- [ ] FTMS (para otros rodillos; el X2 Max no lo tiene).

## Interfaz de escritorio · Completadas
- [x] `PRODUCT.md` y `DESIGN.md`: perfil para compartir con un amigo, modo de pantalla por perfil y HUD con la disposición habitual de las apps de rodillo.
- [x] `ICP.Host`:
  - puente JSON;
  - perfil, historial y biblioteca de entrenamientos en archivos JSON;
  - actividad en segundo plano con FIT al terminar;
  - servidor local `icp ui`.
- [x] `ICP.App`: ventana WPF con WebView2.
- [x] `ui/` (TypeScript y Vite), con pantallas de Inicio, Entrenamientos (incluida la importación de tus ZWO), Dispositivos, Historial, Perfil, HUD de entrenamiento y Resumen.
- [x] Verificado en navegador contra el núcleo real:
  - ERG que sigue los intervalos;
  - aviso de ERG en pausa;
  - autopausa;
  - recarga sin perder la gráfica;
  - terminar y descartar manteniendo pulsado;
  - FIT válido en el historial;
  - modo «pantalla lejos».

## Pendientes · Interfaz
- [ ] Editor de entrenamientos, Recorridos y Estadísticas (secciones aún no creadas: no se muestran).
- [ ] Mundo 3D en el centro del HUD (ahora hay una gráfica de potencia de 5 min).
- [ ] Revisar a ojo la ventana WPF: arranca y crea WebView2, pero no se ha capturado una imagen.
- [ ] Instalador y publicación autocontenida para el PC de tu amigo.

## Pendientes · Etapas siguientes
Ver [03-riesgos-y-roadmap.md](03-riesgos-y-roadmap.md).

## Editor de entrenamientos y app ejecutable · Completadas (20 dic 2026)
- [x] Crear, editar, copiar y borrar entrenamientos propios desde la app (pantalla Editor), sin depender de Zwift.
- [x] Bloques prediseñados: calentamiento, Z1 a Z6, sweet spot, intervalos, rampa, rodaje libre (sin ERG) y vuelta a la calma; repeticiones con varios pasos.
- [x] Objetivos en % FTP o en vatios; al cambiar de unidad se convierten con tu FTP. Vista previa con duración, TSS e IF.
- [x] Plantillas incluidas por zonas: rodaje libre, Z1 45 min, Z2 90 min, Z3 2×20, Z4 3×10, Z6 8×30 s (más las que ya había).
- [x] Validación (nombre, duraciones de 5 s a 6 h, 20–2000 W o 20–300 % FTP, máximo 6 h); al borrar o convertir un ZWO, el archivo va a workouts/papelera.
- [x] 14 pruebas nuevas (121 en total).
- [x] IndoorCyclingPlatform.exe autocontenido en publicado\ICP (no necesita .NET instalado) y acceso directo en el escritorio. Se regenera con 	ools\publicar-app.cmd.

## Pendientes · siguientes
- [ ] Probar en una actividad real un paso «Libre» (sin ERG) con el rodillo.
- [ ] Instalador (MSIX o Inno Setup) para compartir con tu amigo; mientras tanto basta copiar la carpeta publicado\ICP.

## Correcciones (20 dic 2026)
- [x] El proyecto `ICP.Fit` no estaba en Git: `*.fit` del `.gitignore` tapaba la carpeta (Windows no distingue mayúsculas). Añadido y protegido con `!src/ICP.Fit/`.
- [x] ANT+: con la llave en uso por otra app, el cierre escribía con un identificador nulo y la app se cerraba de golpe (0xC0000005). Ahora se comprueba el identificador y el cierre espera a las lecturas en curso. Comprobado con la app .exe ocupando la llave.

## Rama `mundo-3d` · Mundo 3D low poly (20 dic 2026)
- [x] Rama y carpeta aparte (`D:\Desktop\IndoorCyclingPlatform-Mundo3D`); la app principal sigue en `main` sin cambios.
- [x] Isla low poly con montaña central, mar, pinos y árboles de bloques, rocas, flores, nubes, arcos de salida y cima.
- [x] Circuito de 9,5 km con subida de 2 km (5-8 %), bajadas y repechos; perfil de altitud con tu posición y aviso de la próxima subida.
- [x] Ciclista y bici de bloques (diseño propio): pedalea con tu cadencia, las ruedas giran con tu velocidad, se pone de pie en rampas fuertes o a tope, celebra al acabar intervalos, en la cima y en cada vuelta (confeti).
- [x] 4 bots con nombre marcado «(bot)», a su propia potencia.
- [x] Paseo libre con «Seguir la ruta»: la pendiente bajo la bici se manda al rodillo (SIM, pasos de 0,5 %); desmarcado vuelven los botones manuales.
- [x] El mundo se apaga y enciende con el botón de ruta o la tecla M (se recuerda); si WebGL falla, el entrenamiento sigue sin mundo.
- [x] `.exe` propio («Indoor Cycling Platform 3D» en el escritorio) que comparte datos con la app principal (`data-dir.txt`).
- [ ] Probarlo con el rodillo real (pendiente por la ruta en SIM).
- [ ] En ERG la velocidad usa llano; valorar usar la pendiente de la ruta también en la física.
- [x] Más rutas, elegir ruta y aspecto del ciclista (hecho el 20 dic 2026, ver abajo).

### Mapas y ciclista a medida (20 dic 2026)
- [x] Pantalla «Ciclista»: colores de casco, piel, maillot, culotte (con tirantes), cuadro y llantas; vista previa 3D que gira; colores al azar; se guardan en `world.json` (no toca `profile.json`).
- [x] 6 mapas: Vuelta a la isla (montaña, 9,5 km), Costa llana (8 km), Barrio Las Acacias (llano, 6,2 km), Bosque de los Pinos (casi llano, 13,5 km), Desierto Rojo (llano, 21 km), Selva Esmeralda (ondulado, 11,3 km).
- [x] Paisaje por tema: barrio (casas con jardín, vallas, coches, farolas, aceras, torre de agua), bosque (pinos densos, frondosos, setas, troncos, helechos, cabañas, lago), desierto (dunas, mesetas, cactus, matorral, oasis), selva (palmeras, árboles gigantes, helechos, flores, templo escalonado, columnas, camino de tierra), isla (faro, palmeras en la costa).
- [x] Hitos kilométricos en todas las rutas; arco de cima solo si hay subida de verdad.
- [x] Rutas al azar por semilla (`azar:<n>`): tema, tipo y 4-26 km; misma semilla, misma ruta. Probado con 400 semillas (pendientes entre -9 y 9 %).
- [x] Selector de mapa al empezar un paseo libre o un entrenamiento (recuerda el último). En ERG el mapa es el paisaje.
- [ ] Probar los mapas nuevos con el rodillo real.
- [ ] Elegir otra ruta a mitad de actividad (ahora se elige al empezar).

### Pelotón, rebufo y liebre; barrio y bosque con vida (20 dic 2026)
- [x] Rebufo real: el mundo mide el hueco con el de delante (ahorro de CdA del 30 % a rueda pegada, ~18 % a 2 m, ~7 % a 5 m, casi nada a 15 m; +10 % por cada ciclista más en fila, tope 42 %; se pierde si vas desplazado de lado). `ride.draft` lo pasa al núcleo: sube la velocidad virtual en cualquier modo y, en SIM, va al rodillo en la página 50 de FE-C (byte de rebufo) para que se note en las piernas. En ERG el rodillo mantiene los vatios; solo cambia la velocidad.
- [x] 12 bots repartidos según tu FTP (grupeta tranquila delante, grupo rápido que te alcanza, sueltos), con rebufo entre ellos, carriles para adelantar y quedarse a rueda; se ocultan si pasan entre la cámara y tú.
- [x] Liebre (selector en la barra del HUD, 1,5-4,5 W/kg sobre tu peso): ritmo fijo, no chupa rueda; afloja un 7 % si te quedas entre 8 y 120 m detrás. Chips «Rebufo −x % · a rueda de …» y «Liebre a x m».
- [x] Barrio: casas de dos plantas en dos filas a cada lado, vallas en la acera, coches en la entrada, árboles de alineación de 10-14 m, farolas de 6,5 m, gente paseando (algunos con perro) y coches que vienen de frente por el otro carril.
- [x] Bosque: pinos de 14-26 m pegados al asfalto, frondosos más grandes, matorral y ciervos. En todos los mapas: aficionados que animan al pasar en la salida, en cada km y en la cima, y bandadas de pájaros.
- [ ] Probar el rebufo en SIM con el rodillo real (que el Thinkrider aplique el byte de rebufo de la página 50).
- [ ] Bots que suben y bajan de verdad con la pendiente del rodillo del usuario (ahora usan su propia física).

### Subida automática a Intervals.icu y Strava (20 dic 2026)
- [x] Intervals.icu: Athlete ID + API Key (Settings → Developer Settings). Se comprueba la clave antes de guardarla (`GET /api/v1/athlete/{id}`) y cada FIT se sube al terminar (`POST /api/v1/athlete/{id}/activities`, campo `file`, con nombre y `external_id`). 201 = creada; 200 = ya estaba (Intervals deduplica por hash).
- [x] Strava, vía oficial: aplicación propia del usuario en strava.com/settings/api (desde junio de 2026 exige suscripción), autorización OAuth en el navegador con vuelta a `http://127.0.0.1:<puerto>/strava`, permiso `activity:write`, renovación del token, subida con `data_type=fit` y `trainer=1`, espera al procesado y detección de duplicados.
- [x] Strava sin suscripción: botón «Strava a mano» que abre strava.com/upload/select y muestra el FIT seleccionado en el Explorador.
- [x] Claves y tokens cifrados con DPAPI (usuario de Windows) en `<datos>/secrets/`; nunca en JSON, repositorio ni registros. `sync.json` (conexiones) y `uploads.json` (estado por actividad) separados del historial.
- [x] Cola en segundo plano: no retrasa el resumen; reintenta fallos de red/429/5xx con espera creciente (hasta 8 intentos) y retoma lo pendiente al abrir la app. Las actividades simuladas no se suben salvo que se active en Conexiones.
- [x] Pantalla Conexiones; estado y botones «Subir/Reintentar» en Historial y Resumen.
- [ ] Probar con las cuentas reales del usuario (las pruebas usan un servidor HTTP falso; nunca se ha llamado a los servicios reales).
- [ ] Llevar la subida a la app principal (rama `main`).
- [ ] Garmin Connect: sin API de subida para particulares; queda a mano (o vía la sincronización Garmin → Strava del propio usuario).

### Rutas reales desde GPX/FIT (20 dic 2026)
- [x] Importar un recorrido GPX (trkpt/rtept con altitud) o FIT (actividad o curso con posiciones) desde el selector de mapa. Cualquier usuario, cualquier ruta (Strava, Komoot, Garmin, RideWithGPS…).
- [x] Trazado, distancia y pendientes reales: se proyecta a metros, se remuestrea cada 10 m y se suaviza la altitud (mediana + media de ~90 m, pendiente limitada a ±20 %), así el ruido del GPS no llega al rodillo.
- [x] Circuito si el final está a < 150 m de la salida; si no, ida y vuelta con giro de 180° en cada extremo (arco «GIRO · VUELTA»). La vuelta usa la misma calzada por el otro carril.
- [x] Paisaje elegido por el usuario (un GPX no dice cómo es el lugar); se propone bosque si hay ≥ 15 m de desnivel por km y barrio si no. Se cambia o se borra desde la tarjeta de la ruta.
- [x] Terreno que sigue la altitud real de la carretera, sin mar; más densidad de paisaje en rutas largas; búsqueda de la carretera más cercana que escala con decenas de miles de muestras.
- [x] GPX mal etiquetados (Latin-1 con cabecera UTF-8) se leen igual; DTD y entidades externas prohibidas.
- [ ] Calles y edificios reales (OpenStreetMap): requiere descargar datos del mapa y su atribución (ODbL); mucho más trabajo.
- [ ] Densidad del aire según la altitud real (en Ciudad de México, ~6-7 % más velocidad en llano), opcional.
- [ ] Probar con recorridos reales del usuario.

### Idiomas de la interfaz (20 dic 2026)
- [x] Siete idiomas: español (México), inglés, francés, alemán, portugués (Brasil), chino simplificado e hindi. «Indio» se interpretó como hindi y «chino» como chino simplificado.
- [x] La primera vez se usa el idioma de Windows (si no está, español); se cambia en Perfil › Idioma y la app se recarga (la actividad en curso sigue en el núcleo).
- [x] Cifras y fechas con el formato del idioma (es-MX usa punto decimal, como en México).
- [x] Español de origen ajustado a México (rines, laptop, autos estacionados, presionar).
- [x] Los entrenamientos incluidos, los terrenos, los transportes, los aparatos simulados y los avisos de la llave ANT+ y del Bluetooth también se traducen al mostrarse.
- [x] Fuentes de respaldo para chino (Microsoft YaHei UI) e hindi (Nirmala UI); Barlow solo cubre el alfabeto latino.
- [x] Prueba (`npm test` en `ui/`): todas las claves traducidas en todos los idiomas, sin sobrantes, con los mismos huecos `{0}` y etiquetas HTML.
- [ ] Mensajes de error del núcleo con datos variables (p. ej. validación del editor, errores de subida) siguen en español.
- [ ] Revisión de las traducciones por hablantes nativos (sobre todo hindi y chino).
- [ ] Nombres de archivo y carpetas (papelera, activities) se quedan como están.

### Edificios reales de OpenStreetMap (20 dic 2026)
- [x] Botón «Traer edificios reales» en la tarjeta de cada ruta importada: descarga de Overpass (overpass-api.de; si está saturado, overpass.private.coffee) los edificios a 150 m del trazado. Solo se manda el trazado simplificado cada ~100 m. Se guardan en `routes/ruta-xxxxxxxx.osm.json`; luego no hace falta internet.
- [x] Planta real proyectada como la ruta; altura de `height`, de `building:levels` × 3 m o según el tipo (sin datos: 4.5-9 m, fija por edificio). Se quitan los que quedan a menos de 7 m del eje (desvío del GPS).
- [x] Mundo: fachadas con ventanas (textura que se repite cada 3 m), azoteas planas, colores de la Ciudad de México; mallas por zonas de 400 m. Donde hay ciudad no se siembra vegetación ni casas inventadas; aceras y farolas solo en esos tramos. Fuera de la ciudad sigue el paisaje del tema.
- [x] Atribución «© OpenStreetMap contributors» en pantalla mientras se usan (lo pide la licencia ODbL).
- [x] Un recorrido de más de 10 km que acaba cerca de la salida (≤ 5 % de la distancia y ≤ 3 km) se cierra como circuito con un tramo recto, en vez de ida y vuelta.
- [x] Probado con una ruta real de 72 km en la Ciudad de México: 1,580 edificios en 40 s.
- [ ] Sin calles laterales de OSM; los huecos (patios) de los multipolígonos no se recortan.
- [ ] El tramo recto que cierra el circuito no sigue calles reales.
- [ ] Medir los fps en un equipo real con una ruta de ciudad grande (el panel de pruebas limita la animación).

### Prueba de rendimiento con bot (20 dic 2026)
- [x] Pantalla «Prueba de rendimiento» (desde Inicio): un ciclista automático recorre tu ruta con edificios reales, la isla, el barrio y la selva, y mide fps medios, 1 % más lentos, peor fotograma y triángulos. No usa el rodillo ni guarda actividad.
- [x] Resultado guardado en `data/pruebas/`; `IndoorCyclingPlatform.exe --prueba` la lanza sola.

### Parques y agua de OpenStreetMap (20 dic 2026)
- [x] La misma descarga trae, a 250 m de la ruta, parques, jardines, canchas, bosques, panteones, lagos, presas y ríos o canales a cielo abierto (los entubados no). También los multipolígonos (p. ej., parques grandes partidos en tramos).
- [x] Mundo: capas de color apoyadas en el terreno (más finas cerca de la carretera), agua encima de lo verde, ríos con su ancho real, pinos en los bosques y árboles salteados en parques y panteones; nunca dentro de un edificio ni sobre la calzada. El paisaje inventado del tema no se pone dentro de parques ni agua reales.
- [x] Botón «Volver a descargar» en la tarjeta de la ruta para actualizar lo ya descargado (las rutas de antes solo tenían edificios).
- [x] Si Overpass está saturado o un servidor contesta con una página de error, se prueba el otro y se reintenta con espera (0, 8 y 25 s).

### Preparación para GitHub (20 dic 2026)
- [x] `tools/revisar-publicacion.ps1`: clave ANT+, datos personales, contenido de otras apps y archivos grandes.
- [x] `docs/PUBLICAR.md`: qué historia subir, quién firma, cómo subir y qué se cuida con Zwift/ZWO, ANT+, FIT y OSM.
- [x] `docs/01-investigacion.md` en versión pública; números de serie y direcciones de tus aparatos cambiados por ficticios en pruebas y documentos; nombres de prueba neutros.
- [x] Publicado en github.com/whitecoastk/indoor-cycling-platform con historia nueva de un solo commit, firmado con el correo privado de GitHub.
- [x] Clave ANT+ dentro del exe publicado (`-p:EmbedAntKey=true` en `tools/publicar-app.cmd`, solo si existe `config/ant-network-key.txt`); la que guarde el usuario tiene prioridad. El código fuente nunca la contiene. Probado: el recurso y la clave están en el exe.
- [x] Release v0.3.0 en GitHub: zip con el exe (con clave ANT+), la interfaz, LICENSE y NOTICE; sin `data-dir.txt` ni datos personales. Probado en una carpeta limpia fuera del repo: ANT+ disponible sin pegar clave.
- [x] Donaciones: PayPal en `.github/FUNDING.yml` (botón «Sponsor»), insignia en el README y enlace «Apoyar el proyecto» en la barra lateral de la app (7 idiomas). Los enlaces externos se abren en el navegador del sistema, solo http/https. Versión 0.3.1.


### Gráficos semirrealistas · Bosque del Lago (26 dic 2026)
- [x] Mapa nuevo de 6,8 km, ondulado (40 m de desnivel): aldea de casas de madera en la salida, puente de tablas sobre el lago a los 430 m y otro grupo de casas a media vuelta. Diseño propio.
- [x] Luz cálida baja con sombras de más alcance, oclusión ambiental, neblina iluminada y rayos de sol; suelo, asfalto, corteza, tejas y madera con relieve (texturas CC0 de Poly Haven).
- [x] Árboles con hojas, helechos, arbustos, flores, rocas, juncos, nenúfares y pasto que se mueve con el viento.
- [x] Ciclista y bici con más detalle en todos los mapas (sigue siendo de bloques).
- [x] Perfil → Gráficos: Alta o Ligera. En Ligera se ve el estilo de bloques, con el mismo lago y puente.
- [x] Tope de 60 fps en todos los mapas (la prueba de rendimiento mide sin tope).
- [x] Medido en la app (RX 7800 XT, 1424×821, sin tope): 118 fps de media, 62 en el 1 % más lento, peor fotograma 16,6 ms y ninguno largo. Santuario sigue en 129 (lo que da la pantalla, 125 Hz).
- [x] El usuario lo probó y pidió seguir con Santuario.

### Gráficos semirrealistas · Santuario y rutas de ciudad importadas (26 dic 2026)
- [x] Edificios de OpenStreetMap con fachada genérica (planta y altura reales; colores, puertas y rótulos inventados), banquetas, postes con cables, farolas, jacarandas y autos.
- [x] Parques, bosque y agua de OpenStreetMap con el pasto y los árboles del Bosque del Lago; en la sierra, más abetos cuanto más alto y laderas con más relieve.
- [x] Las pasadas repetidas por una misma calle se dibujan como una sola (la distancia y la pendiente no cambian).
- [x] El mapa se crea por trozos alrededor del ciclista: los 72 km cargan en ~1 s y la memoria no crece al avanzar.
- [x] Medido en la app (RX 7800 XT, 1424×821, sin tope, primeros 250 m de ciudad): 123 fps de media, 62 en el 1 % más lento, peor fotograma 16,2 ms y ninguno largo. Bosque del Lago: 113 de media y peor fotograma 23,5 ms (antes 118 y 16,6), porque ahora siembra las plantas sobre la marcha.
- [x] El usuario lo probó («todo se ve bien») y pidió seguir con los demás mapas.
- [ ] Barandales en las curvas de montaña (opcional).

### Gráficos semirrealistas · los demás mapas (26 dic 2026)
- [x] Vuelta a la isla y Costa llana: playa y mar con espuma y color según la profundidad, palmeras, faro, y más abetos cuanto más alto.
- [x] Barrio Las Acacias: casas con jardín, garaje, cerca o seto, autos en las entradas, banquetas, árboles, postes con cables y tanque de agua.
- [x] Bosque de los Pinos: pinar con cabañas, ciervos y setas (también en el Bosque del Lago).
- [x] Desierto Rojo: arena con ondas, mesetas y agujas de roca, saguaros, nopales, agaves y oasis.
- [x] Selva Esmeralda: camino de tierra con rodadas, árboles con lianas, plataneros, palmas, ruinas y pirámide en la cima.
- [x] Las rutas importadas toman el aspecto de su tema, con o sin edificios de OpenStreetMap.
- [x] La calidad Ligera no cambia: comparada píxel a píxel con la versión anterior en diez vistas de los siete mapas y Santuario, 0 % de diferencia.
- [x] La prueba de rendimiento recorre todos los mapas (12 s cada uno; antes, 25 s en cuatro).
- [x] Medido en la app (RX 7800 XT, 1424×821, sin tope): de 142 a 164 fps de media en todos salvo la selva (89); el fotograma más lento, 24,7 ms. Segunda pasada con un juego ocupando el 72 % de la gráfica: de 75 a 138 fps.
- [ ] Repetir la medición de la selva sin otro juego abierto: no se sabe si los 89 fps son del mapa o del juego.
- [x] El usuario los probó («se ven bien»).

### Gráficos semirrealistas · pendiente
- [x] La primera vez que se abre, la app pregunta el tipo de calidad: Modo rendimiento o Modo realista (antes, Ligera y Alta). Se cambia en Perfil → Gráficos.
- [ ] Medir los dos modos en un equipo modesto.

### Android y iOS (26 dic 2026)
- [x] Comparadas las alternativas y elegida .NET MAUI con la misma interfaz (`docs/02-arquitectura.md`, apartado 11).
- [x] El núcleo compila sin Windows (`net10.0`).
- [x] Interfaz para celular y tablet, en vertical y en horizontal. Revisada en el navegador a 360×640, 390×844, 844×390, 768×1024, 820×1180, 1024×768 y 1180×820; falta verla en un aparato real.
- [x] Arreglado: en paseo libre, al empezar no salía «Seguir la ruta» y los botones de pendiente se veían aunque mandara el mapa (también en PC).
- [x] Arreglado: los cuadritos de color de las zonas en Perfil salían enormes (también en PC).
- [x] Proyecto Android (`src/ICP.Mobile`, `tools\publicar-android.cmd`): ventana con la interfaz, puente, Bluetooth, permisos, claves cifradas, pantalla encendida y pantalla completa.
- [x] Probado en un celular virtual (Android 16): permiso de Bluetooth y búsqueda sin aparatos, actividad simulada con mapa 3D, giro de la pantalla, «Atrás», importar y borrar un GPX, «Compartir FIT», enlaces externos, y cerrar la app a la fuerza a media actividad (se recuperó hasta el último minuto).
- [x] Al empezar, los datos salen al instante y el mapa 3D después (en el celular virtual el inicio se quedaba congelado más de 7 s). Construir el mapa tarda la mitad (1.3 → 0.6 s en el PC): las piezas de los ciclistas se calculan una sola vez.
- [x] Celular vertical: el mapa ocupa menos alto para que los datos no tapen al ciclista.
- [x] Probada en el celular del usuario (26 dic 2026): el X2 Max y la banda se conectan por Bluetooth.
- [ ] Probar en el celular el P515 por Bluetooth.
- [x] ANT+ en el celular, además de Bluetooth, con la biblioteca oficial de ANT+ (`docs/05-modulos.md`).
- [ ] Probar el ANT+ del celular con el X2 Max, el P515 y la banda: en el emulador no hay radio ANT+.
- [ ] Medir los fps del Modo rendimiento en celular y tablet.
- [x] Textos que dicen «este PC» o «tu usuario de Windows», adaptados en el celular.
- [ ] Actividad con la app en segundo plano (servicio de Android con aviso fijo). Hoy sigue contando al minimizarla (probado 40 s), pero Android puede pararla sin avisar.
- [ ] Proyecto iOS: necesita una Mac con Xcode (o compilar en GitHub Actions) y un iPhone o iPad.
- [x] En el resumen, «vuelta/vueltas» sale en el idioma elegido, igual que los avisos durante la actividad.

### HUD despejado y mapa sin saltos (26 dic 2026)
- [x] Con el mapa 3D, los datos van a los bordes y el centro queda libre: en 1920×1080 y tamaño portátil tapan el 8 % de la pantalla.
- [x] Pausar, Vuelta, Terminar, los iconos, la liebre, los datos secundarios y el cursor se ocultan a los 3 s sin mover el mouse ni tocar.
- [x] Árboles, plantas, pasto y sombras llegan más lejos y entran poco a poco. Con una RX 7800 XT a 1920×1080, sin tope: Santuario 106 → 108 y 156 → 132 fps, lago 224 → 191 y 172 → 147, selva 111 → 99, desierto 204 → 184.
- [x] Al salir de la actividad se quita la pantalla completa (antes la app se quedaba así, sin poder moverla).
- [x] El crédito de OpenStreetMap ya no queda tapado por los botones en vertical.
- [ ] Medir el Modo realista en una laptop con gráfica dedicada: ahora pide hasta un 15 % más.

### Revisión del código (26 dic 2026)
- [x] La actividad en curso se guarda cada minuto y se recupera si la app muere; cerrar la ventana a medias también la guarda, y si guardar falla se puede reintentar. Probado matando el proceso a los 300 s: se recuperó entera.
- [x] Un error inesperado ya no cierra la app: se avisa y la grabación sigue.
- [x] Un entrenamiento hecho a mano con errores ya no deja la app sin cargar; sale en la lista de errores.
- [x] Un archivo de datos dañado se aparta (`….dañado-fecha`) en vez de sobrescribirse.
- [x] Lecturas y escrituras simultáneas desde varios sensores, sin choques entre hilos.
- [x] Un clic en «Subir» manda una sola subida (antes, una por cada visita al historial).
- [x] Salir de la pantalla de actividad quita el rebufo (antes se quedaba activo y daba velocidad de más).
- [x] Las subidas siguen aunque una falle, y reintentar a mano empieza la cuenta de nuevo.
- [x] El servidor de desarrollo solo acepta páginas locales.
- [x] Lógica de órdenes FE-C compartida entre ANT+ y Bluetooth; código sin uso retirado.
- [ ] Decidir: si el potenciómetro guardado no está conectado, ¿usar la potencia del rodillo? Hoy la actividad queda sin potencia.
- [ ] El editor pierde los cambios sin guardar al salir por el menú.
- [ ] Los errores que manda el núcleo (p. ej. «Ninguno de tus dispositivos está conectado…»), los de cada dispositivo y los nombres de los colores salen siempre en español.
