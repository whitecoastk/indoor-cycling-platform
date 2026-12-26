// Contrato con el núcleo .NET (ICP.Host). Los nombres siguen el JSON en camelCase.

export type DisplayMode = 'near' | 'far' | 'laptop';

export interface Profile {
  name: string;
  ftpW: number;
  weightKg: number;
  bikeWeightKg: number;
  maxHr: number;
  hrZoneUpperBounds?: number[];
  display: DisplayMode;
}

export interface Avatar { helmet: string; skin: string; bike: string; rims: string; jersey: string; bib: string }

export interface Step {
  kind: string;
  label?: string;
  start: number;
  duration: number;
  startW?: number;
  endW?: number;
}

export interface WorkoutInfo {
  id: string;
  name: string;
  description?: string;
  source: 'builtin' | 'zwo' | 'user';
  totalSeconds: number;
  steps: Step[];
  estimatedTss?: number;
  estimatedIf?: number;
}

export interface HistoryEntry {
  id: string;
  name: string;
  startedAt: string;
  durationSeconds: number;
  distanceM: number;
  avgPower?: number;
  normalizedPower?: number;
  tss?: number;
  avgHeartRate?: number;
  kcal: number;
  fitPath: string;
  simulated: boolean;
  fitValid: boolean;
}

export interface DeviceInfo {
  id: string;
  name: string;
  kind: string;
  transport: string;
  provides: string[];
  state: string;
  roles: string[];
  address?: string;
  /** Últimos valores (menos de 3 s): power, cadence, heartRate, pedalBalance, speed. */
  live?: Record<string, number>;
  /** Fracción de mensajes recibidos en los últimos 10 s (0-1). */
  quality?: number;
  error?: string;
}

export interface FoundDevice {
  address: string;
  name: string;
  kind: string;
  /** dBm; ANT+ solo lo da en llaves que lo admiten. */
  rssi?: number | null;
  saved: boolean;
  transport: 'ant' | 'ble';
}

export interface AntInfo {
  /** La app trae el adaptador ANT+ (siempre en la app de escritorio). */
  available: boolean;
  status: 'starting' | 'nodriver' | 'nostick' | 'inuse' | 'nokey' | 'ready' | 'unsupported' | 'noservice' | 'noradio';
  message: string;
  hasKey: boolean;
}

export interface BleInfo {
  radio: 'ready' | 'off' | 'noadapter' | 'nolowenergy' | 'unknown';
  message: string;
  scanning: boolean;
  /** Dispositivos Bluetooth de cualquier tipo oídos en la búsqueda. */
  heard: number;
  found: FoundDevice[];
}

export interface DevicesState {
  devices: DeviceInfo[];
  ble: BleInfo;
  ant: AntInfo;
  transports: TransportInfo[];
  rideSource: 'real' | 'sim';
}

export interface TransportInfo {
  id: string;
  name: string;
  status: 'ready' | 'pending' | 'unavailable';
  note: string;
}

export interface StepInfo {
  index: number;
  kind: string;
  label: string;
  duration: number;
  into: number;
  remaining: number;
  targetW?: number;
}

export interface RideTick {
  state: 'ready' | 'recording' | 'paused' | 'finished';
  elapsed: number;
  simulated: boolean;
  power?: number;
  power3s?: number;
  wkg?: number;
  target?: number;
  deltaPercent?: number;
  heartRate?: number;
  hrZone?: number;
  cadence?: number;
  speedKmh: number;
  distanceKm: number;
  avgPower?: number;
  normalizedPower?: number;
  intensityFactor?: number;
  tss?: number;
  kj: number;
  kcal: number;
  avgHeartRate?: number;
  step?: StepInfo;
  next?: { kind: string; label: string; duration: number; targetW?: number };
  workoutElapsed?: number;
  workoutTotal?: number;
  workoutDone: boolean;
  ergMode: 'off' | 'erg' | 'suspended';
  commanded?: number;
  correction: number;
  grade: number;
  /** Rebufo aplicado por el núcleo (factor del CdA, 1 = sin rebufo). */
  draft?: number;
  notice?: string;
}

export interface RideSummary {
  entry: HistoryEntry;
  fitProblems: string[];
  laps: number;
}

export interface AppState {
  profile: Profile;
  hasProfile: boolean;
  zones: number[];
  dataDir: string;
  workouts: WorkoutInfo[];
  workoutErrors: string[];
  zwiftWorkoutsAvailable: boolean;
  history: HistoryEntry[];
  devices: DeviceInfo[];
  ble: BleInfo;
  ant: AntInfo;
  transports: TransportInfo[];
  /** De dónde saldrán los datos de la próxima actividad (o de la actual). */
  rideSource: 'real' | 'sim';
  ride: { workoutId?: string; routeId?: string; last?: RideTick } | null;
  /** Mundo 3D: colores del ciclista y último mapa elegido. */
  world: { avatar: Avatar; routeId?: string };
  lastSummary?: RideSummary;
  /** Subidas a Intervals.icu y Strava. */
  sync: SyncState;
}

export type UploadStateName = 'pending' | 'uploading' | 'done' | 'duplicate' | 'failed';

export interface UploadRecord {
  state: UploadStateName;
  remoteId?: string;
  url?: string;
  error?: string;
  at: string;
  attempts: number;
}

export interface SyncState {
  intervals: { connected: boolean; athleteId?: string; athlete?: string; auto: boolean };
  strava: { configured: boolean; connected: boolean; clientId?: string; athlete?: string; auto: boolean };
  uploadSimulated: boolean;
  /** Por id de actividad y servicio. */
  uploads: Record<string, Partial<Record<'intervals' | 'strava', UploadRecord>>>;
}
