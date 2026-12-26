import { t } from '../i18n';
import { store } from '../store';
import { bridge } from '../bridge';
import { icon } from '../icons';
import { escapeHtml, num } from '../format';
import { flash } from '../main';
import type { DeviceInfo, DevicesState, FoundDevice } from '../types';

const ROLE_NAMES: Record<string, string> = {
  Power: t('Potencia'), Cadence: t('Cadencia'), HeartRate: t('Frecuencia cardiaca'), ControllableTrainer: t('Control del rodillo'), Speed: t('Velocidad'),
};
const STATE_NAMES: Record<string, string> = {
  Idle: t('Se conecta al empezar'), Connected: t('Conectado'), Connecting: t('Conectando…'), Searching: t('Buscando'),
  Lost: t('Señal perdida'), Reconnecting: t('Reconectando…'), Disconnected: t('Desconectado'),
};
const KIND_NAMES: Record<string, string> = { SmartTrainer: t('Rodillo'), PowerMeter: t('Potenciómetro'), HeartRateMonitor: t('Banda de pulso') };
const KIND_ICON: Record<string, string> = { SmartTrainer: 'gauge', PowerMeter: 'power', HeartRateMonitor: 'heart' };

/** Los tipos llegan en camelCase desde la búsqueda y en PascalCase desde la lista de dispositivos. */
const pascal = (k: string) => k.charAt(0).toUpperCase() + k.slice(1);
const TRANSPORT_TAG: Record<string, string> = { ant: '<span class="tag ant">ANT+</span>', ble: `<span class="tag ble">${t('Bluetooth')}</span>` };

let mounted: HTMLElement | null = null;

/** Redibuja las zonas vivas si la pantalla está abierta (lo llama el evento devices.changed). */
export function refreshDevices() {
  if (mounted?.isConnected) paint(mounted);
}

function signal(rssi?: number | null) {
  if (rssi === undefined || rssi === null) return '';
  const level = rssi > -65 ? 3 : rssi > -80 ? 2 : 1;
  const text = ['', t('Señal débil'), t('Señal media'), t('Señal buena')][level];
  return `<span class="signal s${level}" title="${rssi} dBm"><i></i><i></i><i></i> ${text}</span>`;
}

function liveText(d: DeviceInfo) {
  const l = d.live ?? {};
  const parts: string[] = [];
  if (l.power !== undefined) parts.push(`<b>${num(l.power)}</b> W`);
  if (l.cadence !== undefined) parts.push(`<b>${num(l.cadence)}</b> rpm`);
  if (l.heartRate !== undefined) parts.push(`<b>${num(l.heartRate)}</b> ${t('ppm')}`);
  return parts.join(' · ');
}

function myDevice(d: DeviceInfo) {
  const state = d.state.toLowerCase();
  const live = liveText(d);
  const busy = state === 'connecting' || state === 'reconnecting';
  return `
    <li>
      <span class="t-icon">${icon(KIND_ICON[d.kind] ?? 'devices')}</span>
      <div>
        <strong>${escapeHtml(t(d.name))}</strong>
        <span class="muted">${TRANSPORT_TAG[d.transport] ?? ''} ${KIND_NAMES[d.kind] ?? d.kind}${d.address ? ` · <span class="mono">${d.transport === 'ant' ? t('n.º {0}', d.address) : d.address}</span>` : ''}</span>
        ${live ? `<span class="live-values">${live}</span>` : ''}
        ${d.error && state !== 'connected' ? `<span class="dev-error">${icon('warn')} ${escapeHtml(d.error)}</span>` : ''}
      </div>
      <div class="dev-side">
        <span class="dev-state ${state}">${busy ? icon('loading', 'spin') : ''}${STATE_NAMES[d.state] ?? d.state}</span>
        <button class="btn ghost small" data-action="remove" data-id="${d.id}">${icon('trash')} ${t('Quitar')}</button>
      </div>
    </li>`;
}

function foundDevice(f: FoundDevice) {
  const kind = pascal(f.kind);
  const sig = signal(f.rssi);
  return `
    <li>
      <span class="t-icon">${icon(KIND_ICON[kind] ?? 'devices')}</span>
      <div>
        <strong>${escapeHtml(f.name)}</strong>
        <span class="muted">${TRANSPORT_TAG[f.transport] ?? ''} ${KIND_NAMES[kind] ?? kind}${sig ? ` · ${sig}` : ''}</span>
      </div>
      ${f.saved
        ? `<span class="dev-state connected">${icon('check')} ${t('Añadido')}</span>`
        : `<button class="btn small" data-action="add" data-address="${f.address}" data-kind="${kind}" data-transport="${f.transport}" data-name="${escapeHtml(f.name)}">${icon('plus')} ${t('Añadir')}</button>`}
    </li>`;
}

