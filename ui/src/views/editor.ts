import { t } from '../i18n';
import { bridge } from '../bridge';
import { store } from '../store';
import { icon } from '../icons';
import { profileSvg } from '../chart';
import { clock, escapeHtml, num, powerZone } from '../format';
import { flash, navigate } from '../main';
import type { AppState, WorkoutInfo } from '../types';

// ---- Formato que guarda el núcleo (ICP.Core.Workouts) ----
type Target = { type: 'ftp'; fraction: number } | { type: 'watts'; value: number };
type Kind = 'warmup' | 'interval' | 'recovery' | 'cooldown' | 'steady' | 'freeRide';
interface WStep { item: 'step'; kind: Kind; durationSeconds: number; start?: Target | null; end?: Target | null; label?: string | null }
interface WRepeat { item: 'repeat'; count: number; steps: WStep[] }
interface Workout { name: string; description?: string | null; items: (WStep | WRepeat)[] }

// ---- Modelo del editor: valores en la unidad elegida (% FTP o W) ----
type Unit = 'ftp' | 'watts';
interface EStep { kind: Kind; label: string; dur: number; ramp: boolean; a: number; b: number }
interface ERepeat { repeat: true; count: number; steps: EStep[] }
type EBlock = EStep | ERepeat;

interface Model { id: string | null; source: string | null; name: string; description: string; unit: Unit; blocks: EBlock[] }

const KIND_NAMES: Record<Kind, string> = {
  warmup: t('Calentamiento'), interval: t('Intervalo'), recovery: t('Recuperación'), cooldown: t('Vuelta a la calma'), steady: t('Constante'), freeRide: t('Libre'),
};

/** Bloques prediseñados. Potencias en % del FTP; en vatios se convierten con tu FTP. */
const PRESETS: { id: string; name: string; hint: string; zone: number; make: () => EBlock }[] = [
  { id: 'warm', name: t('Calentamiento'), hint: '10 min · 45→75 %', zone: 2, make: () => step('warmup', t('Calentamiento'), 600, 45, 75) },
  { id: 'z1', name: t('Z1 Recuperación'), hint: '5 min · 50 %', zone: 1, make: () => step('recovery', t('Zona 1'), 300, 50) },
  { id: 'z2', name: t('Z2 Resistencia'), hint: '20 min · 68 %', zone: 2, make: () => step('steady', t('Zona 2'), 1200, 68) },
  { id: 'z3', name: t('Z3 Tempo'), hint: '10 min · 83 %', zone: 3, make: () => step('steady', t('Tempo'), 600, 83) },
  { id: 'ss', name: t('Sweet spot'), hint: '10 min · 90 %', zone: 3, make: () => step('interval', t('Sweet spot'), 600, 90) },
  { id: 'z4', name: t('Z4 Umbral'), hint: '8 min · 100 %', zone: 4, make: () => step('interval', t('Umbral'), 480, 100) },
  { id: 'z5', name: t('Z5 VO2máx'), hint: '3 min · 115 %', zone: 5, make: () => step('interval', t('VO2máx'), 180, 115) },
  { id: 'z6', name: t('Z6 Anaeróbico'), hint: '30 s · 150 %', zone: 6, make: () => step('interval', t('Sprint'), 30, 150) },
  {
    id: 'reps', name: t('Intervalos'), hint: '5 × (3 min 110 % + 3 min 50 %)', zone: 5,
    make: () => ({ repeat: true, count: 5, steps: [step('interval', t('Esfuerzo'), 180, 110), step('recovery', t('Recuperación'), 180, 50)] }),
  },
  { id: 'ramp', name: t('Rampa'), hint: '5 min · 60→95 %', zone: 3, make: () => step('steady', t('Rampa'), 300, 60, 95) },
  { id: 'free', name: t('Libre'), hint: t('10 min sin ERG'), zone: 0, make: () => step('freeRide', t('Libre'), 600, 0) },
  { id: 'cool', name: t('Vuelta a la calma'), hint: '8 min · 60→40 %', zone: 1, make: () => step('cooldown', t('Vuelta a la calma'), 480, 60, 40) },
];

