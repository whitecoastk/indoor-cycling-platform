import {
  House, Ellipsis, Dumbbell, Bluetooth, History, UserRound, Play, Pause, Flag, Square, Maximize, Minimize,
  Heart, Zap, Timer, ChevronRight, Plus, Minus, TriangleAlert, CircleCheck, Usb, Cpu, Route,
  Download, Monitor, Tv, Laptop, Trash2, Check, Gauge, RotateCcw, FileCheck, CircleDashed, Mountain,
  Radar, CircleOff, Loader, Pencil, Copy, ChevronUp, ChevronDown, Repeat, Save, X, Bike, Map, Dices, Palette, Link, Globe, Building,
} from 'lucide';

type IconNode = [string, Record<string, string | number>][];

const ICONS: Record<string, IconNode> = {
  home: House, more: Ellipsis, workouts: Dumbbell, devices: Bluetooth, history: History, profile: UserRound,
  play: Play, pause: Pause, lap: Flag, stop: Square, fullscreen: Maximize, exitFullscreen: Minimize,
  heart: Heart, power: Zap, timer: Timer, chevron: ChevronRight, plus: Plus, minus: Minus,
  warn: TriangleAlert, ok: CircleCheck, usb: Usb, sim: Cpu, route: Route, import: Download,
  near: Monitor, far: Tv, laptop: Laptop, trash: Trash2, check: Check, gauge: Gauge, reset: RotateCcw,
  fit: FileCheck, pending: CircleDashed, grade: Mountain, scan: Radar, off: CircleOff, loading: Loader,
  edit: Pencil, copy: Copy, up: ChevronUp, down: ChevronDown, repeat: Repeat, save: Save, close: X,
  bike: Bike, map: Map, dice: Dices, palette: Palette, link: Link, globe: Globe, building: Building,
} as unknown as Record<string, IconNode>;

/** SVG en línea de Lucide (trazo 2 px, 24×24), del tamaño del texto que lo rodea. */
export function icon(name: keyof typeof ICONS | string, cls = ''): string {
  const node = ICONS[name];
  if (!node) return '';
  const inner = node
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
    .join('');
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}
