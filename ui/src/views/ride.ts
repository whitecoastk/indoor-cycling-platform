import { t } from '../i18n';
import { bridge } from '../bridge';
import { store } from '../store';
import { icon } from '../icons';
import { polyPaths, profileScale, profileSvg } from '../chart';
import { clock, escapeHtml, num, NO_DATA, powerZone } from '../format';
import { flash, navigate } from '../main';
import type { AppState, RideSummary, RideTick, WorkoutInfo } from '../types';
import { createWorld, type World } from '../world/world';
import { isHd } from '../world/quality';
import { ensureRoute } from './routepicker';
import { elevationPath, nextClimb, routeById } from '../world/route';
import { lookFromAvatar } from '../world/rider';

interface Point { t: number; p?: number; target?: number; hr?: number }

// La serie vive fuera de la vista para no perderla al ir al menú y volver.
let series: Point[] = [];
let seriesKey = '';

const LIVE_WINDOW = 300;

export function renderRide(root: HTMLElement): () => void {
  const s = store.get();
  const ftp = s.profile.ftpW;
  const workout: WorkoutInfo | undefined = s.workouts.find((w) => w.id === s.ride?.workoutId);
  const key = `${s.ride?.workoutId ?? 'free'}`;
  if (key !== seriesKey) { series = []; seriesKey = key; }

  root.innerHTML = `
    <div class="hud" data-display="${s.profile.display}">
      <canvas class="world-canvas" id="world" aria-hidden="true"></canvas>
      <p class="world-wait" id="world-wait">${t('Cargando…')}</p>
      <span class="osm-credit" id="osm-credit" hidden>© OpenStreetMap contributors</span>
      <div class="hud-bar">
        <span class="hud-title">${escapeHtml(workout ? t(workout.name) : t('Paseo libre'))}</span>
        <span class="chip erg" id="erg-chip" hidden></span>
        <span class="chip draft" id="draft-chip" hidden></span>
        <span class="spacer"></span>
        <span class="chip pacer-gap" id="pacer-chip" hidden></span>
        <label class="pacer-pick" id="pacer-wrap" hidden title="${t('Liebre: un ciclista a ritmo fijo al que seguir')}">
          <span>${t('Liebre')}</span>
          <select id="pacer" aria-label="${t('Ritmo de la liebre')}">
            <option value="">No</option>
            ${[1.5, 2, 2.5, 3, 3.5, 4, 4.5].map((w) => `<option value="${w}">${num(w, 1)} W/kg · ${num(Math.round(w * s.profile.weightKg))} W</option>`).join('')}
          </select>
        </label>
        <span class="badge-sim" id="sim-badge" hidden>${icon('sim')} ${t('SIMULADO')}</span>
        <button class="icon-btn" id="world-toggle" title="${t('Mundo 3D (M)')}" aria-label="${t('Mostrar u ocultar el mundo 3D')}">${icon('route')}</button>
        <button class="icon-btn" id="fs" title="${t('Pantalla completa (F)')}" aria-label="${t('Pantalla completa')}">${icon('fullscreen')}</button>
        <a class="icon-btn" href="#/inicio" title="${t('Ir al menú (la actividad sigue)')}" aria-label="${t('Ir al menú')}">${icon('home')}</a>
      </div>

      <section class="hud-panel p-power" aria-label="${t('Potencia')}">
        <div class="metric hero">
          <span class="m-label">${icon('power')} ${t('Potencia')}</span>
          <span class="m-value"><b id="v-power">${NO_DATA}</b><i>W</i></span>
          <span class="m-sub" id="v-wkg">${NO_DATA} W/kg</span>
        </div>
        <div class="target-rule off" id="rule" aria-hidden="true" ${workout ? '' : 'hidden'}>
          <span class="band"></span><span class="mark m0"></span><span class="needle" id="needle"></span>
          <span class="tick l">−10 %</span><span class="tick c">${t('objetivo')}</span><span class="tick r">+10 %</span>
        </div>
        <div class="metric-row">
          <div class="metric"><span class="m-label">${icon('heart')} ${t('FC')}</span><span class="m-value mid"><b id="v-hr">${NO_DATA}</b><i>${t('ppm')}</i></span><span class="zone-chip" id="v-hrz"></span></div>
          <div class="metric"><span class="m-label">${t('Cadencia')}</span><span class="m-value mid"><b id="v-cad">${NO_DATA}</b><i>rpm</i></span></div>
        </div>
      </section>

      <section class="hud-panel p-ride" aria-label="${t('Recorrido')}">
        <div class="metric-row three">
          <div class="metric"><span class="m-label">${icon('timer')} ${t('Tiempo')}</span><span class="m-value mid"><b id="v-time">0:00</b></span></div>
          <div class="metric"><span class="m-label">${t('Distancia')}</span><span class="m-value mid"><b id="v-dist">0,00</b><i>km</i></span></div>
          <div class="metric"><span class="m-label">${t('Velocidad')}</span><span class="m-value mid"><b id="v-speed">${NO_DATA}</b><i>km/h</i></span></div>
        </div>
        <div class="metric-row three secondary">
          <div class="metric"><span class="m-label">${t('Media')}</span><span class="m-value sm"><b id="v-avg">${NO_DATA}</b><i>W</i></span></div>
          <div class="metric"><span class="m-label">NP</span><span class="m-value sm"><b id="v-np">${NO_DATA}</b><i>W</i></span></div>
          <div class="metric"><span class="m-label">TSS</span><span class="m-value sm"><b id="v-tss">${NO_DATA}</b></span></div>
        </div>
        <div class="metric-row three secondary">
          <div class="metric"><span class="m-label">IF</span><span class="m-value sm"><b id="v-if">${NO_DATA}</b></span></div>
          <div class="metric"><span class="m-label">${t('Trabajo')}</span><span class="m-value sm"><b id="v-kj">0</b><i>kJ</i></span></div>
          <div class="metric"><span class="m-label">${t('FC media')}</span><span class="m-value sm"><b id="v-avghr">${NO_DATA}</b><i>${t('ppm')}</i></span></div>
        </div>
      </section>

      <section class="hud-panel p-step" aria-label="${t('Intervalo')}">
        ${workout ? `
          <div class="step-head"><span id="v-step-label">${NO_DATA}</span><span class="muted" id="v-step-idx"></span></div>
          <div class="metric-row">
            <div class="metric"><span class="m-label">${t('Objetivo')}</span><span class="m-value big"><b id="v-target">${NO_DATA}</b><i>W</i></span></div>
            <div class="metric"><span class="m-label">${t('Queda')}</span><span class="m-value big"><b id="v-remain">${NO_DATA}</b></span></div>
          </div>
          <div class="step-progress"><span id="v-step-bar"></span></div>
          <p class="next" id="v-next"></p>` : `
          <div class="step-head"><span>${t('Paseo libre')}</span>
            <label class="follow" id="follow-wrap"><input type="checkbox" id="follow-route" checked> ${t('Seguir la ruta')}</label></div>
          <div class="metric"><span class="m-label">${icon('grade')} ${t('Pendiente')}</span>
            <span class="m-value big"><b id="v-grade">0,0</b><i>%</i></span></div>
          <p class="next" id="v-climb"></p>
          <div class="grade-ctl" id="grade-ctl">
            <button class="btn" data-grade="-1" aria-label="${t('Bajar pendiente')}">${icon('minus')}</button>
            <button class="btn" data-grade="1" aria-label="${t('Subir pendiente')}">${icon('plus')}</button>
            <span class="muted small keys-hint">${t('Teclas ↓ ↑')}</span>
          </div>`}
      </section>

      <section class="hud-live" aria-label="${t('Potencia de los últimos 5 minutos')}">
        <div class="notices" id="notices" aria-live="polite"></div>
        <div class="elev-box" aria-label="${t('Perfil de la ruta')}">
          <svg id="elev" viewBox="0 0 1000 100" preserveAspectRatio="none">
            <path class="elev-area" id="elev-area" vector-effect="non-scaling-stroke"/>
            <line class="elev-pos" id="elev-pos" y1="0" y2="100" vector-effect="non-scaling-stroke"/>
          </svg>
          <span class="elev-cap" id="elev-cap"></span>
        </div>
        <svg id="live" viewBox="0 0 ${LIVE_WINDOW} 100" preserveAspectRatio="none">
          <line class="ftp-line" id="live-ftp" x1="0" x2="${LIVE_WINDOW}" vector-effect="non-scaling-stroke"/>
          <path class="live-target" id="live-target" vector-effect="non-scaling-stroke"/>
          <path class="live-area" id="live-area"/>
          <path class="live-power" id="live-power" vector-effect="non-scaling-stroke"/>
        </svg>
        <span class="live-ftp-label" style="top: calc(14px + (100% - 40px) * ${(1 - 1 / 1.6).toFixed(4)})">FTP</span>
        <span class="live-caption">${t('Potencia · últimos 5 min · línea discontinua: objetivo · FTP')} ${num(ftp)} W</span>
      </section>

      <section class="hud-strip" aria-label="${workout ? t('Perfil del entrenamiento') : t('Potencia de la salida')}">
        <div class="strip-chart" id="strip">
          ${workout ? profileSvg(workout.steps, ftp) : `<svg class="profile" viewBox="0 0 1200 100" preserveAspectRatio="none"></svg>`}
        </div>
        <div class="strip-time"><span id="v-wo-elapsed">0:00</span><span id="v-wo-total">${workout ? clock(workout.totalSeconds) : ''}</span></div>
      </section>

      <div class="hud-controls">
        <details class="sim-panel" id="sim-panel" hidden>
          <summary>${icon('sim')} ${t('Ciclista simulado')}</summary>
          <div class="sim-body">
            <label for="sim-cad"><span>${t('Cadencia')}</span><output id="sim-cad-out">88 rpm</output></label>
            <input type="range" id="sim-cad" min="0" max="120" value="88">
            <p class="muted small">${t('Por debajo de 40 rpm, ERG se pausa; a 0, autopausa.')}</p>
          </div>
        </details>
        <button class="ctl" id="pause" title="${t('Pausar (espacio)')}">${icon('pause')}<span>${t('Pausar')}</span></button>
        <button class="ctl" id="lap" title="${t('Nueva vuelta (L)')}">${icon('lap')}<span>${t('Vuelta')}</span></button>
        <button class="ctl hold danger" id="finish" title="${t('Mantén presionado para terminar y guardar')}">${icon('stop')}<span>${t('Mantén para terminar')}</span><i class="hold-fill"></i></button>
      </div>

      <div class="paused" id="paused" hidden>
        <div class="paused-box">
          <h2>${t('En pausa')}</h2>
          <p class="muted" id="paused-why">${t('Pedalea para reanudar, o elige qué hacer.')}</p>
          <div class="paused-actions">
            <button class="btn primary big" id="resume">${icon('play')} ${t('Reanudar')}</button>
            <button class="btn big hold" id="finish2">${icon('check')} ${t('Terminar y guardar')}<i class="hold-fill"></i></button>
            <button class="btn big hold danger-text" id="discard">${icon('trash')} ${t('Descartar')}<i class="hold-fill"></i></button>
          </div>
          <p class="muted small">${t('Terminar y Descartar: mantén presionado 1.5 s.')}</p>
        </div>
      </div>
    </div>`;

  const $ = <T extends Element = HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const hud = $('.hud');

  // ---------- Mundo 3D (solo dibuja; si falla, el entrenamiento sigue igual) ----------
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let world: World | null = null;
  let follow = true;
  let sentGrade: number | null = null;
  const canvas = $<HTMLCanvasElement>('#world');
  let routeChecked = false;
  function startWorld() {
    const st0 = store.get(), wanted = st0.ride?.routeId ?? st0.world?.routeId;
    if (!routeChecked) {
      // Las rutas importadas se cargan del núcleo antes de construir el mundo (p. ej. al recargar).
      routeChecked = true;
      hud.classList.add('has-world'); // desde ya, para que los datos no cambien de sitio cuando el mundo termine de cargar
      void ensureRoute(wanted).then((ok) => {
        if (!ok) flash(t('Esa ruta importada ya no existe; se usa la isla.'), 'error');
        // Construir el mundo bloquea la página (segundos en un celular): antes se dibujan los datos.
        requestAnimationFrame(() => setTimeout(() => {
          if (!world && canvas.isConnected && localStorage.getItem('icp.world') !== 'off') startWorld();
        }));
      });
      return;
    }
    try {
      const st = store.get();
      world = createWorld(canvas, {
        name: s.profile.name, reducedMotion: reduced,
        routeId: st.ride?.routeId ?? st.world?.routeId,
        look: st.world ? lookFromAvatar(st.world.avatar) : undefined,
        ftp, weightKg: s.profile.weightKg, hd: isHd(),
      });
    } catch {
      world = null;
      hud.classList.remove('has-world');
      canvas.hidden = true;
      flash(t('No se pudo iniciar el mundo 3D en este equipo; el entrenamiento sigue igual.'), 'error');
      return;
    }
    world.onEvent = (e) => notice(e === 'summit' ? t('¡Cima conquistada!') : `${t('Vuelta {0} completada', world!.position.lap)}`);
    hud.classList.add('has-world');
    $('#world-wait').hidden = true;
    canvas.hidden = false;
    $('#osm-credit').hidden = !routeById(store.get().ride?.routeId ?? store.get().world?.routeId).osm; // atribución que pide la licencia ODbL
    $('#pacer-wrap').hidden = false;
    const wkg = Number(localStorage.getItem('icp.pacer') || 0);
    $<HTMLSelectElement>('#pacer').value = wkg ? String(wkg) : '';
    if (wkg) world.setPacer(wkg);
    drawElevation();
    const last = store.get().ride?.last;
    if (last) feedWorld(last);
    syncWorldUi(); // el mundo arranca después de leer la ruta: hay que avisar cuando ya está
  }
  function stopWorld() {
    world?.dispose(); world = null;
    hud.classList.remove('has-world');
    canvas.hidden = true;
    $('#osm-credit').hidden = true;
    $('#pacer-wrap').hidden = true; $('#pacer-chip').hidden = true; $('#draft-chip').hidden = true;
    sendDraft(1);
  }
  function toggleWorld() {
    if (world) { stopWorld(); localStorage.setItem('icp.world', 'off'); }
    else { localStorage.setItem('icp.world', 'on'); startWorld(); }
    syncWorldUi();
  }
  function feedWorld(tk: RideTick) {
    world?.input({ distanceM: tk.distanceKm * 1000, speedKmh: tk.speedKmh, cadence: tk.cadence, power: tk.power3s, ftp, paused: tk.state === 'paused' });
  }
  function drawElevation() {
    if (!world) return;
    $('#elev-area').setAttribute('d', elevationPath(world.route));
  }
  /**
   * Rebufo: el mundo calcula cuánto te tapa el de delante y el núcleo lo aplica a la velocidad
   * (y, en modo SIM, al rodillo). Se manda redondeado al 2 % y solo cuando cambia.
   */
  let sentDraft = NaN; // el primero se manda siempre: el núcleo puede tener el de antes de recargar
  function sendDraft(f: number) {
    const q = Math.round(f * 50) / 50;
    if (q === sentDraft || !store.get().ride) return;
    sentDraft = q;
    act('ride.draft', { factor: q });
  }
  function draftTick() {
    if (!world) return;
    const d = world.draft, chip = $('#draft-chip');
    sendDraft(d.factor);
    const saving = Math.round((1 - d.factor) * 100);
    chip.hidden = saving < 2;
    if (saving >= 2) chip.textContent = d.leader ? t('Rebufo −{0} % · a rueda de {1}', saving, d.leader) : t('Rebufo −{0} %', saving);
    const pc = world.pacer, pchip = $('#pacer-chip');
    pchip.hidden = !pc;
    if (pc) pchip.textContent = Math.abs(pc.gapM) < 8 ? t('Con la liebre') : pc.gapM > 0 ? `${t('Liebre a {0} m', num(pc.gapM))}` : `${t('Liebre {0} m detrás', num(-pc.gapM))}`;
  }
  /** Con «Seguir la ruta», la pendiente bajo la bici se manda al rodillo (modo SIM del paseo libre). */
  function routeTick() {
    if (!world) return;
    draftTick();
    const r = world.route, here = world.position;
    const x = ((here.s / r.length) * 1000).toFixed(1);
    $('#elev-pos').setAttribute('x1', x); $('#elev-pos').setAttribute('x2', x);
    set('elev-cap', `${t('{0} · vuelta {1} · {2} de {3} km', r.def.name, here.lap + 1, num(here.s / 1000, 1), num(r.length / 1000, 1))}`);
    if (workout) return;
    const climb = nextClimb(r, here.s);
    set('v-climb', !climb || !follow ? '' : climb.inM < 20
      ? `${t('En subida: {0} km al {1} %', num(climb.lengthM / 1000, 1), num(climb.avgGrade, 1))}`
      : `${t('Subida en {0} km: {1} km al {2} %', num(climb.inM / 1000, 1), num(climb.lengthM / 1000, 1), num(climb.avgGrade, 1))}`);
    if (!follow || store.get().ride?.last?.state === 'paused') return;
    const g = Math.round(here.grade * 2) / 2;
    if (g !== sentGrade) { sentGrade = g; grade = g; act('ride.grade', { grade: g }); }
  }
  function syncWorldUi() {
    $('#world-toggle').setAttribute('aria-pressed', String(!!world));
    if (workout) return;
    const auto = follow && !!world;
    $('#grade-ctl').hidden = auto;
    $('#follow-wrap').hidden = !world;
    if (!auto) set('v-climb', '');
  }
  const routeTimer = window.setInterval(routeTick, 1000);
  const set = (id: string, text: string) => { const el = root.querySelector('#' + id); if (el && el.textContent !== text) el.textContent = text; };

  // ---------- Perfil inferior: zona pasada, cursor y traza real ----------
  const stripSvg = $<SVGSVGElement>('#strip svg');
  const NS = 'http://www.w3.org/2000/svg';
  const past = document.createElementNS(NS, 'rect');
  past.setAttribute('class', 'past'); past.setAttribute('y', '0'); past.setAttribute('height', '100');
  const trace = document.createElementNS(NS, 'path');
  trace.setAttribute('class', 'trace'); trace.setAttribute('vector-effect', 'non-scaling-stroke');
  const cursor = document.createElementNS(NS, 'line');
  cursor.setAttribute('class', 'cursor'); cursor.setAttribute('y1', '0'); cursor.setAttribute('y2', '100');
  cursor.setAttribute('vector-effect', 'non-scaling-stroke');
  stripSvg.append(past, trace, cursor);
  const stripY = workout ? profileScale(workout.steps, ftp) : (w: number) => 100 - Math.min(w, ftp * 1.6) / (ftp * 1.5) * 100;

  const liveY = (w: number) => 100 - Math.min(Math.max(w, 0), ftp * 1.6) / (ftp * 1.6) * 100;
  $('#live-ftp').setAttribute('y1', String(liveY(ftp)));
  $('#live-ftp').setAttribute('y2', String(liveY(ftp)));

  function drawCharts(tk: RideTick) {
    const last = series.slice(-LIVE_WINDOW);
    const offset = LIVE_WINDOW - last.length;
    const x = (i: number) => i + offset;
    const pw = polyPaths(last.map((p) => p.p), x, liveY);
    $('#live-power').setAttribute('d', pw);
    $('#live-area').setAttribute('d', pw ? `${pw}L${x(last.length - 1)} 100L${offset} 100Z` : '');
    $('#live-target').setAttribute('d', polyPaths(last.map((p) => p.target), x, liveY));

    const total = workout?.totalSeconds ?? Math.max(1200, Math.ceil(tk.elapsed / 600) * 600);
    if (!workout) stripSvg.setAttribute('viewBox', `0 0 ${total} 100`);
    const at = Math.min(tk.workoutElapsed ?? tk.elapsed, total);
    past.setAttribute('width', String(at));
    cursor.setAttribute('x1', String(at)); cursor.setAttribute('x2', String(at));
    const step = Math.max(1, Math.floor(series.length / 1500)); // como mucho ~1500 vértices
    const thin = series.filter((_, i) => i % step === 0);
    trace.setAttribute('d', polyPaths(thin.map((p) => (p.t <= total ? p.p : undefined)), (i) => thin[i].t, stripY));
  }

  // ---------- Actualización por segundo ----------
  let lastNotice = '';
  let lastStepIdx = -1, lastStepKind = '', doneCelebrated = false;
  function update(tk: RideTick) {
    if (!series.length || tk.elapsed > series[series.length - 1].t) series.push({ t: tk.elapsed, p: tk.power3s, target: tk.target, hr: tk.heartRate });
    else if (tk.elapsed < series[series.length - 1].t) series = [{ t: tk.elapsed, p: tk.power3s, target: tk.target }];

    set('v-power', num(tk.power3s));
    set('v-wkg', `${num(tk.wkg, 1)} W/kg`);
    set('v-hr', num(tk.heartRate));
    const hz = $('#v-hrz');
    hz.textContent = tk.hrZone ? `Z${tk.hrZone}` : '';
    hz.className = `zone-chip ${tk.hrZone ? 'hz' + tk.hrZone : ''}`;
    set('v-cad', num(tk.cadence));
    set('v-time', clock(tk.elapsed));
    set('v-dist', num(tk.distanceKm, 2));
    set('v-speed', num(tk.speedKmh, 1));
    set('v-avg', num(tk.avgPower));
    set('v-np', num(tk.normalizedPower));
    set('v-tss', num(tk.tss));
    set('v-if', num(tk.intensityFactor, 2));
    set('v-kj', num(tk.kj));
    set('v-avghr', num(tk.avgHeartRate));
    set('v-wo-elapsed', clock(tk.workoutElapsed ?? tk.elapsed));

    // Regla de objetivo: aguja = desviación de la potencia de 3 s frente al objetivo.
    const rule = $('#rule');
    if (tk.target && tk.deltaPercent !== undefined && tk.ergMode !== 'off') {
      rule.classList.remove('off');
      const d = Math.max(-15, Math.min(15, tk.deltaPercent));
      const needle = $('#needle');
      needle.style.left = `${50 + (d / 15) * 50}%`;
      rule.dataset.state = Math.abs(tk.deltaPercent) <= 5 ? 'on' : Math.abs(tk.deltaPercent) <= 10 ? 'near' : tk.deltaPercent > 0 ? 'high' : 'low';
    } else rule.classList.add('off');

    if (workout) {
      if (tk.step) {
        set('v-step-label', t(tk.step.label));
        set('v-step-idx', `${t('Paso {0} de {1}', tk.step.index + 1, workout.steps.length)}`);
        set('v-target', num(tk.target));
        set('v-remain', clock(tk.step.remaining));
        $('#v-target').className = `z${powerZone(tk.target, ftp)}`;
        ($('#v-step-bar') as HTMLElement).style.width = `${(tk.step.into / Math.max(1, tk.step.duration)) * 100}%`;
        set('v-next', tk.next ? `${t('Después: {0} · {1} · {2}', t(tk.next.label), tk.next.targetW ? num(tk.next.targetW) + ' W' : t('libre'), clock(tk.next.duration))}` : t('Último paso'));
      } else if (tk.workoutDone) {
        set('v-step-label', t('Entrenamiento completado'));
        set('v-step-idx', '');
        set('v-target', NO_DATA); $('#v-target').className = '';
        set('v-remain', '0:00');
        ($('#v-step-bar') as HTMLElement).style.width = '100%';
        set('v-next', t('Sigue rodando libre o termina cuando quieras.'));
      }
    } else set('v-grade', num(tk.grade, 1));

    // Celebración al acabar un intervalo duro o el entrenamiento.
    const idx = tk.step?.index ?? -1;
    if (workout && idx !== lastStepIdx) {
      if (lastStepKind === 'interval' && tk.state !== 'paused') world?.celebrate();
      lastStepIdx = idx; lastStepKind = tk.step?.kind ?? '';
    }
    if (tk.workoutDone && !doneCelebrated) { doneCelebrated = true; world?.celebrate(); }
    feedWorld(tk);

    const chip = $('#erg-chip');
    chip.hidden = !workout;
    const ergText = tk.workoutDone ? t('Libre') : tk.ergMode === 'erg' ? 'ERG' : tk.ergMode === 'suspended' ? t('ERG en pausa') : 'SIM';
    chip.textContent = ergText;
    chip.dataset.state = tk.ergMode;
    $('#sim-badge').hidden = !tk.simulated;
    $('#sim-panel').hidden = !tk.simulated;

    const paused = tk.state === 'paused';
    $('#paused').hidden = !paused;
    hud.classList.toggle('is-paused', paused);
    const pauseBtn = $('#pause');
    pauseBtn.innerHTML = paused ? `${icon('play')}<span>${t('Reanudar')}</span>` : `${icon('pause')}<span>${t('Pausar')}</span>`;

    if (tk.notice && tk.notice !== lastNotice) notice(t(tk.notice));
    lastNotice = tk.notice ?? lastNotice;
    drawCharts(tk);
  }

  function notice(text: string) {
    const box = $('#notices');
    const el = document.createElement('div');
    el.className = 'notice';
    el.textContent = text;
    box.prepend(el);
    while (box.children.length > 3) box.lastElementChild!.remove();
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, 6000);
  }

  // ---------- Acciones ----------
  const act = (type: string, payload?: unknown) => bridge.request(type, payload).catch((e: Error) => flash(e.message, 'error'));
  const togglePause = () => act(store.get().ride?.last?.state === 'paused' || hud.classList.contains('is-paused') ? 'ride.resume' : 'ride.pause');

  async function finish() {
    try {
      const r = await bridge.request<{ summary: RideSummary; state: AppState }>('ride.finish');
      store.set(r.state);
      navigate('resumen');
    } catch (e) { flash((e as Error).message, 'error'); }
  }
  async function discard() {
    try {
      store.set(await bridge.request<AppState>('ride.discard'));
      series = []; seriesKey = '';
      flash(t('Actividad descartada: no se ha guardado nada'));
      navigate('inicio');
    } catch (e) { flash((e as Error).message, 'error'); }
  }

  $('#pause').addEventListener('click', togglePause);
  $('#resume').addEventListener('click', () => act('ride.resume'));
  $('#lap').addEventListener('click', () => { act('ride.lap'); notice(t('Nueva vuelta')); });
  holdButton($('#finish'), finish);
  holdButton($('#finish2'), finish);
  holdButton($('#discard'), discard);
  $<HTMLSelectElement>('#pacer').addEventListener('change', (e) => {
    const v = Number((e.target as HTMLSelectElement).value) || 0;
    localStorage.setItem('icp.pacer', String(v));
    world?.setPacer(v || null);
    draftTick();
    (e.target as HTMLElement).blur();
  });
  root.querySelectorAll<HTMLButtonElement>('[data-grade]').forEach((b) =>
    b.addEventListener('click', () => changeGrade(Number(b.dataset.grade))));
  let grade = s.ride?.last?.grade ?? 0;
  function changeGrade(d: number) {
    grade = Math.max(-10, Math.min(20, Math.round((grade + d) * 10) / 10));
    set('v-grade', num(grade, 1));
    act('ride.grade', { grade });
  }

  const simCad = $<HTMLInputElement>('#sim-cad');
  simCad.addEventListener('input', () => {
    set('sim-cad-out', `${simCad.value} rpm`);
    act('sim.rider', { cadence: Number(simCad.value) });
  });

  async function toggleFullscreen() {
    if (bridge.inApp) await act('app.fullscreen');
    else if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen().catch(() => {});
  }
  $('#fs').addEventListener('click', toggleFullscreen);
  $('#world-toggle').addEventListener('click', toggleWorld);
  const followBox = root.querySelector<HTMLInputElement>('#follow-route');
  followBox?.addEventListener('change', () => { follow = followBox.checked; sentGrade = null; syncWorldUi(); });
  if (localStorage.getItem('icp.world') !== 'off') startWorld(); else canvas.hidden = true;
  syncWorldUi();

  // Sobre el mundo, los botones y los datos secundarios se van a los 3 s de no tocar nada (`.idle` en el CSS).
  let idleTimer = 0, wokeAt = 0;
  function wake(e?: Event) {
    // Con el dedo, el primer toque solo los muestra: si salieran antes de soltarlo, se pulsaría el que quedara debajo.
    if (e instanceof PointerEvent && e.type !== 'click' && e.pointerType !== 'mouse' && hud.classList.contains('idle')) return;
    hud.classList.remove('idle');
    wokeAt = performance.now();
    clearTimeout(idleTimer);
    idleTimer = window.setTimeout(sleep, 3000);
  }
  function sleep() {
    const busy = hud.querySelector('.holding, details[open]') || (performance.now() - wokeAt < 15000 && hud.querySelector(':focus-visible, select:focus'));
    if (busy) idleTimer = window.setTimeout(sleep, 1000); else hud.classList.add('idle');
  }
  const WAKE = ['pointermove', 'pointerdown', 'click', 'keydown'] as const;
  WAKE.forEach((ev) => window.addEventListener(ev, wake));
  wake();

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    if (e.code === 'Space' && !(e.target as HTMLElement).closest('button')) { e.preventDefault(); togglePause(); }
    else if (e.key === 'l' || e.key === 'L') { act('ride.lap'); notice(t('Nueva vuelta')); }
    else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    else if (e.key === 'm' || e.key === 'M') toggleWorld();
    else if (!workout && (!follow || !world) && e.key === 'ArrowUp') { e.preventDefault(); changeGrade(0.5); }
    else if (!workout && (!follow || !world) && e.key === 'ArrowDown') { e.preventDefault(); changeGrade(-0.5); }
  };
  window.addEventListener('keydown', onKey);

  const off = bridge.on<RideTick>('ride.tick', (t) => {
    const st = store.get();
    if (st.ride) st.ride.last = t;
    update(t);
  });
  if (s.ride?.last) update(s.ride.last);
  // Al volver a esta pantalla (o recargar), la gráfica se reconstruye con lo ya grabado.
  if (s.ride && series.length < (s.ride.last?.elapsed ?? 0) - 2) {
    bridge.request<Point[]>('ride.series').then((pts) => {
      const tail = series.filter((p) => p.t > pts.length);
      series = [...pts, ...tail];
      const st = store.get();
      if (st.ride?.last) drawCharts(st.ride.last);
    }).catch(() => {});
  }

  return () => {
    // El botón de pantalla completa solo está aquí: si se quedara puesta al salir, no habría cómo quitarla.
    if (bridge.inApp) act('app.fullscreen', { on: false });
    else if (document.fullscreenElement) void document.exitFullscreen();
    off(); window.removeEventListener('keydown', onKey); WAKE.forEach((ev) => window.removeEventListener(ev, wake)); clearTimeout(idleTimer); clearInterval(routeTimer);
    stopWorld(); // también quita el rebufo: sin mundo nadie lo actualiza
  };
}

/** Botón que solo actúa tras mantenerlo pulsado 1,5 s (ratón, táctil o Intro/espacio). */
function holdButton(btn: HTMLElement, action: () => void, ms = 1500) {
  let timer = 0;
  const start = (e: Event) => {
    if (e instanceof KeyboardEvent) { if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return; e.preventDefault(); }
    btn.classList.add('holding');
    btn.style.setProperty('--hold-ms', `${ms}ms`);
    timer = window.setTimeout(() => { btn.classList.remove('holding'); action(); }, ms);
  };
  const cancel = () => { clearTimeout(timer); btn.classList.remove('holding'); };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('keydown', start);
  ['pointerup', 'pointerleave', 'pointercancel', 'keyup', 'blur'].forEach((ev) => btn.addEventListener(ev, cancel));
  btn.addEventListener('contextmenu', (e) => e.preventDefault()); // en Android, mantener el dedo abre un menú y corta la pulsación
  btn.addEventListener('click', (e) => e.preventDefault());
}
