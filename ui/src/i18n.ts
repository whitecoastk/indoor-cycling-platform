// Idiomas de la interfaz. El texto de origen está en español de México y hace de clave: t('Pausar')
// busca la traducción en el diccionario del idioma elegido y, si no la hay, deja el español.
// Los huecos {0}, {1}… se rellenan con los argumentos (cifras, nombres, iconos ya escapados).
import en from './i18n/en.json';
import fr from './i18n/fr.json';
import de from './i18n/de.json';
import pt from './i18n/pt.json';
import zh from './i18n/zh.json';
import hi from './i18n/hi.json';

export const LANGS = [
  { code: 'es', name: 'Español (México)', locale: 'es-MX' },
  { code: 'en', name: 'English', locale: 'en-US' },
  { code: 'fr', name: 'Français', locale: 'fr-FR' },
  { code: 'de', name: 'Deutsch', locale: 'de-DE' },
  { code: 'pt', name: 'Português (Brasil)', locale: 'pt-BR' },
  { code: 'zh', name: '简体中文', locale: 'zh-CN' },
  { code: 'hi', name: 'हिन्दी', locale: 'hi-IN' },
] as const;
export type Lang = (typeof LANGS)[number]['code'];

const DICTS: Record<Lang, Record<string, string>> = { es: {}, en, fr, de, pt, zh, hi };
const KEY = 'icp.lang';

/** Idioma guardado o, la primera vez, el del sistema (si no está entre los disponibles, español). */
export function pickLang(saved: string | null, system: readonly string[]): Lang {
  const ok = (c: string | null | undefined): c is Lang => !!c && LANGS.some((l) => l.code === c);
  if (ok(saved)) return saved;
  for (const s of system) { const c = s.toLowerCase().split('-')[0]; if (ok(c)) return c; }
  return 'es';
}

function readSaved(): string | null { try { return localStorage.getItem(KEY); } catch { return null; } }
export const lang: Lang = pickLang(readSaved(), typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language]);
/** Etiqueta BCP 47 para cifras y fechas (es-MX usa punto decimal, como en México). */
export const locale: string = LANGS.find((l) => l.code === lang)!.locale;
const dict = DICTS[lang];
if (typeof document !== 'undefined') document.documentElement.lang = locale;

export function format(s: string, args: readonly unknown[]): string {
  return args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (+i < args.length ? String(args[+i]) : m)) : s;
}

/** Traduce un texto de la interfaz. */
export function t(src: string, ...args: unknown[]): string {
  return format(dict[src] ?? src, args);
}

/** Cambia el idioma y recarga la interfaz (la actividad en curso sigue en el núcleo). */
export function setLang(code: Lang) {
  try { localStorage.setItem(KEY, code); } catch { /* sin almacenamiento: solo esta sesión */ }
  location.reload();
}

export const dictionaries = DICTS;
