---
version: 1
slug: "ui-index-html"
primary_target: "ui/index.html"
related_targets: []
---

Scope: aplicación de escritorio completa (ui/): shell (Inicio, Entrenamientos, Dispositivos, Historial, Perfil) y pantalla de entrenamiento en curso (HUD). Modo: Operate.

Audiencia y tarea: ciclista que entrena 1–3 h en casa. Antes de pedalear elige el entrenamiento y comprueba los sensores; durante el entrenamiento lee la potencia frente al objetivo y el tiempo del intervalo de reojo; al acabar guarda el FIT.

Restricciones: sin ventanas emergentes al pedalear; lo simulado siempre etiquetado; no fingir funciones pendientes (BLE/ANT reales, mundo 3D); escala del HUD por perfil (cerca / lejos / portátil).

## Direction contract

THESIS: la pantalla de entrenamiento sigue la disposición habitual de las apps de rodillo, porque el usuario la fijó («if it ain't broken»): potencia arriba a la izquierda, crono y distancia arriba en el centro, intervalo y objetivo arriba a la derecha, y el perfil del entrenamiento a lo ancho abajo. Rechaza el panel de control lleno de tarjetas iguales.

OWN-WORLD: la señalética de carretera y de los dorsales de carrera.
- Fondo asfalto azul-noche, con paneles translúcidos de tinta.
- Cifras en Barlow Semi Condensed, de trazo seco y tabulares.
- Zonas de potencia con sus colores estándar como único color fuerte.
- Acento propio: «amarillo de línea de carretera» para la selección y la marca, nunca el color de marca de otra app.

STORY: el ciclista ve al instante si va en objetivo, cuánto le queda y qué viene después. En el shell, elige y arranca en dos clics.

FIRST VIEWPORT: en el HUD, los paneles de las esquinas superiores llevan las cifras grandes y la franja inferior, de 22 % de alto, muestra los bloques por zona con un cursor y la traza real encima. El centro muestra un gráfico grande de la potencia de los últimos minutos hasta que existan los mundos. La acción principal está abajo a la derecha: pausar; terminar exige mantener pulsado.

Signature move: la «regla de objetivo» bajo la potencia, una banda de ±10 % con una aguja que muestra la desviación en vivo.

FORM: disposición HUD habitual de las apps de rodillo, fijada por el usuario. seed: none (pinned) — «if it ain't broken don't fix it».

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