let model: Model;
let previewTimer = 0;
let dirty = false;

function step(kind: Kind, label: string, dur: number, a: number, b?: number): EStep {
  return { kind, label, dur, ramp: b !== undefined && b !== a, a, b: b ?? a };
}

/** Valor en % FTP convertido a la unidad del modelo (los prediseñados vienen en %). */
function fromPct(pct: number): number {
  return model.unit === 'ftp' ? pct : Math.round((pct / 100) * ftp() / 5) * 5;
}

const ftp = () => store.get().profile.ftpW;
const isRepeat = (b: EBlock): b is ERepeat => 'repeat' in b;

function toUnit(t: Target | null | undefined, unit: Unit): number {
  if (!t) return 0;
  const w = t.type === 'ftp' ? t.fraction * ftp() : t.value;
  return unit === 'ftp' ? Math.round((w / ftp()) * 100) : Math.round(w);
}

function fromWorkout(id: string | null, source: string | null, w: Workout): Model {
  // Unidad: la que use la mayoría de los pasos (los ZWO e incluidos van en % FTP).
  let ftpCount = 0, wCount = 0;
  const all = w.items.flatMap((i) => (i.item === 'repeat' ? i.steps : [i]));
  all.forEach((s) => { if (s.start?.type === 'watts') wCount++; else if (s.start) ftpCount++; });
  const unit: Unit = wCount > ftpCount ? 'watts' : 'ftp';
  const conv = (s: WStep): EStep => {
    const a = toUnit(s.start, unit);
    const b = s.end ? toUnit(s.end, unit) : a;
    return { kind: s.kind, label: s.label ? t(s.label) : KIND_NAMES[s.kind], dur: s.durationSeconds, ramp: !!s.end && b !== a, a, b };
  };
  return {
    id, source, name: t(w.name), description: w.description ? t(w.description) : '', unit,
    blocks: w.items.map((i) => (i.item === 'repeat' ? { repeat: true as const, count: i.count, steps: i.steps.map(conv) } : conv(i))),
  };
}

function target(v: number): Target {
  return model.unit === 'ftp' ? { type: 'ftp', fraction: Math.round(v) / 100 } : { type: 'watts', value: Math.round(v) };
}

function toWorkout(): Workout {
  const conv = (s: EStep): WStep => s.kind === 'freeRide'
    ? { item: 'step', kind: 'freeRide', durationSeconds: s.dur, start: null, label: s.label || null }
    : { item: 'step', kind: s.kind, durationSeconds: s.dur, start: target(s.a), end: s.ramp ? target(s.b) : null, label: s.label || null };
  return {
    name: model.name, description: model.description || null,
    items: model.blocks.map((b) => (isRepeat(b) ? { item: 'repeat', count: b.count, steps: b.steps.map(conv) } : conv(b))),
  };
}

// ---- Dibujo ----

function zoneOf(s: EStep): number {
  if (s.kind === 'freeRide') return 0;
  const avg = (s.a + (s.ramp ? s.b : s.a)) / 2;
  return powerZone(model.unit === 'ftp' ? (avg / 100) * ftp() : avg, ftp());
}

function unitLabel() { return model.unit === 'ftp' ? '% FTP' : 'W'; }

