import { t, lang, LANGS, setLang, type Lang } from '../i18n';
import { bridge } from '../bridge';
import { store } from '../store';
import { icon } from '../icons';
import { escapeHtml, num } from '../format';
import { flash } from '../main';
import { QUALITIES, isHd, setQuality } from '../world/quality';
import type { AppState, DisplayMode, Profile } from '../types';

const DISPLAYS: { id: DisplayMode; icon: string; name: string; hint: string }[] = [
  { id: 'near', icon: 'near', name: t('Monitor cerca'), hint: t('Hasta 1 m. Todas las cifras y detalles.') },
  { id: 'far', icon: 'far', name: t('Pantalla lejos'), hint: t('PC o TV a 2–3 m. Cifras muy grandes, menos texto.') },
  { id: 'laptop', icon: 'laptop', name: t('Laptop en la bici'), hint: t('Pantalla pequeña y cercana. Diseño compacto.') },
];

export function renderProfile(root: HTMLElement) {
  const s = store.get();
  const p = s.profile;
  const zones = p.hrZoneUpperBounds ?? s.zones;
  const custom = !!p.hrZoneUpperBounds;

  root.innerHTML = `
    <div class="page profile">
      <header class="page-head">
        <h1>${t('Perfil')}</h1>
        <p class="lede">${s.hasProfile ? t('Tus datos fijan los objetivos de los entrenamientos, las zonas y la velocidad virtual.') : t('Primero, tus datos: con ellos se calculan los objetivos, las zonas y la velocidad virtual.')}</p>
      </header>
      <form class="form" id="profile-form" novalidate>
        <section class="panel">
          <div class="panel-head"><h2>${t('Ciclista')}</h2></div>
          <div class="fields">
            <label class="field wide"><span>${t('Nombre')}</span><input name="name" value="${escapeHtml(p.name)}" required maxlength="40" autocomplete="off"></label>
            <label class="field"><span>FTP</span><span class="input-unit"><input name="ftpW" type="number" inputmode="numeric" min="50" max="600" step="1" value="${p.ftpW}" required><em>W</em></span></label>
            <label class="field"><span>${t('Peso')}</span><span class="input-unit"><input name="weightKg" type="number" min="30" max="200" step="0.1" value="${p.weightKg}" required><em>kg</em></span></label>
            <label class="field"><span>${t('Peso de la bici')}</span><span class="input-unit"><input name="bikeWeightKg" type="number" min="3" max="30" step="0.1" value="${p.bikeWeightKg}" required><em>kg</em></span></label>
            <div class="field readout"><span>${t('Relación')}</span><output id="wkg">${num(p.ftpW / p.weightKg, 2)} W/kg</output></div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>${t('Frecuencia cardiaca')}</h2>
            <button type="button" class="btn small" id="recalc">${icon('reset')} ${t('Calcular zonas desde la FC máxima')}</button></div>
          <div class="fields">
            <label class="field"><span>${t('FC máxima')}</span><span class="input-unit"><input name="maxHr" type="number" min="120" max="230" step="1" value="${p.maxHr}" required><em>${t('ppm')}</em></span></label>
            ${zones.map((z, i) => `
              <label class="field"><span><i class="swatch hz${i + 1}"></i>${t('Techo de Z{0}', i + 1)}</span><span class="input-unit"><input name="z${i}" type="number" min="60" max="230" step="1" value="${z}"><em>${t('ppm')}</em></span></label>`).join('')}
            <div class="field readout"><span><i class="swatch hz5"></i>Z5</span><output id="z5">${t('por encima de {0}', zones[3])}</output></div>
          </div>
          <p class="muted small" id="zone-note">${custom ? t('Zonas personalizadas.') : t('Zonas al 60 / 70 / 80 / 90 % de la FC máxima. Puedes ajustarlas.')}</p>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>${t('Pantalla de entrenamiento')}</h2></div>
          <div class="display-choice" role="radiogroup" aria-label="${t('Distancia a la pantalla')}">
            ${DISPLAYS.map((d) => `
              <label class="choice">
                <input type="radio" name="display" value="${d.id}" ${p.display === d.id ? 'checked' : ''}>
                <span class="choice-body">
                  ${icon(d.icon)}
                  <strong>${d.name}</strong>
                  <span class="muted">${d.hint}</span>
                  <span class="scale-demo ${d.id}"><b>245</b><i>W</i></span>
                </span>
              </label>`).join('')}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>${icon('globe')} ${t('Idioma')}</h2></div>
          <label class="field"><span>${t('Idioma de la interfaz')}</span>
            <select id="lang" lang="">${LANGS.map((l) => `<option value="${l.code}" lang="${l.locale}" ${l.code === lang ? 'selected' : ''}>${l.name}</option>`).join('')}</select>
          </label>
          <p class="muted small">${t('Cambia los textos, las cifras y las fechas. Los nombres de tus entrenamientos y rutas se quedan como los escribiste.')}</p>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>${t('Gráficos')}</h2></div>
          <label class="field"><span>${t('Tipo de calidad')}</span>
            <select id="quality">${QUALITIES.map((q) => `<option value="${q.id}" ${(q.id === 'alta') === isHd() ? 'selected' : ''}>${q.name}</option>`).join('')}</select>
          </label>
          ${QUALITIES.map((q) => `<p class="muted small"><strong>${q.name}:</strong> ${q.hint}</p>`).join('')}
          <p class="muted small">${t('Se aplica al abrir el siguiente mapa.')}</p>
        </section>

        ${bridge.phone ? '' : `<section class="panel">
          <div class="panel-head"><h2>${t('Datos')}</h2></div>
          <p class="muted">${t('Perfil, historial y archivos FIT se guardan en <code>{0}</code>. Para usar la app en otro PC basta con instalarla y crear allí otro perfil.', escapeHtml(s.dataDir))}</p>
        </section>`}

        <div class="form-footer">
          <p class="form-error" id="form-error" role="alert"></p>
          <button class="btn primary big" type="submit">${icon('check')} ${t('Guardar perfil')}</button>
        </div>
      </form>
    </div>`;

  const form = root.querySelector<HTMLFormElement>('#profile-form')!;
  root.querySelector<HTMLSelectElement>('#quality')!.addEventListener('change', (e) => setQuality((e.target as HTMLSelectElement).value));
  root.querySelector<HTMLSelectElement>('#lang')!.addEventListener('change', (e) => setLang((e.target as HTMLSelectElement).value as Lang));
  const val = (n: string) => Number((form.elements.namedItem(n) as HTMLInputElement).value);
  let customZones = custom;

  form.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (/^z\d$/.test(el.name)) { customZones = true; root.querySelector('#zone-note')!.textContent = t('Zonas personalizadas.'); }
    if (el.name === 'maxHr' && !customZones) fillZones(val('maxHr'));
    root.querySelector('#wkg')!.textContent = `${num(val('ftpW') / val('weightKg'), 2)} W/kg`;
    root.querySelector('#z5')!.textContent = `${t('por encima de {0}', val('z3'))}`;
  });

  function fillZones(max: number) {
    [0.6, 0.7, 0.8, 0.9].forEach((f, i) => { (form.elements.namedItem(`z${i}`) as HTMLInputElement).value = String(Math.floor(max * f)); });
    root.querySelector('#z5')!.textContent = `${t('por encima de {0}', Math.floor(max * 0.9))}`;
  }

  root.querySelector('#recalc')!.addEventListener('click', () => {
    customZones = false;
    fillZones(val('maxHr'));
    root.querySelector('#zone-note')!.textContent = t('Zonas al 60 / 70 / 80 / 90 % de la FC máxima. Puedes ajustarlas.');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = root.querySelector('#form-error')!;
    err.textContent = '';
    const profile: Profile = {
      name: (form.elements.namedItem('name') as HTMLInputElement).value.trim(),
      ftpW: val('ftpW'),
      weightKg: val('weightKg'),
      bikeWeightKg: val('bikeWeightKg'),
      maxHr: val('maxHr'),
      hrZoneUpperBounds: customZones ? [0, 1, 2, 3].map((i) => val(`z${i}`)) : undefined,
      display: (form.querySelector<HTMLInputElement>('input[name=display]:checked')?.value ?? 'near') as DisplayMode,
    };
    const btn = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
    btn.disabled = true;
    try {
      store.set(await bridge.request<AppState>('profile.save', profile));
      flash(t('Perfil guardado'));
      renderProfile(root);
    } catch (ex) {
      err.textContent = (ex as Error).message;
      btn.disabled = false;
    }
  });
}
