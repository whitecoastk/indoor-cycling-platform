// Selector de mapa: se abre al empezar un paseo libre o un entrenamiento.
import { t } from '../i18n';
import { icon } from '../icons';
import { escapeHtml, num } from '../format';
import type { WorkoutInfo } from '../types';
import { bridge } from '../bridge';
import { flash } from '../main';
import {
  ROUTES, THEME_NAMES, buildRoute, elevationPath, forgetImported, importedRoutes, isImportedId, newSeed, randomRoute,
  attachOsm, registerImported, routeById, type ImportedRouteDto, type OsmData, type Route, type RouteDef, type Theme,
} from '../world/route';

export const THEME_COLORS: Record<RouteDef['theme'], string> = {
  isla: '#2f8fd8', barrio: '#7cc95a', bosque: '#3f8a3c', desierto: '#e2a35c', selva: '#1fa37a',
};

const built = new Map<string, Route>();
export function routeInfo(def: RouteDef): Route {
  let r = built.get(def.id);
  if (!r || r.def !== def) { r = buildRoute(def); built.set(def.id, r); }
  return r;
}

/** Trae del núcleo las rutas importadas y las registra para el mundo. */
export async function loadImportedRoutes(): Promise<RouteDef[]> {
  const list = await bridge.request<ImportedRouteDto[]>('routes.list');
  for (const d of importedRoutes()) if (!list.some((x) => x.info.id === d.id)) forgetImported(d.id);
  return list.map(registerImported);
}

/** Asegura que una ruta importada esté cargada antes de crear el mundo. False si ya no existe. */
export async function ensureRoute(id?: string | null): Promise<boolean> {
  if (!isImportedId(id)) return true;
  let def = routeById(id);
  if (def.id !== id) {
    try { def = registerImported(await bridge.request<ImportedRouteDto>('routes.get', { id })); }
    catch { return false; }
  }
  // Edificios de OpenStreetMap ya descargados: se leen del disco (no hace falta internet).
  if (def.hasOsm && !def.osm) {
    try { attachOsm(def.id, await bridge.request<OsmData | null>('routes.osm.get', { id })); }
    catch { /* sin edificios: el mundo se construye con el paisaje del tema */ }
  }
  return true;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Trazado visto desde arriba (viewBox 0 0 100 100). */
function planPath(r: Route): string {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of r.samples) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const k = 84 / Math.max(maxX - minX, maxZ - minZ), ox = (100 - (maxX - minX) * k) / 2, oz = (100 - (maxZ - minZ) * k) / 2;
  const pts = r.samples.filter((_, i) => i % 8 === 0).map((p) => `${(ox + (p.x - minX) * k).toFixed(1)} ${(oz + (p.z - minZ) * k).toFixed(1)}`);
  return `M${pts.join('L')}Z`;
}

function card(def: RouteDef, selected: boolean, random = false): string {
  const r = routeInfo(def);
  const mine = !!def.track;
  return `
    <label class="route-card${random ? ' random' : ''}${mine ? ' imported' : ''}" style="--theme:${THEME_COLORS[def.theme]}">
      <input type="radio" name="route" value="${escapeHtml(def.id)}" ${selected ? 'checked' : ''}>
      <svg class="rc-plan" viewBox="0 0 100 100" aria-hidden="true"><path d="${planPath(r)}"/></svg>
      <span class="rc-body">
        <span class="rc-theme">${random ? `${icon('dice')} ${t('Al azar · {0}', THEME_NAMES[def.theme])}` : mine ? `${icon('route')} ${t('Tu ruta · {0}', THEME_NAMES[def.theme])}` : THEME_NAMES[def.theme]}</span>
        <span class="rc-name">${escapeHtml(def.name)}</span>
        <span class="rc-meta">${(mine && r.turnS !== null ? t('{0} km (ida y vuelta) · {1} m de desnivel · {2}', num(r.length / 1000, 1), num(r.climbM), t(def.terrain)) : t('{0} km · {1} m de desnivel · {2}', num(r.length / 1000, 1), num(r.climbM), t(def.terrain)))}</span>
        <span class="rc-blurb">${escapeHtml(def.blurb)}</span>
        ${mine ? `<span class="rc-tools">
          <select data-theme="${escapeHtml(def.id)}" aria-label="${t('Paisaje de {0}', escapeHtml(def.name))}">
            ${(Object.keys(THEME_NAMES) as Theme[]).map((th) => `<option value="${th}" ${th === def.theme ? 'selected' : ''}>${t('Paisaje: {0}', THEME_NAMES[th])}</option>`).join('')}
          </select>
          <button type="button" class="btn small${def.hasOsm ? ' on' : ''}" data-osm="${escapeHtml(def.id)}" aria-pressed="${!!def.hasOsm}"
            title="${def.hasOsm ? t('Quitar los edificios, parques y agua reales y volver al paisaje del tema') : t('Descarga de OpenStreetMap los edificios a 150 m de la ruta y los parques, bosques y agua a 250 m. Se manda el trazado a overpass-api.de; necesita internet y puede tardar unos minutos.')}">
            ${icon('building')} ${def.hasOsm ? t('Ciudad real') : t('Traer ciudad real')}</button>
          ${def.hasOsm ? `<button type="button" class="icon-btn small" data-osm-refresh="${escapeHtml(def.id)}" aria-label="${t('Volver a descargar de OpenStreetMap')}" title="${t('Volver a descargar de OpenStreetMap: edificios, parques y agua')}">${icon('reset')}</button>` : ''}
          <button type="button" class="icon-btn small" data-del="${escapeHtml(def.id)}" aria-label="${t('Borrar {0}', escapeHtml(def.name))}" title="${t('Borrar ruta')}">${icon('trash')}</button>
        </span>` : ''}
      </span>
      <svg class="rc-elev" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path d="${elevationPath(r, 8)}"/></svg>
    </label>`;
}

