# Design

Sistema visual de la interfaz (`ui/src/styles.css`). Documentado a partir de lo construido, no antes.

## Mundo

- **Inspiración:** el asfalto de noche y la señalética de carretera.
- **Pantalla de entrenamiento:** la disposición clásica de un HUD de rodillo, elegida por el usuario por ser la que ya conoce:
  - arriba a la izquierda, la potencia;
  - arriba en el centro, el tiempo, la distancia y la velocidad;
  - arriba a la derecha, el intervalo y el objetivo;
  - abajo, a lo ancho, el perfil del entrenamiento.
- **Identidad propia:** paleta, tipografía, iconos y mundos son de esta app; no se usa nada de otras apps.
- **Escena de uso:** habitación con poca luz y pantalla a 0,7–3 m. Por eso es oscura.

## Color

**Estrategia:** contenida. Los neutros tienen tinte azul noche. El color fuerte se reserva para los datos (zonas) y para la selección.

| Token | Valor | Uso |
|---|---|---|
| `--bg` | `#0e1320` | Fondo |
| `--bg-raised` | `#141b2c` | Paneles del shell |
| `--bg-sunk` | `#0a0e18` | Campos y gráficos |
| `--rail` | `#0b1120` | Barra lateral |
| `--panel` | `rgb(16 22 37 / .82)` | Paneles del HUD |
| `--ink` / `--ink-2` / `--ink-3` | `#e8ecf4` / `#b3bcce` / `#8690a5` | Texto, de principal a secundario |
| `--accent` | `#f2c230` | Amarillo de línea de carretera: selección, acción principal y cursor. Nunca en datos |
| `--ok` / `--warn` / `--danger` | `#3cc26f` / `#f2a33a` / `#ef5358` | Estados |
| Zonas de potencia `--z1…z6` | gris, `#3d8beb`, `#36b868`, `#f5c84a`, `#f07f2a`, `#e5484d` | Modelo de Coggan |
| Zonas de FC `--hz1…hz5` | gris, azul, verde, naranja, rojo | Zonas de frecuencia cardiaca |
| Simulado | `#f07f2a` sobre un tinte del 14 % | Etiqueta «SIMULADO», siempre visible |

## Tipografía

- **Cifras y títulos:** Barlow Semi Condensed 500/600/700, con cifras tabulares.
- **Interfaz:** Barlow 400/500/600.
- Ambas fuentes van incluidas en la app (`@fontsource`), que funciona sin conexión.
- **HUD:** potencia a 5,6 rem, objetivo y tiempo restante a 3,4 rem, métricas medias a 2,3 rem y secundarias a 1,55 rem. Todo se multiplica por `--s`.

## Escala por modo de pantalla (perfil)

| Modo | `--s` | Qué cambia |
|---|---|---|
| `near` (monitor cerca) | 1 | Todo visible |
| `far` (PC o TV lejos) | 1,5 | Oculta las métricas secundarias, los pies de gráfico y las marcas de la regla |
| `laptop` (portátil) | 0,82 | Compacto |

## Componentes

- **Shell:** barra lateral de 216 px. El elemento activo lleva una barra de 3 px y un fondo con tinte amarillo.
- **Paneles:** radio de 10 px y borde de 1 px. Están separados, nunca anidados.
- **Botones:**
  - el principal es amarillo con texto oscuro y el secundario, de fondo elevado;
  - las acciones destructivas o finales se confirman **manteniendo pulsado 1,5 s**, con una barra que se llena. No hay diálogos.
- **Firma visual:** la *regla de objetivo* bajo la potencia. Es una banda de ±10 % (azul, verde, naranja) con una aguja que muestra la desviación de la potencia de 3 s. Su espacio está siempre reservado, para que el panel no cambie de alto.
- **Perfil del entrenamiento:** SVG en el que el eje X son los segundos. Hay un bloque por paso, con el color de su zona. En el HUD se añaden encima la zona ya recorrida, la traza real en blanco y un cursor amarillo.
- **Avisos:** aparecen arriba en el centro del HUD, entrando con un leve desenfoque, y se van solos a los 6 s.
- **Iconos:** Lucide, con trazo de 2 px.
- **Movimiento:** curva de salida exponencial `cubic-bezier(.16,1,.3,1)`. Se respeta `prefers-reduced-motion`.