function stepRow(s: EStep, path: string, index: string) {
  const free = s.kind === 'freeRide';
  const hint = free ? '' : model.unit === 'ftp'
    ? `≈ ${num((s.a / 100) * ftp())}${s.ramp ? `→${num((s.b / 100) * ftp())}` : ''} W`
    : `≈ ${num((s.a / ftp()) * 100)}${s.ramp ? `→${num((s.b / ftp()) * 100)}` : ''} %`;
  const max = model.unit === 'ftp' ? 300 : 2000, min = model.unit === 'ftp' ? 20 : 20;
  return `
    <li class="ed-step" data-path="${path}">
      <span class="sw z${zoneOf(s)}"></span>
      <span class="ed-idx">${index}</span>
      <label class="ed-field name"><span>${t('Nombre')}</span><input data-f="label" value="${escapeHtml(s.label)}" maxlength="40"></label>
      <label class="ed-field"><span>${t('Tipo')}</span>
        <select data-f="kind">${(Object.keys(KIND_NAMES) as Kind[]).map((k) => `<option value="${k}" ${k === s.kind ? 'selected' : ''}>${KIND_NAMES[k]}</option>`).join('')}</select>
      </label>
      <div class="ed-field dur"><span>${t('Duración')}</span>
        <span class="dur-inputs">
          <span class="input-unit"><input data-f="min" type="number" min="0" max="360" step="1" value="${Math.floor(s.dur / 60)}" aria-label="${t('Minutos')}"><em>min</em></span>
          <span class="input-unit"><input data-f="sec" type="number" min="0" max="59" step="5" value="${s.dur % 60}" aria-label="${t('Segundos')}"><em>s</em></span>
        </span>
      </div>
      ${free ? `<div class="ed-field target"><span>${t('Objetivo')}</span><p class="muted small">${t('Sin ERG: pedaleas a tu ritmo.')}</p></div>` : `
      <div class="ed-field target"><span>${t('Objetivo')} <label class="ramp-toggle"><input type="checkbox" data-f="ramp" ${s.ramp ? 'checked' : ''}> ${t('rampa')}</label></span>
        <span class="dur-inputs">
          <span class="input-unit"><input data-f="a" type="number" min="${min}" max="${max}" step="${model.unit === 'ftp' ? 1 : 5}" value="${s.a}" aria-label="${s.ramp ? t('Desde') : t('Objetivo')}"><em>${unitLabel()}</em></span>
          ${s.ramp ? `<span class="arrow">→</span><span class="input-unit"><input data-f="b" type="number" min="${min}" max="${max}" step="${model.unit === 'ftp' ? 1 : 5}" value="${s.b}" aria-label="${t('Hasta')}"><em>${unitLabel()}</em></span>` : ''}
        </span>
        <small class="muted conv" data-conv>${hint}</small>
      </div>`}
      <div class="ed-tools">
        <button type="button" class="icon-btn" data-act="up" title="${t('Subir')}" aria-label="${t('Subir')}">${icon('up')}</button>
        <button type="button" class="icon-btn" data-act="down" title="${t('Bajar')}" aria-label="${t('Bajar')}">${icon('down')}</button>
        <button type="button" class="icon-btn" data-act="dup" title="${t('Duplicar')}" aria-label="${t('Duplicar')}">${icon('copy')}</button>
        <button type="button" class="icon-btn danger" data-act="del" title="${t('Quitar')}" aria-label="${t('Quitar')}">${icon('trash')}</button>
      </div>
    </li>`;
}

function blocksHtml() {
  if (!model.blocks.length) return `<p class="empty">${t('Añade bloques desde la izquierda: calentamiento, zonas, intervalos…')}</p>`;
  return `<ol class="ed-blocks">${model.blocks.map((b, i) => isRepeat(b) ? `
    <li class="ed-repeat" data-path="${i}">
      <header>
        <span class="rep-title">${icon('repeat')} ${t('Repetir')}</span>
        <span class="input-unit rep-count"><input data-f="count" type="number" min="1" max="50" step="1" value="${b.count}" aria-label="${t('Repeticiones')}"><em>${t('veces')}</em></span>
        <span class="muted small">${clock(b.steps.reduce((a, s) => a + s.dur, 0) * b.count)} ${t('en total')}</span>
        <div class="ed-tools">
          <button type="button" class="btn ghost small" data-act="add-in">${icon('plus')} ${t('Paso')}</button>
          <button type="button" class="icon-btn" data-act="up" aria-label="${t('Subir')}">${icon('up')}</button>
          <button type="button" class="icon-btn" data-act="down" aria-label="${t('Bajar')}">${icon('down')}</button>
          <button type="button" class="icon-btn" data-act="dup" aria-label="${t('Duplicar')}">${icon('copy')}</button>
          <button type="button" class="icon-btn danger" data-act="del" aria-label="${t('Quitar')}">${icon('trash')}</button>
        </div>
      </header>
      <ol>${b.steps.map((s, j) => stepRow(s, `${i}.${j}`, `${i + 1}.${j + 1}`)).join('')}</ol>
    </li>` : stepRow(b, String(i), String(i + 1))).join('')}</ol>`;
}