/** Abre el selector. Devuelve el id del mapa, o undefined si se cancela. */
export async function chooseRoute(opts: { workout?: WorkoutInfo; lastId?: string }): Promise<string | undefined> {
  let mine: RouteDef[] = [];
  try { mine = await loadImportedRoutes(); } catch { /* sin rutas propias: se sigue con el catálogo */ }
  return new Promise((resolve) => {
    const last = routeById(opts.lastId);
    let rand = opts.lastId?.startsWith('azar:') ? last : randomRoute(newSeed());
    const dlg = document.createElement('dialog');
    dlg.className = 'route-picker';
    dlg.setAttribute('aria-labelledby', 'rp-title');
    const selectedId = () => dlg.querySelector<HTMLInputElement>('input[name=route]:checked')?.value ?? ROUTES[0].id;
    const draw = (sel: string) => {
      dlg.innerHTML = `
        <form method="dialog" class="rp-form">
          <header class="rp-head">
            <div>
              <h2 id="rp-title">${icon('map')} ${t('Elige el mapa')}</h2>
              <p class="muted">${opts.workout
                ? `${t('Para «{0}». En ERG el rodillo mantiene tus vatios: el mapa es el paisaje.', escapeHtml(opts.workout.name))}`
                : t('Paseo libre: las cuestas del mapa se mandan al rodillo (se puede quitar durante la salida).')}</p>
            </div>
            <button type="button" class="icon-btn" id="rp-close" aria-label="${t('Cerrar')}">${icon('close')}</button>
          </header>
          <div class="rp-grid" role="radiogroup" aria-label="${t('Mapas')}">
            ${mine.map((d) => card(d, d.id === sel)).join('')}
            ${ROUTES.map((d) => card(d, d.id === sel)).join('')}
            ${card(rand, rand.id === sel, true)}
          </div>
          <footer class="rp-foot">
            <button type="button" class="btn" id="rp-reroll">${icon('dice')} ${t('Otra ruta al azar')}</button>
            <button type="button" class="btn" id="rp-import" title="${t('Recorrido real de Strava, Komoot, Garmin, RideWithGPS…')}">${icon('import')} ${t('Importar GPX o FIT')}</button>
            <input type="file" id="rp-file" accept=".gpx,.fit" hidden>
            <span class="spacer"></span>
            <button type="button" class="btn" id="rp-cancel">${t('Cancelar')}</button>
            <button type="submit" class="btn primary big" id="rp-go" value="go">${icon('play')} ${t('Empezar')}</button>
          </footer>
        </form>`;
      dlg.querySelector('#rp-reroll')!.addEventListener('click', () => {
        rand = randomRoute(newSeed());
        draw(rand.id);
        dlg.querySelector<HTMLInputElement>(`input[value="${rand.id}"]`)?.focus();
      });
      const file = dlg.querySelector<HTMLInputElement>('#rp-file')!;
      dlg.querySelector('#rp-import')!.addEventListener('click', () => file.click());
      file.addEventListener('change', async () => {
        const f = file.files?.[0];
        if (!f) return;
        const btn = dlg.querySelector<HTMLButtonElement>('#rp-import')!;
        btn.disabled = true; btn.innerHTML = `${icon('loading')} ${t('Importando…')}`;
        try {
          if (f.size > 25 * 1024 * 1024) throw new Error(t('El archivo pesa más de 25 MB.'));
          const dto = await bridge.request<ImportedRouteDto>('routes.import', { fileName: f.name, data: toBase64(await f.arrayBuffer()) });
          const def = registerImported(dto);
          mine = [def, ...mine.filter((d) => d.id !== def.id)];
          flash(`${t('«{0}» importada: {1} km, {2} m de desnivel.{3}', def.name, num(dto.info.lengthM / 1000, 1), num(dto.info.climbM), dto.info.hasElevation ? '' : t(' El archivo no trae altitud: será llana.'))}`);
          draw(def.id);
        } catch (e) {
          flash((e as Error).message, 'error');
          btn.disabled = false; btn.innerHTML = `${icon('import')} ${t('Importar GPX o FIT')}`;
        }
      });
      dlg.querySelectorAll<HTMLSelectElement>('select[data-theme]').forEach((s) => s.addEventListener('change', async () => {
        try {
          const def = registerImported(await bridge.request<ImportedRouteDto>('routes.update', { id: s.dataset.theme, theme: s.value }));
          mine = mine.map((d) => d.id === def.id ? def : d);
          draw(def.id);
        } catch (e) { flash((e as Error).message, 'error'); }
      }));
      const fetchOsm = async (def: RouteDef, b: HTMLButtonElement) => {
        b.disabled = true; b.innerHTML = `${icon('loading', 'spin')} ${t('Descargando de OpenStreetMap…')}`;
        const data = await bridge.request<OsmData>('routes.osm.fetch', { id: def.id });
        attachOsm(def.id, data);
        const water = (data.areas ?? []).filter((a) => a.k === 'water').length + (data.waterways ?? []).length;
        const green = (data.areas ?? []).length - (data.areas ?? []).filter((a) => a.k === 'water').length;
        flash(data.buildings.length || green || water
          ? t('De OpenStreetMap junto a «{0}»: {1} edificios, {2} zonas verdes y {3} de agua.', def.name, num(data.buildings.length), num(green), num(water))
          : t('OpenStreetMap no tiene edificios junto a «{0}»; se queda el paisaje del tema.', def.name));
      };
      dlg.querySelectorAll<HTMLButtonElement>('button[data-osm]').forEach((b) => b.addEventListener('click', async (ev) => {
        ev.preventDefault();
        const def = mine.find((d) => d.id === b.dataset.osm);
        if (!def) return;
        const keep = selectedId();
        try {
          if (def.hasOsm) {
            await bridge.request('routes.osm.delete', { id: def.id });
            attachOsm(def.id, null);
          } else await fetchOsm(def, b);
          draw(keep);
        } catch (e) { flash((e as Error).message, 'error'); draw(keep); }
      }));
      dlg.querySelectorAll<HTMLButtonElement>('button[data-osm-refresh]').forEach((b) => b.addEventListener('click', async (ev) => {
        ev.preventDefault();
        const def = mine.find((d) => d.id === b.dataset.osmRefresh);
        if (!def) return;
        const keep = selectedId();
        try { await fetchOsm(def, b); draw(keep); } catch (e) { flash((e as Error).message, 'error'); draw(keep); }
      }));
      dlg.querySelectorAll<HTMLButtonElement>('button[data-del]').forEach((b) => b.addEventListener('click', async (ev) => {
        ev.preventDefault();
        const def = mine.find((d) => d.id === b.dataset.del);
        if (!def || !confirm(`${t('¿Borrar la ruta «{0}»? El archivo original no se toca.', def.name)}`)) return;
        try {
          await bridge.request('routes.delete', { id: def.id });
          forgetImported(def.id);
          mine = mine.filter((d) => d.id !== def.id);
          draw(selectedId() === def.id ? ROUTES[0].id : selectedId());
        } catch (e) { flash((e as Error).message, 'error'); }
      }));
      const close = () => dlg.close('cancel');
      dlg.querySelector('#rp-cancel')!.addEventListener('click', close);
      dlg.querySelector('#rp-close')!.addEventListener('click', close);
      const go = dlg.querySelector<HTMLButtonElement>('#rp-go')!;
      const label = () => { go.innerHTML = `${icon('play')} ${t('Empezar en {0}', escapeHtml(routeById(selectedId()).name))}`; };
      dlg.querySelectorAll('input[name=route]').forEach((i) => i.addEventListener('change', label));
      label();
    };
    const known = ROUTES.some((r) => r.id === last.id) || mine.some((r) => r.id === last.id) || last.id === rand.id;
    draw(known ? last.id : ROUTES[0].id);
    dlg.addEventListener('close', () => {
      const ok = dlg.returnValue === 'go';
      const id = selectedId();
      dlg.remove();
      resolve(ok ? id : undefined);
    });
    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector<HTMLInputElement>('input[name=route]:checked')?.focus();
  });
}
