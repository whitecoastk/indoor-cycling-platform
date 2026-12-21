// Textos que no están en la interfaz sino que llegan del núcleo (entrenamientos incluidos,
// nombre de la actividad) o de datos (tipo de terreno). La interfaz los pasa por t() al mostrarlos,
// así que también necesitan traducción. Si cambian en el núcleo (WorkoutLibrary.cs,
// RideRunner.cs), hay que cambiarlos aquí; la prueba de i18n exige que estén traducidos.
export const CORE_TEXTS: readonly string[] = [
  // Terreno de las rutas (route.ts)
  'llano', 'casi llano', 'ondulado', 'montaña',
  // Nombre de la actividad sin entrenamiento (RideRunner.cs)
  'Paseo libre', 'Actividad',
  // Entrenamientos incluidos (WorkoutLibrary.cs)
  'Rodaje libre 60 min', 'Sin objetivo de potencia: el rodillo no pone ERG y pedaleas a tu ritmo.',
  'Z1 · Recuperación 45 min', 'Pedaleo suave para recuperar, por debajo del 55 % del FTP.',
  'Z2 · Resistencia 90 min', 'Base aeróbica larga al 65-70 % del FTP.',
  'Resistencia 60 min', 'Una hora continua en zona 2.',
  'Z3 · Tempo 2×20 min', 'Dos bloques de 20 min al 85 % del FTP.',
  'Sweet spot 3×10 min', 'Tres bloques de 10 min al 90 % del FTP.',
  'Z4 · Umbral 3×10 min', 'Tres bloques de 10 min al 100 % del FTP.',
  'Intervalos 2×5 min', 'Dos bloques de 5 min al umbral con 3 min de recuperación.',
  'VO2máx 5×3 min', 'Cinco esfuerzos de 3 min al 115 % con recuperación igual.',
  'Z6 · Anaeróbico 8×30 s', 'Ocho esfuerzos de 30 s al 150 % con 2 min de recuperación.',
  'Calentamiento', 'Vuelta a la calma', 'Libre', 'Zona 1', 'Zona 2', 'Tempo', 'Recuperación',
  'Umbral', 'Sweet spot', 'VO2máx', 'Sprint',
  // Transportes y aparatos simulados (AppService.cs, SimulatedRig.cs, AntRadio.cs, DeviceManager.cs)
  'ANT+ (llave USB)', 'Bluetooth (BLE)', 'Banco simulado',
  'Transporte principal: rodillo por FE-C, potenciómetro y banda a la vez (hasta 8 canales).',
  'Reserva: rodillo por FE-C sobre BLE, potenciómetro por Cycling Power y banda por Heart Rate.',
  'Rodillo, potenciómetro y banda virtuales. Todo dato sale marcado como SIMULADO.',
  'Rodillo simulado', 'Potenciómetro simulado', 'Banda simulada',
  'Buscando la llave ANT+…',
  'Falta el controlador de la llave ANT+ (libusb-win32). Se instala con Zwift o con Garmin Express.',
  'No hay ninguna llave ANT+ enchufada.',
  'La llave ANT+ está en uso por otra app. Cierra Zwift, Garmin Express o TrainerRoad.',
  'Falta la clave de red ANT+. Sin ella la llave no puede escuchar a tus dispositivos.',
  'ANT+ listo.', 'Bluetooth listo.',
  'El Bluetooth de Windows está apagado. Actívalo en Configuración › Bluetooth y dispositivos.',
  'Este PC no tiene adaptador Bluetooth.',
  'El adaptador Bluetooth no admite Bluetooth Low Energy (hace falta 4.0 o superior).',
  'No se pudo consultar el estado del Bluetooth.',
  // Edificios de OpenStreetMap (Osm.cs)
  'No se pudo conectar con OpenStreetMap (Overpass). ¿Hay internet?',
  'OpenStreetMap tardó demasiado en responder. Inténtalo otra vez en unos minutos.',
  'El servidor de OpenStreetMap está ocupado. Inténtalo otra vez en uno o dos minutos.',
  'OpenStreetMap devolvió una respuesta que no se entiende.',
];
