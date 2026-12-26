import { t } from '../i18n';
import { bridge } from '../bridge';
import { store } from '../store';
import { icon } from '../icons';
import { escapeHtml } from '../format';
import { flash } from '../main';
import type { HistoryEntry, SyncState, UploadRecord } from '../types';

type Target = 'intervals' | 'strava';
const NAMES: Record<Target, string> = { intervals: 'Intervals.icu', strava: 'Strava' };

/** Estado de subida de una actividad a un servicio, como etiqueta corta. */
export function uploadBadge(rec: UploadRecord | undefined, target: Target): string {
  const n = NAMES[target];
  if (!rec) return '';
  const link = (text: string) => rec.url ? `<a class="upl ok" href="${escapeHtml(rec.url)}" target="_blank" rel="noopener" title="${t('Abrir en {0}', n)}">${icon('ok')} ${text}</a>` : `<span class="upl ok">${icon('ok')} ${text}</span>`;
  switch (rec.state) {
    case 'done': return link(n);
    case 'duplicate': return link(`${t('{0} (ya estaba)', n)}`);
    case 'uploading': return `<span class="upl busy">${icon('loading')} ${n}…</span>`;
    case 'pending': return `<span class="upl wait" title="${escapeHtml(rec.error ?? t('En cola'))}">${icon('pending')} ${rec.error ? t('{0}: se reintentará', n) : t('{0}: en cola', n)}</span>`;
    default: return `<span class="upl bad" title="${escapeHtml(rec.error ?? '')}">${icon('warn')} ${t('{0}: error', n)}</span>`;
  }
}

/** Etiquetas y botones de subida de una actividad (historial y resumen). */
export function uploadControls(e: HistoryEntry, sync: SyncState, opts: { verbose?: boolean } = {}): string {
  const recs = sync.uploads[e.id] ?? {};
  const parts: string[] = [];
  for (const tg of ['intervals', 'strava'] as Target[]) {
    const rec = recs[tg];
    const ready = tg === 'intervals' ? sync.intervals.connected : sync.strava.connected;
    if (rec) parts.push(uploadBadge(rec, tg));
    if (ready && e.fitValid && (!rec || rec.state === 'failed'))
      parts.push(`<button class="btn tiny" data-upload="${tg}" data-id="${escapeHtml(e.id)}">${icon('up')} ${rec ? t('Reintentar en {0}', NAMES[tg]) : t('Subir a {0}', NAMES[tg])}</button>`);
    if (opts.verbose && rec?.state === 'failed' && rec.error) parts.push(`<span class="upl-err">${escapeHtml(rec.error)}</span>`);
  }
  if (bridge.phone)
    parts.push(`<button class="btn tiny ghost" data-share data-id="${escapeHtml(e.id)}">${icon('up')} ${t('Compartir FIT')}</button>`);
  else if (!sync.strava.connected && e.fitValid)
    parts.push(`<button class="btn tiny ghost" data-strava-manual data-id="${escapeHtml(e.id)}" title="${t('Abre la página de subida de Strava y te enseña el archivo')}">${icon('up')} ${t('Strava a mano')}</button>`);
  return parts.join(' ');
}

/**
 * Conecta los botones que pinta {@link uploadControls}. Se escucha en la página recién pintada, no en
 * `main`: `main` nunca se quita, y cada visita sumaría otro oyente (un clic, varias subidas).
 */
export function wireUploadControls(main: HTMLElement) {
  main.firstElementChild!.addEventListener('click', async (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-upload],[data-strava-manual],[data-share]');
    if (!b) return;
    const id = b.dataset.id!;
    if ('share' in b.dataset) {
      await bridge.request('activity.share', { activityId: id }).catch((e: Error) => flash(e.message, 'error'));
      return;
    }
    const entry = store.get().history.find((h) => h.id === id);
    if (entry?.simulated && !confirm(t('Esta actividad tiene datos simulados. ¿Subirla de todos modos?'))) return;
    b.disabled = true;
    try {
      if (b.dataset.upload) {
        const sync = await bridge.request<SyncState>('sync.upload', { activityId: id, target: b.dataset.upload });
        store.set({ ...store.get(), sync });
      } else {
        await bridge.request('sync.strava.manual', { activityId: id });
        flash(t('Se abrió Strava y la carpeta con el archivo: arrástralo a la página de subida.'));
      }
    } catch (e) {
      flash((e as Error).message, 'error');
      b.disabled = false;
    }
  });
}

