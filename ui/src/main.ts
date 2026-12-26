import { t } from './i18n';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-semi-condensed/500.css';
import '@fontsource/barlow-semi-condensed/600.css';
import '@fontsource/barlow-semi-condensed/700.css';
import './styles.css';

import { bridge } from './bridge';
import { store } from './store';
import { icon } from './icons';
import { renderHome } from './views/home';
import { renderWorkouts } from './views/workouts';
import { renderEditor } from './views/editor';
import { renderDevices, refreshDevices } from './views/devices';
import { renderHistory } from './views/history';
import { renderProfile } from './views/profile';
import { renderRiderPage } from './views/rider';
import { renderRide } from './views/ride';
import { renderSummary } from './views/summary';
import { renderConnections } from './views/connections';
import { renderBench } from './views/bench';
import { askQuality } from './world/quality';
import type { DevicesState, SyncState } from './types';

/** Donaciones voluntarias: no desbloquean nada. */
const DONATE_URL = 'https://www.paypal.me/kriss839';

export type Cleanup = (() => void) | void;
type View = (root: HTMLElement, arg?: string) => Cleanup;

/** `extra`: en el celular va detrás de «Más» (en la barra inferior solo caben cinco). */
const NAV: { route: string; label: string; icon: string; extra?: true }[] = [
  { route: 'inicio', label: t('Inicio'), icon: 'home' },
  { route: 'entrenamientos', label: t('Entrenamientos'), icon: 'workouts' },
  { route: 'dispositivos', label: t('Dispositivos'), icon: 'devices' },
  { route: 'ciclista', label: t('Ciclista'), icon: 'bike', extra: true },
  { route: 'historial', label: t('Historial'), icon: 'history' },
  { route: 'conexiones', label: t('Conexiones'), icon: 'link', extra: true },
  { route: 'perfil', label: t('Perfil'), icon: 'profile', extra: true },
];

const VIEWS: Record<string, View> = {
  inicio: renderHome,
  entrenamientos: renderWorkouts,
  editor: renderEditor,
  dispositivos: renderDevices,
  historial: renderHistory,
  perfil: renderProfile,
  ciclista: renderRiderPage,
  ride: renderRide,
  resumen: renderSummary,
  conexiones: renderConnections,
  prueba: renderBench,
};

const app = document.getElementById('app')!;
app.innerHTML = `
  <div class="shell">
    <nav class="rail" aria-label="${t('Secciones')}">
      <a class="brand" href="#/inicio" aria-label="${t('Indoor Cycling Platform, inicio')}">
        <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 27 L13 5 H19 L26 27" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><path d="M16 9 V12 M16 16 V19 M16 23 V26" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="square"/></svg>
        <span>ICP</span>
      </a>
      <div class="nav">${NAV.map((n) => `<a href="#/${n.route}" data-route="${n.route}"${n.extra ? ' class="extra"' : ''}>${icon(n.icon)}<span>${n.label}</span></a>`).join('')}</div>
      <button type="button" class="nav-more" aria-expanded="false">${icon('more')}<span>${t('Más')}</span></button>
      <a class="ride-return" href="#/ride" hidden>${icon('play')}<span>${t('Volver a la actividad')}</span></a>
      <a class="donate" href="${DONATE_URL}" target="_blank" rel="noopener" title="${t('Donar por PayPal (se abre en el navegador)')}">${icon('heart')}<span>${t('Apoyar el proyecto')}</span></a>
      <div class="conn" id="conn"><span class="dot"></span><span>${t('Conectando…')}</span></div>
    </nav>
    <main id="main" tabindex="-1"></main>
  </div>
  <div class="flash" id="flash" role="status" aria-live="polite"></div>`;

const main = document.getElementById('main')!;
const shell = app.querySelector('.shell')!;
let cleanup: Cleanup;

const more = app.querySelector<HTMLButtonElement>('.nav-more')!;
more.addEventListener('click', () => more.setAttribute('aria-expanded', String(more.ariaExpanded !== 'true')));

export function navigate(route: string) {
  if (location.hash === `#/${route}`) render();
  else location.hash = `#/${route}`;
}

let flashTimer = 0;
export function flash(message: string, kind: 'ok' | 'error' = 'ok') {
  const el = document.getElementById('flash')!;
  el.innerHTML = `${icon(kind === 'ok' ? 'ok' : 'warn')}<span></span>`;
  el.querySelector('span')!.textContent = t(message); // los mensajes del núcleo que estén en el diccionario también se traducen
  el.className = `flash show ${kind}`;
  clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => el.classList.remove('show'), kind === 'error' ? 7000 : 3500);
}

function render() {
  if (!store.loaded()) return;
  const [route, arg] = location.hash.replace(/^#\/?/, '').split('/');
  const s = store.get();
  let name = route && VIEWS[route] ? route : 'inicio';
  if (name === 'ride' && !s.ride) name = s.lastSummary ? 'resumen' : 'inicio';
  if (typeof cleanup === 'function') cleanup();
  shell.classList.toggle('immersive', name === 'ride');
  app.querySelectorAll<HTMLAnchorElement>('.nav a').forEach((a) =>
    a.toggleAttribute('aria-current', a.dataset.route === name || (name === 'resumen' && a.dataset.route === 'historial') || (name === 'editor' && a.dataset.route === 'entrenamientos')));
  (app.querySelector('.ride-return') as HTMLElement).hidden = !s.ride || name === 'ride';
  more.setAttribute('aria-expanded', 'false');
  main.innerHTML = '';
  main.scrollTop = 0;
  cleanup = VIEWS[name](main, arg);
}

window.addEventListener('hashchange', render);

// Los dispositivos cambian solos (búsqueda, conexión, datos en vivo): se actualiza el estado
// y se redibuja solo la pantalla que los enseña.
bridge.on<DevicesState>('devices.changed', (d) => {
  if (!store.loaded()) return;
  store.set({ ...store.get(), ...d });
  const route = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (route === 'dispositivos') refreshDevices();
});

// El estado de las subidas cambia en segundo plano: se actualizan las etiquetas visibles.
bridge.on<SyncState>('sync.changed', (sync) => {
  if (!store.loaded()) return;
  store.set({ ...store.get(), sync });
  const route = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (route === 'historial' || route === 'resumen') render();
});

bridge.onConnectionChange((ok) => {
  const conn = document.getElementById('conn')!;
  conn.classList.toggle('ok', ok);
  conn.querySelector('span:last-child')!.textContent = ok ? t('Núcleo conectado') : t('Sin conexión con el núcleo');
  if (ok && store.loaded()) store.refresh();
});
if (bridge.phone) {
  // La ventana web del teléfono no abre pestañas: los enlaces externos los abre la app.
  document.addEventListener('click', (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[target="_blank"]');
    if (!a) return;
    e.preventDefault();
    bridge.request('app.open', { url: a.href }).catch((err: Error) => flash(err.message, 'error'));
  });
}
if (bridge.inApp) {
  const conn = document.getElementById('conn')!;
  conn.classList.add('ok');
  conn.querySelector('span:last-child')!.textContent = t('Núcleo conectado');
}

store.refresh().then(() => {
  const s = store.get();
  if (!location.hash || location.hash === '#/') location.hash = s.ride ? '#/ride' : s.hasProfile ? '#/inicio' : '#/perfil';
  render();
  if (!location.hash.startsWith('#/prueba')) askQuality(); // la prueba de rendimiento arranca sola
}).catch((e: Error) => {
  main.innerHTML = `<div class="page"><p class="error-block">${icon('warn')} ${t('No se pudo cargar el estado: {0}', e.message)}</p></div>`;
});
