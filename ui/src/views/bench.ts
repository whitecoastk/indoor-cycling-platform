// Prueba de rendimiento del mundo 3D: un ciclista automático (bot) recorre varios mapas a ritmo
// fijo mientras se miden los fotogramas por segundo de este equipo.
// No es un entrenamiento: no usa el rodillo ni los sensores, no graba FIT ni historial.
// Los datos de potencia y cadencia que recibe el mundo son fijos y solo sirven para animar.
import { t } from '../i18n';
import { bridge } from '../bridge';
import { store } from '../store';
import { icon } from '../icons';
import { escapeHtml, num } from '../format';
import { flash } from '../main';
import { createWorld, type World } from '../world/world';
import { isHd } from '../world/quality';
import { ROUTES, registerImported, routeById, type ImportedRouteDto } from '../world/route';
import { ensureRoute } from './routepicker';
import { lookFromAvatar } from '../world/rider';
import { summarize, verdict } from '../benchstats';

const WARMUP_S = 4;      // se descarta: el mundo termina de subir texturas y sombras
const MEASURE_S = 12;    // medición por mapa
const BOT_KMH = 36;

export interface BenchScene {
  routeId: string; name: string; osm: boolean;
  fps: number; low1: number; worstMs: number; longFrames: number; frames: number;
  calls: number; triangles: number;
}
export interface BenchResult {
  when: string; gpu: string; width: number; height: number; pixelRatio: number;
  refreshHz: number; userAgent: string; scenes: BenchScene[];
}

/** Frecuencia de la pantalla estimada con 40 fotogramas en vacío (el techo de fps). */
function measureRefresh(): Promise<number> {
  return new Promise((done) => {
    const ts: number[] = [];
    const tick = (now: number) => {
      ts.push(now);
      if (ts.length < 41) requestAnimationFrame(tick);
      else {
        const d = ts.slice(1).map((x, i) => x - ts[i]).sort((a, b) => a - b);
        done(Math.round(1000 / d[Math.floor(d.length / 2)]));
      }
    };
    requestAnimationFrame(tick);
  });
}

async function pickScenes(): Promise<{ id: string; name: string }[]> {
  const out: { id: string; name: string }[] = [];
  // Primero tu ruta con edificios reales (lo más pesado), si tienes una.
  try {
    const list = await bridge.request<ImportedRouteDto[]>('routes.list');
    const withOsm = list.find((r) => r.osm) ?? list[0];
    if (withOsm) { const def = registerImported(withOsm); out.push({ id: def.id, name: def.name }); }
  } catch { /* sin rutas importadas */ }
  for (const def of ROUTES) out.push({ id: def.id, name: def.name });
  return out;
}

