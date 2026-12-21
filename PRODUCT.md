# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Decidido en `docs/02-arquitectura.md`: .NET 10 (núcleo y dispositivos) con una ventana WPF que aloja WebView2. La interfaz es TypeScript con Vite, sin framework de componentes. En desarrollo, el mismo contrato de mensajes funciona por WebSocket local.

## Users

- **Usuario principal:** el propio autor. Entrena a diario en casa con un Thinkrider X2 Max, un potenciómetro Magene PES P515 y una banda de pulso.
- **Usuario secundario confirmado:** un amigo que instala la app en su PC y edita su propio perfil (nombre, FTP, peso, zonas).
- Una sola persona por instalación; no hay cuentas ni nube.

## Product Purpose

- Entrenar en rodillo sin depender de apps de pago: modo ERG real, entrenamientos estructurados, métricas (NP, IF, TSS) y exportación FIT válida para Garmin Connect, Strava e Intervals.icu.
- Éxito: sesiones de 1 a 3 horas sin interrupciones. El objetivo de potencia se cumple según el potenciómetro, y el archivo se sube sin errores.

## Positioning

- Lo controla el usuario y funciona sin conexión.
- El potenciómetro es la referencia de potencia y el rodillo solo pone la resistencia («power match»).
- Cada dato lleva su procedencia: lo simulado se marca siempre.

## Operating Context

- Pedaleando, con sudor, sin manos libres y mirando la pantalla de reojo.
- La distancia a la pantalla cambia según quién use la app y en qué equipo:
  - monitor cercano (hasta 1 m);
  - PC o TV lejos (2–3 m);
  - portátil sobre la bici.
- La interfaz debe permitir elegir este modo de pantalla por perfil.
- Antes y después de entrenar se usa con ratón y teclado: elegir entrenamiento, revisar sensores, ver el historial.

## Capabilities and Constraints

**Hecho:**
- protocolos FE-C y de sensores;
- métricas;
- entrenamientos (vatios o %FTP, importación de ZWO);
- ERG con power match;
- FIT validado;
- banco de sensores simulado.

**Pendiente:**
- adaptadores reales BLE y ANT+;
- mundos 3D;
- SQLite;
- editor de entrenamientos;
- estadísticas.

**Restricciones:**
- Prohibido simular o fingir funciones no implementadas.
- Sin ventanas emergentes durante el entrenamiento.
- No copiar recursos, logotipos, arte ni mundos de Zwift.
- Idioma: español. Unidades: métricas.

## Brand Commitments

- Nombre provisional: «Indoor Cycling Platform».
- **La interfaz de entrenamiento usa la disposición habitual de las apps de rodillo**, que el usuario ya conoce («if it ain't broken don't fix it»): cifras clave en las esquinas superiores, perfil del entrenamiento en la franja inferior y el recorrido al centro. La identidad es propia: paleta, tipografía, iconos y mundos propios, sin logotipos ni recursos de otras apps.

## Evidence on Hand

- Los entrenamientos `.zwo` que el usuario ya tenga (la app los importa; no incluye entrenamientos de terceros).
- No hay capturas, testimonios ni datos de terceros: no inventarlos.

## Product Principles

1. **El entrenamiento manda sobre los gráficos:** primero la potencia, el objetivo y el tiempo; la decoración, después.
2. **La verdad del dato:** «sin dato» nunca se muestra como 0, y lo simulado siempre está a la vista.
3. **Cero interrupciones al pedalear:** los avisos van en el HUD y ninguna acción destructiva depende de un clic accidental.
4. **Familiar antes que novedoso** en la pantalla de entrenamiento.

## Accessibility & Inclusion

Las cifras deben leerse a 2–3 m con la vista cansada por el esfuerzo: escala del HUD por perfil y contraste alto. Todo debe poder hacerse con teclado.
