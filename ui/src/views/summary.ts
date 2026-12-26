import { t } from '../i18n';
import { bridge } from '../bridge';
import { store } from '../store';
import { icon } from '../icons';
import { clock, date, escapeHtml, num } from '../format';
import { uploadControls, wireUploadControls } from './connections';

export function renderSummary(root: HTMLElement) {
  const s = store.get();
  const sum = s.lastSummary;
  if (!sum) { location.hash = '#/historial'; return; }
  const e = sum.entry;
  const ok = e.fitValid && sum.fitProblems.length === 0;

  root.innerHTML = `
    <div class="page summary">
      <header class="page-head">
        <h1>${escapeHtml(t(e.name))} ${e.simulated ? `<span class="tag sim">${t('Simulado')}</span>` : ''}</h1>
        <p class="lede">${date(e.startedAt)} · ${sum.laps === 1 ? t('1 vuelta') : t('{0} vueltas', sum.laps)}</p>
      </header>
      <section class="panel">
        <dl class="stat-grid">
          <div><dt>${t('Tiempo')}</dt><dd>${clock(e.durationSeconds)}</dd></div>
          <div><dt>${t('Distancia')}</dt><dd>${num(e.distanceM / 1000, 2)}<small>km</small></dd></div>
          <div><dt>${t('Potencia media')}</dt><dd>${num(e.avgPower)}<small>W</small></dd></div>
          <div><dt>${t('Potencia normalizada')}</dt><dd>${num(e.normalizedPower)}<small>W</small></dd></div>
          <div><dt>TSS</dt><dd>${num(e.tss)}</dd></div>
          <div><dt>IF</dt><dd>${num(e.normalizedPower && s.profile.ftpW ? e.normalizedPower / s.profile.ftpW : undefined, 2)}</dd></div>
          <div><dt>${t('FC media')}</dt><dd>${num(e.avgHeartRate)}<small>${t('ppm')}</small></dd></div>
          <div><dt>${t('Energía')}</dt><dd>${num(e.kcal)}<small>kcal</small></dd></div>
        </dl>
      </section>
      <section class="panel fit-panel ${ok ? 'ok' : 'bad'}">
        ${icon(ok ? 'fit' : 'warn')}
        <div>
          <strong>${ok ? t('Archivo FIT guardado y validado') : t('El archivo FIT tiene problemas')}</strong>
          ${bridge.phone ? '' : `<p class="muted"><code>${escapeHtml(e.fitPath)}</code></p>`}
          ${sum.fitProblems.length ? `<ul class="problems">${sum.fitProblems.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>` : ''}
          ${e.simulated ? `<p class="muted small">${t('Contiene datos simulados: no se sube solo a tus plataformas para no ensuciar tu historial.')}</p>`
            : (s.sync.intervals.connected || s.sync.strava.connected) ? '' : `<p class="muted small">${t('Puedes subirlo a Garmin Connect, Strava o Intervals.icu. Configura la subida automática en <a href="#/conexiones">Conexiones</a>.')}</p>`}
          <div class="uploads">${uploadControls(e, s.sync, { verbose: true })}</div>
        </div>
        ${bridge.phone ? '' : `<button class="btn" id="copy">${icon('check')} ${t('Copiar ruta')}</button>`}
      </section>
      <div class="actions">
        <a class="btn primary big" href="#/inicio">${icon('home')} ${t('Volver al inicio')}</a>
        <a class="btn big" href="#/historial">${icon('history')} ${t('Ver historial')}</a>
      </div>
    </div>`;

  wireUploadControls(root);
  root.querySelector('#copy')?.addEventListener('click', async (ev) => {
    const b = ev.currentTarget as HTMLButtonElement;
    await navigator.clipboard.writeText(e.fitPath).catch(() => {});
    b.innerHTML = `${icon('check')} ${t('Copiada')}`;
  });
}