function paintBlocks(root: HTMLElement) {
  root.querySelector('#ed-blocks')!.innerHTML = blocksHtml();
  schedulePreview(root);
}

function schedulePreview(root: HTMLElement) {
  clearTimeout(previewTimer);
  previewTimer = window.setTimeout(() => preview(root), 200);
}

async function preview(root: HTMLElement) {
  const box = root.querySelector<HTMLElement>('#ed-preview');
  if (!box) return;
  const save = root.querySelector<HTMLButtonElement>('#ed-save')!;
  if (!model.blocks.length) {
    box.innerHTML = `<p class="muted">${t('El perfil aparece aquí al añadir bloques.')}</p>`;
    save.disabled = true;
    return;
  }
  try {
    const r = await bridge.request<{ error?: string; info: WorkoutInfo }>('workouts.preview', { workout: toWorkout() });
    const w = r.info;
    box.innerHTML = `
      <div class="detail-profile">${profileSvg(w.steps, ftp())}</div>
      <dl class="stat-row">
        <div><dt>${t('Duración')}</dt><dd>${clock(w.totalSeconds)}</dd></div>
        <div><dt>${t('TSS previsto')}</dt><dd>${num(w.estimatedTss)}</dd></div>
        <div><dt>${t('IF previsto')}</dt><dd>${num(w.estimatedIf, 2)}</dd></div>
      </dl>
      ${r.error ? `<p class="form-error">${icon('warn')} ${escapeHtml(r.error)}</p>` : ''}`;
    save.disabled = !!r.error;
  } catch (e) {
    box.innerHTML = `<p class="form-error">${icon('warn')} ${escapeHtml((e as Error).message)}</p>`;
    save.disabled = true;
  }
}

function at(path: string): { list: EBlock[] | EStep[]; i: number; item: EBlock } {
  const [a, b] = path.split('.').map(Number);
  if (b === undefined) return { list: model.blocks, i: a, item: model.blocks[a] };
  const rep = model.blocks[a] as ERepeat;
  return { list: rep.steps, i: b, item: rep.steps[b] };
}

function setUnit(unit: Unit) {
  if (unit === model.unit) return;
  const f = ftp();
  const conv = (v: number) => unit === 'ftp' ? Math.round((v / f) * 100) : Math.round((v / 100) * f / 5) * 5;
  const each = (s: EStep) => { s.a = conv(s.a); s.b = conv(s.b); };
  model.blocks.forEach((b) => (isRepeat(b) ? b.steps.forEach(each) : each(b)));
  model.unit = unit;
}

// ---- Pantalla ----

export function renderEditor(root: HTMLElement, arg?: string) {
  const id = arg && arg !== 'nuevo' ? decodeURIComponent(arg) : null;
  root.innerHTML = `<div class="page"><p class="muted">${t('Cargando…')}</p></div>`;
  let alive = true;
  (async () => {
    if (id) {
      try {
        const r = await bridge.request<{ id: string; source: string; workout: Workout }>('workouts.get', { id });
        model = fromWorkout(r.id, r.source, r.workout);
        // Los incluidos se editan como copia.
        if (r.source === 'builtin') model = { ...model, id: null, source: null, name: `${t('{0} (copia)', model.name)}` };
      } catch (e) {
        flash((e as Error).message, 'error');
        navigate('entrenamientos');
        return;
      }
    } else {
      model = { id: null, source: null, name: '', description: '', unit: 'ftp', blocks: [] };
    }
    dirty = false;
    if (alive) build(root);
  })();
  return () => { alive = false; clearTimeout(previewTimer); };
}