export function renderBench(root: HTMLElement, arg?: string): () => void {
  const s = store.get();
  let stopped = false;
  let world: World | null = null;
  let raf = 0;
  let feed = 0;
  let info = { gpu: '', width: 0, height: 0, pixelRatio: 1 };

  root.innerHTML = `
    <div class="page bench">
      <header class="page-head">
        <h1>${t('Prueba de rendimiento')}</h1>
        <p class="lede">${t('Un ciclista automático recorre varios mapas mientras se miden los fotogramas por segundo de este equipo. Tarda unos dos minutos.')}</p>
      </header>
      <section class="panel">
        <p class="muted">${t('No es un entrenamiento: no usa el rodillo ni los sensores y no guarda ninguna actividad. Cierra otros programas pesados para que el resultado sea fiable.')}</p>
        <div><button class="btn primary" id="bench-go">${icon('play')} ${t('Empezar la prueba')}</button></div>
      </section>
      <section class="panel" id="bench-out" hidden></section>
    </div>
    <div class="bench-stage" id="bench-stage" hidden>
      <canvas class="world-canvas" id="bench-canvas" aria-hidden="true"></canvas>
      <div class="bench-hud" role="status" aria-live="polite">
        <span class="badge-sim">${icon('sim')} ${t('PRUEBA · BOT')}</span>
        <strong id="bench-scene"></strong>
        <span id="bench-live"></span>
        <button class="btn small" id="bench-stop">${t('Detener')}</button>
      </div>
    </div>`;

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const stage = $('#bench-stage');
  const canvas = $<HTMLCanvasElement>('#bench-canvas');

  const cleanupWorld = () => {
    cancelAnimationFrame(raf); clearInterval(feed);
    world?.dispose(); world = null;
  };

  async function runScene(id: string, name: string): Promise<BenchScene | null> {
    if (!(await ensureRoute(id))) return null;
    $('#bench-scene').textContent = name;
    world = createWorld(canvas, {
      name: s.profile.name, reducedMotion: false, routeId: id,
      look: s.world ? lookFromAvatar(s.world.avatar) : undefined,
      ftp: s.profile.ftpW, weightKg: s.profile.weightKg, hd: isHd(), fpsCap: 0, // sin tope: se mide lo que da el equipo
    });
    const w = world;
    const t0 = performance.now();
    const botInput = () => w.input({
      distanceM: ((performance.now() - t0) / 1000) * (BOT_KMH / 3.6),
      speedKmh: BOT_KMH, cadence: 90, power: Math.round(s.profile.ftpW * 0.75), ftp: s.profile.ftpW, paused: false,
    });
    botInput();
    feed = window.setInterval(botInput, 1000); // como los datos del núcleo: uno por segundo

    const frames: number[] = [];
    let calls = 0, tris = 0, samples = 0, last = 0, measureFrom = 0;
    await new Promise<void>((done) => {
      const tick = (now: number) => {
        if (stopped) return done();
        const el = (now - t0) / 1000;
        if (el >= WARMUP_S) {
          if (!measureFrom) measureFrom = now;
          else frames.push(now - last);
          if (frames.length % 30 === 0) { const st = w.stats(); calls += st.calls; tris += st.triangles; samples++; }
          const sec = (now - measureFrom) / 1000;
          if (frames.length % 15 === 0) $('#bench-live').textContent = `${num(frames.length / Math.max(0.1, sec))} fps · ${Math.ceil(MEASURE_S - sec)} s`;
          if (sec >= MEASURE_S) return done();
        } else $('#bench-live').textContent = t('Preparando…');
        last = now;
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });
    const seconds = (last - measureFrom) / 1000;
    const st = w.stats();
    info = { gpu: st.gpu, width: st.width, height: st.height, pixelRatio: st.pixelRatio };
    cleanupWorld();
    if (stopped) return null;
    return {
      routeId: id, name, osm: !!routeById(id).osm, ...summarize(frames, seconds),
      calls: samples ? Math.round(calls / samples) : 0, triangles: samples ? Math.round(tris / samples) : 0,
    };
  }

  function show(r: BenchResult, path: string | null) {
    const out = $('#bench-out');
    out.hidden = false;
    out.innerHTML = `
      <h2>${t('Resultado')}</h2>
      <p class="muted">${escapeHtml(r.gpu)} · ${r.width}×${r.height} px · ${t('pantalla a {0} Hz', r.refreshHz)}</p>
      <table class="table data">
        <thead><tr><th>${t('Mapa')}</th><th class="n">${t('FPS medios')}</th><th class="n">${t('1 % más lentos')}</th><th class="n">${t('Peor fotograma')}</th><th class="n">${t('Triángulos')}</th><th>${t('Veredicto')}</th></tr></thead>
        <tbody>${r.scenes.map((x) => {
          const v = verdict(x.fps, x.low1);
          return `<tr><th>${escapeHtml(x.name)}${x.osm ? ` <span class="tag">${t('Ciudad real')}</span>` : ''}</th>
            <td class="n">${num(x.fps)}</td><td class="n">${num(x.low1)} fps</td><td class="n">${num(x.worstMs)} ms</td>
            <td class="n">${num(x.triangles / 1000)} k</td><td><span class="bench-v ${v.kind}">${v.label}</span></td></tr>`;
        }).join('')}</tbody>
      </table>
      <p class="muted small">${t('El máximo posible es la frecuencia de tu pantalla. «1 % más lentos» mide los tirones: por encima de 35 no se notan.')}</p>
      ${path ? `<p class="muted small">${t('Guardado en {0}', escapeHtml(path))}</p>` : ''}`;
  }

  async function run() {
    stopped = false;
    ($('#bench-go') as HTMLButtonElement).disabled = true;
    stage.hidden = false;
    document.querySelector('.shell')?.classList.add('immersive');
    const refreshHz = await measureRefresh();
    const scenes: BenchScene[] = [];
    try {
      for (const sc of await pickScenes()) {
        if (stopped) break;
        const r = await runScene(sc.id, sc.name);
        if (r) scenes.push(r);
      }
    } catch (e) {
      flash(t('No se pudo iniciar el mundo 3D en este equipo; el entrenamiento sigue igual.'), 'error');
      console.error(e);
    } finally {
      cleanupWorld();
      stage.hidden = true;
      document.querySelector('.shell')?.classList.remove('immersive');
      ($('#bench-go') as HTMLButtonElement).disabled = false;
    }
    if (!scenes.length) return;
    const result: BenchResult = { when: new Date().toISOString(), ...info, refreshHz, userAgent: navigator.userAgent, scenes };
    let path: string | null = null;
    try { path = (await bridge.request<{ path: string }>('bench.save', result)).path; }
    catch (e) { flash((e as Error).message, 'error'); }
    show(result, path);
  }

  $('#bench-go').addEventListener('click', () => void run());
  $('#bench-stop').addEventListener('click', () => { stopped = true; });
  if (arg === 'auto') void run();

  return () => { stopped = true; cleanupWorld(); document.querySelector('.shell')?.classList.remove('immersive'); };
}