/** Estado de la llave ANT+ y, si falta, el campo para guardar la clave de red. */
function antBlock(s: DevicesState) {
  const a = s.ant;
  if (!a?.available || a.status === 'ready' || a.status === 'unsupported') return '';
  if (a.status === 'nokey') return `
    <form class="ant-key" data-form="ant-key">
      <p>${icon('usb')} ${t('La llave ANT+ está enchufada, pero falta la <strong>clave de red ANT+</strong>. Se obtiene gratis al registrarse como <em>ANT+ Adopter</em> en thisisant.com. Se guarda solo en este equipo.')}</p>
      <div class="field-row">
        <label class="sr-only" for="ant-key-input">${t('Clave de red ANT+')}</label>
        <input id="ant-key-input" name="key" class="mono" autocomplete="off" spellcheck="false" placeholder="${t('16 cifras hexadecimales, p. ej. 0x00, 0x11, …')}">
        <button class="btn primary" type="submit">${t('Guardar clave')}</button>
      </div>
    </form>`;
  if (a.status === 'noservice') return `
    <div class="ant-key">
      <p>${icon('scan')} ${escapeHtml(t(a.message))}</p>
      <div class="field-row">
        <a class="btn" target="_blank" href="https://play.google.com/store/apps/details?id=com.dsi.ant.service.socket">ANT Radio Service</a>
        <a class="btn" target="_blank" href="https://play.google.com/store/apps/details?id=com.dsi.ant.plugins.antplus">ANT+ Plugins Service</a>
        <button class="btn" type="button" data-action="radio">${icon('reset')} ${t('Comprobar de nuevo')}</button>
      </div>
    </div>`;
  return `<p class="ant-status">${icon(a.status === 'starting' ? 'loading' : bridge.phone ? 'scan' : 'usb', a.status === 'starting' ? 'spin' : '')} ${escapeHtml(t(a.message))}</p>`;
}

function paint(root: HTMLElement) {
  const s = store.get();
  const real = s.rideSource === 'real';
  const ble = s.ble;
  const antReady = s.ant?.status === 'ready';
  const ready = ble.radio === 'ready' || antReady;
  const byRole = (role: string) => s.devices.find((d) => d.roles.includes(role));

  const note = root.querySelector<HTMLElement>('#source-note')!;
  note.className = `source-note ${real ? 'real' : 'sim'}`;
  note.innerHTML = real
    ? s.devices.some((d) => d.state === 'Connected')
      ? `${icon('ok')}<p>${t('Los entrenamientos usan <strong>tus dispositivos</strong>. Siguen conectados entre actividades y se reconectan solos si se corta la señal.')}</p>`
      : `${icon('loading', 'spin')}<p>${t('Esperando a tus dispositivos. Se conectan solos en cuanto despiertan: enciende el rodillo, gira las bielas y ponte la banda.')}</p>`
    : `${icon('sim')}<p>${t('Aún no has añadido dispositivos: los entrenamientos usan el <strong>banco simulado</strong> y quedan marcados como <span class="tag sim">Simulado</span>.')}</p>`;

  root.querySelector('#my-devices')!.innerHTML = real
    ? `<ul class="device-list">${s.devices.map(myDevice).join('')}</ul>`
    : `<p class="empty">${t('Despierta tus dispositivos (gira las bielas, ponte la banda, enciende el rodillo) y presiona <strong>Buscar</strong>.')} ${s.ant?.available && !bridge.phone ? `${t('Si puedes, añádelos por ANT+: la llave USB los mantiene todos a la vez.')} ` : ''}${t('Cierra Zwift y la app de Thinkrider mientras tanto.')}</p>`;

  const where = antReady && ble.radio === 'ready' ? t('por ANT+ y Bluetooth') : antReady ? t('por ANT+') : t('por Bluetooth');
  root.querySelector('#scan-area')!.innerHTML = `
    ${antBlock(s)}
    <div class="scan-bar">
      <p class="muted">${ready ? (ble.scanning ? `${t('Buscando {0} rodillos, potenciómetros y bandas…', where)}` : `${t('Busca {0} durante 30 s los dispositivos que estén despiertos.', where)}`) : escapeHtml(t(ble.message))}</p>
      ${ready
        ? ble.scanning
          ? `<button class="btn" data-action="stop">${icon('loading', 'spin')} ${t('Detener')}</button>`
          : `<button class="btn primary" data-action="scan">${icon('scan')} ${t('Buscar')}</button>`
        : `<button class="btn" data-action="radio">${icon('reset')} ${t('Comprobar de nuevo')}</button>`}
    </div>
    ${bridge.phone && antReady && ble.radio !== 'ready' ? `<div class="scan-bar">
      <p class="muted">${escapeHtml(t(ble.message))}</p>
      <button class="btn" data-action="radio">${icon('reset')} ${t('Comprobar de nuevo')}</button>
    </div>` : ''}
    ${ble.found.length
      ? `<ul class="device-list found">${ble.found.map(foundDevice).join('')}</ul>`
      : ble.radio === 'ready' && (ble.scanning || ble.heard)
        ? `<p class="empty">${ble.heard ? `${t('Se oyen {0} dispositivos Bluetooth cerca, pero ninguno es un rodillo, potenciómetro o banda.', ble.heard)} ` : t('Todavía no se oye ningún aparato Bluetooth. Si sigue así con todo despierto, el Bluetooth puede estar colgado: apágalo y enciéndelo (o desenchufa el adaptador y vuelve a enchufarlo) y busca otra vez. ')}${t('El rodillo se duerme tras unos minutos parado y el potenciómetro en cuanto dejas de pedalear: gira las bielas y ponte la banda.')}</p>`
        : ble.scanning ? `<p class="empty">${t('Todavía no aparece nada. El rodillo se duerme tras unos minutos parado y el potenciómetro en cuanto dejas de pedalear: gira las bielas y ponte la banda.')}</p>` : ''}`;

  root.querySelector('#roles')!.innerHTML = ['Power', 'Cadence', 'HeartRate', 'ControllableTrainer'].map((role) => {
    const d = byRole(role) ?? (real ? undefined : s.devices.find((x) =>
      role === 'HeartRate' ? x.kind === 'HeartRateMonitor' : role === 'ControllableTrainer' ? x.kind === 'SmartTrainer' : x.kind === 'PowerMeter'));
    return `<tr><th scope="row">${ROLE_NAMES[role]}</th><td>${d
      ? `${escapeHtml(t(d.name))} ${d.transport === 'simulated' ? `<span class="tag sim">${t('Simulado')}</span>` : ''}`
      : `<span class="muted">${t('Sin fuente')}</span>`}</td></tr>`;
  }).join('');

  root.querySelector('#transports')!.innerHTML = s.transports.map((tr) => `
    <li class="${tr.status}">
      <span class="tr-icon">${icon(tr.id === 'ble' ? 'devices' : tr.id === 'sim' ? 'sim' : bridge.phone ? 'scan' : 'usb')}</span>
      <div>
        <strong>${escapeHtml(t(tr.name))}</strong>
        <p class="muted">${escapeHtml(t(tr.note))}</p>
      </div>
      <span class="status ${tr.status}">${tr.status === 'ready' ? `${icon('ok')} ${t('Disponible')}` : tr.status === 'unavailable' ? `${icon('off')} ${t('No disponible')}` : `${icon('pending')} ${t('En desarrollo')}`}</span>
    </li>`).join('');
}