function build(root: HTMLElement) {
  const editing = model.id && model.source === 'user';
  root.innerHTML = `
    <div class="page editor">
      <header class="page-head row">
        <div>
          <h1>${editing ? t('Editar entrenamiento') : model.source === 'zwo' ? t('Editar ZWO importado') : t('Nuevo entrenamiento')}</h1>
          <p class="lede">${t('Objetivos con tu FTP de {0} W. En % del FTP el entrenamiento se adapta solo si cambias el FTP.', num(ftp()))}</p>
        </div>
        <div class="actions">
          ${model.id ? `<button class="btn ghost" id="ed-delete">${icon('trash')} ${t('Borrar')}</button>` : ''}
          <a class="btn" href="#/entrenamientos${model.id ? `/${encodeURIComponent(model.id)}` : ''}" id="ed-cancel">${icon('close')} ${t('Cancelar')}</a>
          <button class="btn primary" id="ed-save">${icon('save')} ${t('Guardar')}</button>
        </div>
      </header>

      <section class="panel ed-meta">
        <div class="fields">
          <label class="field wide"><span>${t('Nombre')}</span><input id="ed-name" value="${escapeHtml(model.name)}" maxlength="80" placeholder="${t('p. ej. Umbral 4×8 min')}" autocomplete="off"></label>
          <label class="field wide"><span>${t('Descripción (opcional)')}</span><input id="ed-desc" value="${escapeHtml(model.description)}" maxlength="200" autocomplete="off"></label>
          <div class="field"><span>${t('Objetivos en')}</span>
            <div class="segmented" role="radiogroup" aria-label="${t('Unidad de los objetivos')}">
              <label><input type="radio" name="unit" value="ftp" ${model.unit === 'ftp' ? 'checked' : ''}><span>% FTP</span></label>
              <label><input type="radio" name="unit" value="watts" ${model.unit === 'watts' ? 'checked' : ''}><span>${t('Vatios')}</span></label>
            </div>
          </div>
        </div>
      </section>

      <div class="ed-layout">
        <aside class="panel ed-palette">
          <div class="panel-head"><h2>${t('Añadir bloque')}</h2></div>
          <ul>${PRESETS.map((p) => `
            <li><button type="button" class="preset" data-preset="${p.id}">
              <span class="sw z${p.zone}"></span>
              <span><strong>${p.name}</strong><small class="muted">${p.hint}</small></span>
              ${icon('plus')}
            </button></li>`).join('')}
          </ul>
        </aside>
        <section class="panel ed-main">
          <div id="ed-preview"></div>
          <div id="ed-blocks"></div>
        </section>
      </div>
    </div>`;

  const page = root.querySelector<HTMLElement>('.editor')!;
  paintBlocks(page);

  page.querySelector<HTMLInputElement>('#ed-name')!.addEventListener('input', (e) => { model.name = (e.target as HTMLInputElement).value; dirty = true; schedulePreview(page); });
  page.querySelector<HTMLInputElement>('#ed-desc')!.addEventListener('input', (e) => { model.description = (e.target as HTMLInputElement).value; dirty = true; });
  page.querySelectorAll<HTMLInputElement>('input[name=unit]').forEach((r) => r.addEventListener('change', () => {
    setUnit(r.value as Unit);
    paintBlocks(page);
  }));

  page.querySelector('.ed-palette')!.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-preset]');
    if (!b) return;
    const p = PRESETS.find((x) => x.id === b.dataset.preset)!;
    const block = p.make();
    const scale = (s: EStep) => { if (s.kind !== 'freeRide') { s.a = fromPct(s.a); s.b = fromPct(s.b); } };
    if (isRepeat(block)) block.steps.forEach(scale); else scale(block);
    model.blocks.push(block);
    dirty = true;
    paintBlocks(page);
    page.querySelector('.ed-blocks > li:last-child')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  const blocks = page.querySelector<HTMLElement>('#ed-blocks')!;
  blocks.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement | HTMLSelectElement;
    const row = input.closest<HTMLElement>('[data-path]');
    if (!row || !input.dataset.f) return;
    const { item } = at(row.dataset.path!);
    const v = Number(input.value);
    if (input.type === 'number' && (input.value === '' || Number.isNaN(v))) return; // a medio escribir
    dirty = true;
    if (isRepeat(item)) {
      if (input.dataset.f === 'count') item.count = Math.max(1, Math.min(50, Math.round(v) || 1));
      const sum = row.querySelector('header .muted');
      if (sum) sum.textContent = `${t('{0} en total', clock(item.steps.reduce((a, s) => a + s.dur, 0) * item.count))}`;
      schedulePreview(page);
      return;
    }
    const s = item as EStep;
    switch (input.dataset.f) {
      case 'label': s.label = input.value; break;
      case 'min': s.dur = Math.max(0, Math.round(v) || 0) * 60 + (s.dur % 60); break;
      case 'sec': s.dur = Math.floor(s.dur / 60) * 60 + Math.max(0, Math.min(59, Math.round(v) || 0)); break;
      case 'a': s.a = v; if (!s.ramp) s.b = v; break;
      case 'b': s.b = v; break;
      case 'ramp': s.ramp = (input as HTMLInputElement).checked; if (!s.ramp) s.b = s.a; paintBlocks(page); return;
      case 'kind': {
        const was = s.kind;
        s.kind = input.value as Kind;
        if (s.kind !== 'freeRide' && was === 'freeRide') { s.a = s.b = fromPct(65); }
        if (!s.label || s.label === KIND_NAMES[was]) s.label = KIND_NAMES[s.kind];
        paintBlocks(page);
        return;
      }
    }
    // Repintar solo la muestra de color y la conversión, sin perder el foco del campo.
    row.querySelector('.sw')!.className = `sw z${zoneOf(s)}`;
    const conv = row.querySelector('[data-conv]');
    if (conv) conv.textContent = model.unit === 'ftp'
      ? `≈ ${num((s.a / 100) * ftp())}${s.ramp ? `→${num((s.b / 100) * ftp())}` : ''} W`
      : `≈ ${num((s.a / ftp()) * 100)}${s.ramp ? `→${num((s.b / ftp()) * 100)}` : ''} %`;
    schedulePreview(page);
  });

  blocks.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-act]');
    if (!b) return;
    const row = b.closest<HTMLElement>('[data-path]')!;
    const { list, i, item } = at(row.dataset.path!);
    const arr = list as EBlock[];
    switch (b.dataset.act) {
      case 'up': if (i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; break;
      case 'down': if (i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; break;
      case 'dup': arr.splice(i + 1, 0, structuredClone(item)); break;
      case 'del':
        arr.splice(i, 1);
        // Un bloque de repeticiones sin pasos no tiene sentido.
        model.blocks = model.blocks.filter((x) => !isRepeat(x) || x.steps.length);
        break;
      case 'add-in': (item as ERepeat).steps.push(step('recovery', t('Recuperación'), 120, fromPct(50))); break;
    }
    dirty = true;
    paintBlocks(page);
  });

  page.querySelector<HTMLButtonElement>('#ed-save')!.addEventListener('click', async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    try {
      const r = await bridge.request<{ id: string; state: AppState }>('workouts.save', { id: model.id, workout: toWorkout() });
      store.set(r.state);
      dirty = false;
      flash(t('Entrenamiento guardado'));
      navigate(`entrenamientos/${encodeURIComponent(r.id)}`);
    } catch (err) {
      flash((err as Error).message, 'error');
      b.disabled = false;
    }
  });

  page.querySelector('#ed-cancel')!.addEventListener('click', (e) => {
    if (dirty && !confirmLeave()) e.preventDefault();
  });

  page.querySelector<HTMLButtonElement>('#ed-delete')?.addEventListener('click', async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    if (!window.confirm(`${t('¿Borrar «{0}»? Se mueve a la carpeta «papelera» de tus entrenamientos.', model.name)}`)) return;
    b.disabled = true;
    try {
      store.set(await bridge.request<AppState>('workouts.delete', { id: model.id }));
      dirty = false;
      flash(t('Entrenamiento borrado'));
      navigate('entrenamientos');
    } catch (err) {
      flash((err as Error).message, 'error');
      b.disabled = false;
    }
  });
}

function confirmLeave() {
  return window.confirm(t('Hay cambios sin guardar. ¿Salir sin guardarlos?'));
}
