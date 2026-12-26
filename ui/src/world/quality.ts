import { t } from '../i18n';

/** Tipo de calidad de los mapas 3D: se pregunta la primera vez y se cambia en Perfil. «ligera» es el aspecto de bloques. */
export const QUALITIES = [
  { id: 'ligera', name: t('Modo rendimiento'), hint: t('Mapas de bloques. Para celulares, tablets, laptops sencillas o equipos sin tarjeta gráfica dedicada.'), img: './img/modo-rendimiento.webp' },
  { id: 'alta', name: t('Modo realista'), hint: t('Pasto, árboles con hojas, sombras y neblina. Para equipos con tarjeta gráfica dedicada.'), img: './img/modo-realista.webp' },
];
/** Sin elegir todavía: realista en PC, rendimiento en pantallas táctiles (celular y tablet). */
export const isHd = () => (localStorage.getItem('icp.quality') ?? (matchMedia('(pointer: coarse)').matches ? 'ligera' : 'alta')) === 'alta';
export const setQuality = (q: string) => localStorage.setItem('icp.quality', q);

/** Pregunta el tipo de calidad si nunca se eligió. Si se cierra con Esc, vuelve a preguntar al abrir la app. */
export function askQuality() {
  if (localStorage.getItem('icp.quality')) return;
  const dlg = document.createElement('dialog');
  dlg.className = 'route-picker quality-picker';
  dlg.setAttribute('aria-labelledby', 'qp-title');
  dlg.innerHTML = `
    <form method="dialog">
      <h2 id="qp-title">${t('Tipo de calidad')}</h2>
      <p class="muted">${t('Elige cómo quieres ver los mapas 3D.')}</p>
      <div class="qp-grid">${QUALITIES.map((q) => `
        <button value="${q.id}"><img src="${q.img}" width="640" height="360" alt=""><strong>${q.name}</strong><span>${q.hint}</span></button>`).join('')}
      </div>
      <p class="muted">${t('Puedes cambiar esta configuración cuando quieras en Perfil → Gráficos.')}</p>
    </form>`;
  dlg.addEventListener('close', () => { if (dlg.returnValue) setQuality(dlg.returnValue); dlg.remove(); });
  document.body.append(dlg);
  dlg.showModal();
}

/** Tope de fotogramas (0 = sin tope): dice si toca dibujar. La media sale exacta aunque la pantalla no sea múltiplo. */
export function frameGate(fps: number) {
  let next = 0;
  return (now: number) => {
    if (!fps) return true;
    if (now < next - 0.5) return false;
    next = Math.max(next + 1000 / fps, now);
    return true;
  };
}
