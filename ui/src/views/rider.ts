// Pantalla «Ciclista»: colores del casco, la piel, la bici, las llantas, el maillot y el culotte.
import { t } from '../i18n';
import { bridge } from '../bridge';
import { store } from '../store';
import { icon } from '../icons';
import { flash } from '../main';
import type { AppState, Avatar } from '../types';
import { createRiderPreview } from '../world/preview';
import { lookFromAvatar } from '../world/rider';

type Part = keyof Avatar;

const NAMES: Record<string, string> = {
  '#ffffff': 'blanco', '#11161f': 'negro', '#e63946': 'rojo', '#ff8c42': 'naranja', '#f5c518': 'amarillo', '#3cc26f': 'verde',
  '#2a9d8f': t('verde azulado'), '#2b6cff': 'azul', '#1d3a8a': t('azul marino'), '#a855f7': 'morado', '#ff4d9d': 'rosa', '#8a8f9c': 'gris',
  '#1d2433': t('negro azulado'), '#26303f': t('gris oscuro'), '#4a5568': t('gris pizarra'),
  '#fbe0c8': t('piel muy clara'), '#f1c7a0': t('piel clara'), '#e8b48a': t('piel clara media'), '#d49a6a': t('piel media'), '#c68b5e': t('piel morena clara'),
  '#a8714a': t('piel morena'), '#8d5a3b': t('piel morena oscura'), '#6b4229': t('piel oscura'), '#4f3020': t('piel muy oscura'), '#3a2318': t('piel muy oscura intensa'),
};

const KIT = ['#ffffff', '#11161f', '#e63946', '#ff8c42', '#f5c518', '#3cc26f', '#2a9d8f', '#2b6cff', '#1d3a8a', '#a855f7', '#ff4d9d', '#8a8f9c'];
const PARTS: { id: Part; name: string; swatches: string[] }[] = [
  { id: 'helmet', name: t('Casco'), swatches: KIT },
  { id: 'skin', name: t('Piel'), swatches: ['#fbe0c8', '#f1c7a0', '#e8b48a', '#d49a6a', '#c68b5e', '#a8714a', '#8d5a3b', '#6b4229', '#4f3020', '#3a2318'] },
  { id: 'jersey', name: t('Maillot'), swatches: KIT },
  { id: 'bib', name: t('Culotte'), swatches: ['#11161f', '#1d2433', '#26303f', '#1d3a8a', '#4a5568', '#ffffff', '#e63946', '#2a9d8f', '#a855f7', '#f5c518'] },
  { id: 'bike', name: t('Cuadro de la bici'), swatches: KIT },
  { id: 'rims', name: t('Rines'), swatches: KIT },
];
export const DEFAULT_AVATAR: Avatar = { helmet: '#ffffff', skin: '#e8b48a', bike: '#2b6cff', rims: '#ff4d6d', jersey: '#f5c518', bib: '#1d2433' };

export function renderRiderPage(root: HTMLElement): () => void {
  const s = store.get();
  const saved: Avatar = { ...DEFAULT_AVATAR, ...s.world?.avatar };
  let av: Avatar = { ...saved };
  const dirty = () => PARTS.some((p) => av[p.id] !== saved[p.id]);

  root.innerHTML = `
    <div class="page rider-page">
      <header class="page-head row">
        <div>
          <h1>${t('Tu ciclista')}</h1>
          <p class="lede">${t('Elige los colores con los que sales en el mundo 3D. Se guardan en este equipo, junto a tu perfil.')}</p>
        </div>
        <div class="actions">
          <button class="btn" id="rnd">${icon('dice')} ${t('Colores al azar')}</button>
          <button class="btn" id="reset">${icon('reset')} ${t('Por defecto')}</button>
          <button class="btn primary" id="save" disabled>${icon('save')} ${t('Guardar')}</button>
        </div>
      </header>
      <div class="rider-layout">
        <div class="rider-stage panel"><canvas id="rider-preview" aria-label="${t('Vista previa del ciclista')}" role="img"></canvas></div>
        <div class="rider-parts">
          ${PARTS.map((p) => `
            <fieldset class="panel color-part" data-part="${p.id}">
              <legend>${p.name}</legend>
              <div class="swatches">
                ${p.swatches.map((c) => `<button type="button" class="swatch" data-color="${c}" style="--c:${c}" aria-label="${p.name}: ${NAMES[c] ?? c}" title="${NAMES[c] ?? c}"></button>`).join('')}
                <label class="swatch custom" title="${t('Otro color')}">${icon('palette')}<input type="color" aria-label="${t('{0}: otro color', p.name)}"></label>
              </div>
            </fieldset>`).join('')}
        </div>
      </div>
    </div>`;

  const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector(sel) as T;
  let preview: ReturnType<typeof createRiderPreview> | null = null;
  try {
    preview = createRiderPreview($<HTMLCanvasElement>('#rider-preview'), lookFromAvatar(av), matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch {
    $('.rider-stage').innerHTML = `<p class="empty">${t('No se pudo mostrar la vista previa 3D en este equipo.')}</p>`;
  }

  function sync() {
    for (const p of PARTS) {
      const box = $(`[data-part="${p.id}"]`);
      let match = false;
      box.querySelectorAll<HTMLButtonElement>('.swatch[data-color]').forEach((b) => {
        const on = b.dataset.color!.toLowerCase() === av[p.id].toLowerCase();
        b.setAttribute('aria-pressed', String(on));
        match ||= on;
      });
      const custom = box.querySelector<HTMLLabelElement>('.swatch.custom')!;
      custom.classList.toggle('on', !match);
      custom.style.setProperty('--c', av[p.id]);
      custom.querySelector('input')!.value = av[p.id];
    }
    preview?.setLook(lookFromAvatar(av));
    $<HTMLButtonElement>('#save').disabled = !dirty();
  }

  root.querySelectorAll<HTMLElement>('.color-part').forEach((box) => {
    const part = box.dataset.part as Part;
    box.querySelectorAll<HTMLButtonElement>('.swatch[data-color]').forEach((b) =>
      b.addEventListener('click', () => { av = { ...av, [part]: b.dataset.color! }; sync(); }));
    box.querySelector<HTMLInputElement>('input[type=color]')!.addEventListener('input', (e) => {
      av = { ...av, [part]: (e.target as HTMLInputElement).value }; sync();
    });
  });
  $('#reset').addEventListener('click', () => { av = { ...DEFAULT_AVATAR }; sync(); });
  $('#rnd').addEventListener('click', () => {
    const r = (xs: string[]) => xs[Math.floor(Math.random() * xs.length)];
    av = { helmet: r(KIT), skin: av.skin, jersey: r(KIT), bib: r(PARTS[3].swatches), bike: r(KIT), rims: r(KIT) };
    sync();
  });
  $('#save').addEventListener('click', async () => {
    try {
      store.set(await bridge.request<AppState>('world.save', { avatar: av }));
      Object.assign(saved, av);
      sync();
      flash(t('Colores guardados: así saldrás en el mundo 3D'));
    } catch (e) { flash((e as Error).message, 'error'); }
  });
  sync();

  return () => preview?.dispose();
}