export function renderDevices(root: HTMLElement) {
  root.innerHTML = `
    <div class="page devices">
      <header class="page-head">
        <h1>${t('Dispositivos')}</h1>
        <p class="lede">${t('Cada dato sale de una sola fuente. El potenciómetro manda la potencia y el rodillo solo pone la resistencia.')}</p>
      </header>

      <div id="source-note"></div>

      <div class="two-col">
        <section class="panel">
          <div class="panel-head"><h2>${t('Mis dispositivos')}</h2></div>
          <div id="my-devices"></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>${t('Buscar dispositivos')}</h2></div>
          <div id="scan-area"></div>
        </section>
      </div>

      <div class="two-col">
        <section class="panel">
          <div class="panel-head"><h2>${t('Fuente de cada dato')}</h2></div>
          <table class="table">
            <thead><tr><th scope="col">${t('Dato')}</th><th scope="col">${t('Fuente')}</th></tr></thead>
            <tbody id="roles"></tbody>
          </table>
          <p class="muted small">${t('Si hay potenciómetro, el rodillo nunca es fuente de potencia: así no compiten dos lecturas distintas.')}</p>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>${t('Conexiones')}</h2></div>
          <ul class="transport-list" id="transports"></ul>
        </section>
      </div>
    </div>`;

  const page = root.querySelector<HTMLElement>('.devices')!;
  mounted = page;
  paint(page);

  page.addEventListener('click', async (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-action]');
    if (!b || b.disabled) return;
    b.disabled = true;
    try {
      let d: DevicesState;
      switch (b.dataset.action) {
        case 'scan': d = await bridge.request<DevicesState>('devices.scan', { on: true }); break;
        case 'stop': d = await bridge.request<DevicesState>('devices.scan', { on: false }); break;
        case 'radio': d = await bridge.request<DevicesState>('devices.radio'); break;
        case 'add':
          d = await bridge.request<DevicesState>('devices.add', { address: b.dataset.address, kind: b.dataset.kind, name: b.dataset.name, transport: b.dataset.transport });
          flash(`${t('{0} añadido. Conectando…', b.dataset.name)}`);
          break;
        case 'remove': d = await bridge.request<DevicesState>('devices.remove', { id: b.dataset.id }); break;
        default: return;
      }
      store.set({ ...store.get(), ...d });
      paint(page);
    } catch (err) {
      flash((err as Error).message, 'error');
      b.disabled = false;
    }
  });

  page.addEventListener('submit', async (e) => {
    const form = (e.target as Element).closest<HTMLFormElement>('form[data-form="ant-key"]');
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector<HTMLInputElement>('input[name="key"]')!;
    try {
      const d = await bridge.request<DevicesState>('devices.antKey', { key: input.value });
      input.value = '';
      flash(t('Clave guardada. Abriendo la llave ANT+…'));
      store.set({ ...store.get(), ...d });
      paint(page);
    } catch (err) {
      flash((err as Error).message, 'error');
    }
  });

  return () => { mounted = null; };
}