export function renderConnections(root: HTMLElement) {
  const draw = () => {
    const s = store.get();
    const sy = s.sync;
    const iv = sy.intervals, st = sy.strava;
    root.innerHTML = `
      <div class="page connections">
        <header class="page-head">
          <h1>${t('Conexiones')}</h1>
          <p class="lede">${t('Sube tus actividades solas al terminar. Las claves se guardan cifradas en este equipo y no salen de él salvo hacia cada servicio.')}</p>
        </header>

        <section class="panel conn-card">
          <div class="panel-head">
            <h2>Intervals.icu</h2>
            ${iv.connected ? `<span class="conn-pill ok">${icon('ok')} ${t('Conectado')}${iv.athlete ? ` ${t('como {0}', escapeHtml(iv.athlete))}` : ''}</span>` : `<span class="conn-pill">${t('No conectado')}</span>`}
          </div>
          <p class="muted">${t('Gratis y con API abierta. En Intervals.icu ve a <b>Settings → Developer Settings</b>: ahí están tu <b>Athlete ID</b> (como «i12345») y la <b>API Key</b>.')}</p>
          <form class="fields" id="iv-form" autocomplete="off">
            <label class="field"><span>${t('Athlete ID')}</span><input name="athleteId" value="${escapeHtml(iv.athleteId ?? '')}" placeholder="i12345" spellcheck="false"></label>
            <label class="field wide"><span>${t('API Key')} ${iv.connected ? `<i class="muted">${t('(guardada; escribe otra para cambiarla)')}</i>` : ''}</span>
              <input name="apiKey" type="password" placeholder="${iv.connected ? '••••••••••••' : t('Pega aquí tu API Key')}" spellcheck="false"></label>
            <label class="check"><input type="checkbox" name="auto" ${iv.auto ? 'checked' : ''}> ${t('Subir automáticamente al terminar')}</label>
            <div class="conn-actions">
              <button class="btn primary" type="submit">${icon('check')} ${iv.connected ? t('Guardar') : t('Comprobar y conectar')}</button>
              ${iv.connected ? `<button class="btn danger-text" type="button" id="iv-remove">${icon('trash')} ${t('Desconectar')}</button>` : ''}
            </div>
          </form>
        </section>

        <section class="panel conn-card">
          <div class="panel-head">
            <h2>Strava</h2>
            ${st.connected ? `<span class="conn-pill ok">${icon('ok')} ${t('Conectado')}${st.athlete ? ` ${t('como {0}', escapeHtml(st.athlete))}` : ''}</span>`
              : st.configured ? `<span class="conn-pill warn">${t('Falta autorizar')}</span>` : `<span class="conn-pill">${t('No conectado')}</span>`}
          </div>
          <div class="strava-options">
            <div>
              <h3>${t('Automático (API oficial)')}</h3>
              <p class="muted small">${t('Desde junio de 2026 Strava exige una <b>suscripción</b> para usar su API, también para apps personales. Si la tienes: entra en <b>strava.com/settings/api</b>, crea una aplicación (nombre libre, web «http://localhost») con <b>Authorization Callback Domain = 127.0.0.1</b>, y copia aquí su Client ID y Client Secret.')}</p>
              <form class="fields" id="st-form" autocomplete="off">
                <label class="field"><span>${t('Client ID')}</span><input name="clientId" value="${escapeHtml(st.clientId ?? '')}" inputmode="numeric" placeholder="123456" spellcheck="false"></label>
                <label class="field wide"><span>${t('Client Secret')} ${st.configured ? `<i class="muted">${t('(guardado)')}</i>` : ''}</span>
                  <input name="clientSecret" type="password" placeholder="${st.configured ? '••••••••••••' : t('Pega aquí el Client Secret')}" spellcheck="false"></label>
                <label class="check"><input type="checkbox" name="auto" ${st.auto ? 'checked' : ''}> ${t('Subir automáticamente al terminar')}</label>
                <div class="conn-actions">
                  <button class="btn" type="submit">${icon('save')} ${t('Guardar aplicación')}</button>
                  ${st.configured ? `<button class="btn primary" type="button" id="st-connect">${icon('route')} ${st.connected ? t('Volver a autorizar') : t('Autorizar en Strava')}</button>` : ''}
                  ${st.connected ? `<button class="btn danger-text" type="button" id="st-disconnect">${icon('off')} ${t('Desconectar')}</button>` : ''}
                  ${st.configured ? `<button class="btn danger-text" type="button" id="st-remove">${icon('trash')} ${t('Borrar aplicación')}</button>` : ''}
                </div>
              </form>
            </div>
            <div class="strava-manual">
              <h3>${t('Sin suscripción')}</h3>
              <p class="muted small">${t('En el historial y en el resumen tienes <b>«Strava a mano»</b>: abre la página de subida de Strava y la carpeta con el FIT ya seleccionado; lo arrastras y listo.')}</p>
              <p class="muted small">${t('Otra vía: si Garmin Connect ya envía tus actividades a Strava, sube allí el FIT y Garmin lo reenviará (Garmin no ofrece API para particulares, así que eso también es a mano).')}</p>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>${t('Opciones')}</h2></div>
          <label class="check"><input type="checkbox" id="up-sim" ${sy.uploadSimulated ? 'checked' : ''}> ${t('Subir también las actividades del banco simulado')} <span class="muted small">${t('(no recomendado: ensucian tu historial)')}</span></label>
        </section>
      </div>`;
    wire();
  };

  const busy = (b: HTMLButtonElement | null, on: boolean, text?: string) => {
    if (!b) return;
    b.disabled = on;
    if (text) b.innerHTML = text;
  };
  const save = (sync: SyncState) => { store.set({ ...store.get(), sync }); draw(); };

  function wire() {
    const iv = root.querySelector<HTMLFormElement>('#iv-form')!;
    iv.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = new FormData(iv);
      const b = iv.querySelector<HTMLButtonElement>('button[type=submit]');
      const label = b?.innerHTML;
      busy(b, true, `${icon('loading')} ${t('Comprobando…')}`);
      try {
        const r = await bridge.request<{ athlete: string; sync: SyncState }>('sync.intervals.save',
          { athleteId: String(f.get('athleteId') ?? ''), apiKey: String(f.get('apiKey') ?? '') || null, auto: f.get('auto') === 'on' });
        flash(`${t('Intervals.icu conectado como {0}', r.athlete)}`);
        save(r.sync);
      } catch (e) { flash((e as Error).message, 'error'); busy(b, false, label); }
    });
    root.querySelector('#iv-remove')?.addEventListener('click', async () => {
      save(await bridge.request<SyncState>('sync.intervals.remove'));
      flash(t('Intervals.icu desconectado: la clave se ha borrado de este equipo.'));
    });

    const st = root.querySelector<HTMLFormElement>('#st-form')!;
    st.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = new FormData(st);
      try {
        save(await bridge.request<SyncState>('sync.strava.save',
          { clientId: String(f.get('clientId') ?? ''), clientSecret: String(f.get('clientSecret') ?? '') || null, auto: f.get('auto') === 'on' }));
        flash(t('Aplicación de Strava guardada. Ahora presiona «Autorizar en Strava».'));
      } catch (e) { flash((e as Error).message, 'error'); }
    });
    root.querySelector<HTMLButtonElement>('#st-connect')?.addEventListener('click', async (ev) => {
      const b = ev.currentTarget as HTMLButtonElement;
      busy(b, true, `${icon('loading')} ${t('Esperando a Strava en el navegador…')}`);
      try {
        const r = await bridge.request<{ athlete: string; sync: SyncState }>('sync.strava.connect');
        flash(`${t('Strava conectado como {0}', r.athlete)}`);
        save(r.sync);
      } catch (e) { flash((e as Error).message, 'error'); draw(); }
    });
    root.querySelector('#st-disconnect')?.addEventListener('click', async () => {
      save(await bridge.request<SyncState>('sync.strava.disconnect'));
      flash(t('Strava desconectado.'));
    });
    root.querySelector('#st-remove')?.addEventListener('click', async () => {
      if (!confirm(t('¿Borrar la aplicación de Strava (Client ID, Secret y autorización) de este equipo?'))) return;
      save(await bridge.request<SyncState>('sync.strava.remove'));
    });
    root.querySelector<HTMLInputElement>('#up-sim')!.addEventListener('change', async (ev) => {
      save(await bridge.request<SyncState>('sync.options', { uploadSimulated: (ev.target as HTMLInputElement).checked }));
    });
  }

  draw();
}
