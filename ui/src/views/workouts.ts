import { t } from '../i18n';
import { bridge } from '../bridge';
import { store } from '../store';
import { icon } from '../icons';
import { profileSvg } from '../chart';
import { clock, duration, escapeHtml, num, powerZone } from '../format';
import { flash, navigate } from '../main';
import type { AppState, WorkoutInfo } from '../types';
import { chooseRoute } from './routepicker';

const SOURCE: Record<string, string> = { builtin: t('Incluido'), zwo: t('ZWO importado'), user: t('Propio') };

/** Arranca una actividad. ?x=N en la URL acelera la simulación (solo para pruebas). */
export async function startRide(workoutId: string | null, trigger?: HTMLButtonElement) {
  const st = store.get();
  // Primero el mapa (con el mundo 3D apagado no hace falta elegirlo).
  let routeId: string | undefined = st.world?.routeId;
  if (localStorage.getItem('icp.world') !== 'off') {
    routeId = await chooseRoute({ workout: st.workouts.find((w) => w.id === workoutId), lastId: st.world?.routeId });
    if (!routeId) return;
  }
  if (trigger) trigger.disabled = true;
  try {
    // ?x=N acelera el banco simulado y ?sim lo fuerza aunque haya dispositivos: solo para pruebas.
    const x = Number(new URLSearchParams(location.search).get('x')) || 1;
    const q = new URLSearchParams(location.search);
    store.set(await bridge.request<AppState>('ride.start', { workoutId, timeScale: x, simulated: q.has('sim'), routeId }));
    navigate('ride');
  } catch (e) {
    flash((e as Error).message, 'error');
    if (trigger) trigger.disabled = false;
  }
}

export function renderWorkouts(root: HTMLElement, selectedId?: string) {
  const s = store.get();
  const ftp = s.profile.ftpW;
  const sel = s.workouts.find((w) => w.id === decodeURIComponent(selectedId ?? '')) ?? s.workouts[0];

  root.innerHTML = `
    <div class="page workouts">
      <header class="page-head row">
        <div>
          <h1>${t('Entrenamientos')}</h1>
          <p class="lede">${t('{0} en tu biblioteca · objetivos calculados con FTP {1} W', s.workouts.length, num(ftp))}</p>
        </div>
        <div class="actions">
          ${s.zwiftWorkoutsAvailable ? `<button class="btn" id="import">${icon('import')} ${t('Importar mis ZWO de Zwift')}</button>` : ''}
          <button class="btn" data-start="">${icon('route')} ${t('Paseo libre')}</button>
          <a class="btn primary" href="#/editor/nuevo">${icon('plus')} ${t('Nuevo entrenamiento')}</a>
        </div>
      </header>
      ${s.workoutErrors.length ? `<p class="error-block">${icon('warn')} ${t('No se pudieron leer: {0}', s.workoutErrors.map(escapeHtml).join(' · '))}</p>` : ''}
      <div class="list-detail">
        <ul class="workout-list" role="listbox" aria-label="${t('Entrenamientos')}">
          ${s.workouts.map((w) => `
            <li role="option" aria-selected="${w.id === sel?.id}">
              <a href="#/entrenamientos/${encodeURIComponent(w.id)}">
                <span class="wl-name">${escapeHtml(t(w.name))}</span>
                <span class="wl-meta">${duration(w.totalSeconds)} · TSS ${num(w.estimatedTss)} · ${SOURCE[w.source]}</span>
                <span class="wl-profile">${profileSvg(w.steps, ftp, { gap: false })}</span>
              </a>
            </li>`).join('')}
        </ul>
        ${sel ? detail(sel, ftp, s.rideSource) : `<p class="empty">${t('No hay entrenamientos.')}</p>`}
      </div>
    </div>`;

  root.querySelectorAll<HTMLButtonElement>('[data-start]').forEach((b) =>
    b.addEventListener('click', () => startRide(b.dataset.start || null, b)));
  root.querySelector<HTMLButtonElement>('#import')?.addEventListener('click', async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    try {
      const r = await bridge.request<{ imported: number; state: AppState }>('workouts.importZwift');
      store.set(r.state);
      flash(r.imported ? `${t('Importados {0} entrenamientos de Zwift', r.imported)}` : t('No había entrenamientos nuevos que importar'));
      renderWorkouts(root, selectedId);
    } catch (err) {
      flash((err as Error).message, 'error');
      b.disabled = false;
    }
  });
}

function detail(w: WorkoutInfo, ftp: number, source: AppState['rideSource']): string {
  const zoneTime = [0, 0, 0, 0, 0, 0, 0];
  w.steps.forEach((st) => {
    const avg = st.startW === undefined ? undefined : ((st.startW ?? 0) + (st.endW ?? st.startW ?? 0)) / 2;
    zoneTime[avg === undefined ? 0 : powerZone(avg, ftp)] += st.duration;
  });
  return `
    <article class="workout-detail panel">
      <header>
        <h2>${escapeHtml(t(w.name))}</h2>
        ${w.description ? `<p class="muted">${escapeHtml(t(w.description))}</p>` : ''}
      </header>
      <dl class="stat-row">
        <div><dt>${t('Duración')}</dt><dd>${clock(w.totalSeconds)}</dd></div>
        <div><dt>${t('TSS previsto')}</dt><dd>${num(w.estimatedTss)}</dd></div>
        <div><dt>${t('IF previsto')}</dt><dd>${num(w.estimatedIf, 2)}</dd></div>
        <div><dt>${t('Pasos')}</dt><dd>${w.steps.length}</dd></div>
      </dl>
      <div class="detail-profile">${profileSvg(w.steps, ftp)}</div>
      <div class="zone-bar" aria-label="${t('Tiempo por zona')}">
        ${zoneTime.map((t, z) => t ? `<span class="z${z}" style="flex:${t}" title="Z${z}: ${clock(t)}"></span>` : '').join('')}
      </div>
      <ol class="step-list">
        ${w.steps.map((st, i) => `
          <li>
            <span class="sw z${st.startW === undefined ? 0 : powerZone(((st.startW ?? 0) + (st.endW ?? st.startW ?? 0)) / 2, ftp)}"></span>
            <span class="sl-idx">${i + 1}</span>
            <span class="sl-name">${escapeHtml(st.label ? t(st.label) : st.kind)}</span>
            <span class="sl-dur">${clock(st.duration)}</span>
            <span class="sl-w">${st.startW === undefined ? t('Libre')
              : st.endW !== undefined && Math.round(st.endW) !== Math.round(st.startW) ? `${num(st.startW)} → ${num(st.endW)} W` : `${num(st.startW)} W`}</span>
          </li>`).join('')}
      </ol>
      <footer class="detail-actions">
        <button class="btn primary big" data-start="${escapeHtml(w.id)}">${icon('map')} ${t('Elegir mapa y empezar')}</button>
        <a class="btn" href="#/editor/${encodeURIComponent(w.id)}">${icon(w.source === 'builtin' ? 'copy' : 'edit')} ${w.source === 'builtin' ? t('Copiar y editar') : t('Editar')}</a>
        <span class="muted small">${source === 'real' ? t('Con tus dispositivos: el rodillo pone la resistencia y el potenciómetro manda la potencia.') : t('Con el banco simulado: añade tus dispositivos en Dispositivos.')}</span>
      </footer>
    </article>`;
}
