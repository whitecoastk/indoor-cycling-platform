import { t } from '../i18n';
import { bridge } from '../bridge';
import { store } from '../store';
import { icon } from '../icons';
import { clock, date, escapeHtml, num } from '../format';
import { uploadControls, wireUploadControls } from './connections';

export function renderHistory(root: HTMLElement) {
  const s = store.get();
  const h = s.history;
  root.innerHTML = `
    <div class="page history">
      <header class="page-head">
        <h1>${t('Historial')}</h1>
        ${bridge.phone ? '' : `<p class="lede">${t('Archivos FIT en <code>{0}</code>', `${escapeHtml(s.dataDir)}\\activities`)}</p>`}
      </header>
      ${h.length ? `
      <section class="panel flush">
        <table class="table data">
          <thead><tr>
            <th scope="col">${t('Fecha')}</th><th scope="col">${t('Actividad')}</th><th scope="col" class="n">${t('Tiempo')}</th>
            <th scope="col" class="n">${t('Distancia')}</th><th scope="col" class="n">${t('Media')}</th><th scope="col" class="n">NP</th>
            <th scope="col" class="n">TSS</th><th scope="col" class="n">${t('FC')}</th><th scope="col">FIT</th><th scope="col">${t('Subidas')}</th>
          </tr></thead>
          <tbody>
            ${h.map((e) => `
              <tr>
                <td class="nowrap">${date(e.startedAt)}</td>
                <td>${escapeHtml(t(e.name))} ${e.simulated ? `<span class="tag sim">${t('Simulado')}</span>` : ''}</td>
                <td class="n" data-label="${t('Tiempo')}">${clock(e.durationSeconds)}</td>
                <td class="n" data-label="${t('Distancia')}">${num(e.distanceM / 1000, 1)} km</td>
                <td class="n" data-label="${t('Media')}">${num(e.avgPower)} W</td>
                <td class="n" data-label="NP">${num(e.normalizedPower)} W</td>
                <td class="n" data-label="TSS">${num(e.tss)}</td>
                <td class="n" data-label="${t('FC')}">${num(e.avgHeartRate)}</td>
                <td>${e.fitValid ? `<span class="fit ok" title="${escapeHtml(e.fitPath)}">${icon('fit')} ${t('Válido')}</span>` : `<span class="fit bad">${icon('warn')} ${t('Revisar')}</span>`}</td>
                <td class="uploads">${uploadControls(e, s.sync)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </section>` : `<p class="empty">${t('Aún no hay actividades. Cuando termines un entrenamiento, aparecerá aquí con su archivo FIT listo para Garmin Connect, Strava o Intervals.icu.')}</p>`}
    </div>`;
  wireUploadControls(root);
}
