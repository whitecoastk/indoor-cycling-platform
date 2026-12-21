import { t } from '../i18n';
import { store } from '../store';
import { icon } from '../icons';
import { profileSvg } from '../chart';
import { clock, date, duration, escapeHtml, num } from '../format';
import { startRide } from './workouts';

export function renderHome(root: HTMLElement) {
  const s = store.get();
  const p = s.profile;
  const recent = s.history.slice(0, 4);
  const picks = s.workouts.slice(0, 4);
  const real = s.rideSource === 'real';

  root.innerHTML = `
    <div class="page home">
      <header class="page-head">
        <h1>${t('Hola, {0}', escapeHtml(p.name))}</h1>
        <p class="lede">FTP ${num(p.ftpW)} W · ${num(p.ftpW / p.weightKg, 2)} W/kg · ${num(p.weightKg, 1)} kg</p>
      </header>

      ${!s.hasProfile ? `
        <section class="notice-row">
          ${icon('profile')}
          <div><strong>${t('Configura tu perfil antes de entrenar.')}</strong> ${t('El FTP y el peso fijan los objetivos, las zonas y la velocidad virtual.')}</div>
          <a class="btn primary" href="#/perfil">${t('Ir al perfil')}</a>
        </section>` : ''}

      <div class="home-grid">
        <section class="panel">
          <div class="panel-head">
            <h2>${t('Empezar')}</h2>
            <a class="link" href="#/entrenamientos">${t('Todos los entrenamientos')} ${icon('chevron')}</a>
          </div>
          <ul class="quick-list">
            <li>
              <button class="quick" data-start="">
                <span class="quick-thumb free">${icon('route')}</span>
                <span class="quick-text"><strong>${t('Paseo libre')}</strong><span>${t('Sin objetivo · pendiente ajustable')}</span></span>
                ${icon('play', 'go')}
              </button>
            </li>
            ${picks.map((w) => `
              <li>
                <button class="quick" data-start="${escapeHtml(w.id)}">
                  <span class="quick-thumb">${profileSvg(w.steps, p.ftpW, { gap: false })}</span>
                  <span class="quick-text"><strong>${escapeHtml(t(w.name))}</strong><span>${duration(w.totalSeconds)} · TSS ${num(w.estimatedTss)}</span></span>
                  ${icon('play', 'go')}
                </button>
              </li>`).join('')}
          </ul>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>${t('Últimas actividades')}</h2>
            <a class="link" href="#/historial">${t('Historial')} ${icon('chevron')}</a>
          </div>
          ${recent.length ? `<ul class="recent">${recent.map((h) => `
            <li>
              <div><strong>${escapeHtml(t(h.name))}</strong>${h.simulated ? `<span class="tag sim">${t('Simulado')}</span>` : ''}<span class="muted">${date(h.startedAt)}</span></div>
              <dl class="mini-stats">
                <div><dt>${t('Tiempo')}</dt><dd>${clock(h.durationSeconds)}</dd></div>
                <div><dt>NP</dt><dd>${num(h.normalizedPower)} W</dd></div>
                <div><dt>TSS</dt><dd>${num(h.tss)}</dd></div>
              </dl>
            </li>`).join('')}</ul>`
          : `<p class="empty">${t('Aún no hay actividades. Al terminar un entrenamiento se guarda aquí con su archivo FIT.')}</p>`}
        </section>

        <section class="panel span-2">
          <div class="panel-head"><h2>${t('Sensores')}</h2><a class="link" href="#/dispositivos">${t('Dispositivos')} ${icon('chevron')}</a></div>
          ${real
            ? `<ul class="transport-strip">${s.devices.map((d) => `
              <li class="${d.state === 'Connected' ? 'ready' : 'pending'}">
                ${icon(d.kind === 'HeartRateMonitor' ? 'heart' : d.kind === 'SmartTrainer' ? 'gauge' : 'power')}
                <span><strong>${escapeHtml(t(d.name))}</strong><span class="muted">${d.state === 'Connected' ? t('Conectado') : d.state === 'Lost' || d.state === 'Reconnecting' ? t('Reconectando…') : t('Conectando…')}</span></span>
              </li>`).join('')}</ul>`
            : `<p class="muted">${t('Aún no has añadido tu rodillo, potenciómetro ni banda. Hasta entonces los entrenamientos usan el banco simulado y quedan marcados como <span class="tag sim">Simulado</span> en el FIT y en el historial.')}</p>
               <a class="btn" href="#/dispositivos">${icon('scan')} ${t('Buscar dispositivos')}</a>`}
        </section>

        <section class="panel span-2 bench-teaser">
          <div class="panel-head"><h2>${t('Prueba de rendimiento')}</h2></div>
          <p class="muted">${t('Comprueba si el mundo 3D va fluido en este equipo: un ciclista automático recorre varios mapas y se miden los fps. No guarda ninguna actividad.')}</p>
          <div><a class="btn" href="#/prueba">${icon('gauge')} ${t('Abrir la prueba')}</a></div>
        </section>
      </div>
    </div>`;

  root.querySelectorAll<HTMLButtonElement>('[data-start]').forEach((b) =>
    b.addEventListener('click', () => startRide(b.dataset.start || null, b)));
}
