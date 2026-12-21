import { describe, expect, it } from 'vitest';
import { dictionaries, format, pickLang, LANGS } from './i18n';
import { CORE_TEXTS } from './i18n/core';

// Todas las claves t('…') del código fuente, más los textos que llegan del núcleo.
const sources = import.meta.glob(['./**/*.ts', '!./**/*.test.ts', '!./i18n.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const keys = new Set<string>(CORE_TEXTS);
for (const src of Object.values(sources))
  for (const m of src.matchAll(/(?<![\w.$])t\('((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\(.)/g, '$1'));

const holes = (s: string) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(',');
const tags = (s: string) => [...s.matchAll(/<\/?([a-z]+)/g)].map((m) => m[0]).sort().join(',');

describe('i18n', () => {
  it('encuentra las claves del código', () => {
    expect(keys.size).toBeGreaterThan(300);
    expect(keys.has('Pausar')).toBe(true);
  });

  for (const l of LANGS.filter((x) => x.code !== 'es')) {
    describe(l.name, () => {
      const dict = dictionaries[l.code];
      it('traduce todas las claves', () => {
        expect([...keys].filter((k) => !dict[k])).toEqual([]);
      });
      it('no tiene claves sobrantes', () => {
        expect(Object.keys(dict).filter((k) => !keys.has(k))).toEqual([]);
      });
      it('mantiene huecos y etiquetas HTML', () => {
        const bad = Object.entries(dict).filter(([k, v]) => holes(k) !== holes(v) || tags(k) !== tags(v) || (/"/.test(v) && !/"/.test(k)));
        expect(bad).toEqual([]);
      });
    });
  }

  it('rellena los huecos', () => {
    expect(format('{1} y {0}', ['a', 'b'])).toBe('b y a');
    expect(format('sin {2}', ['a'])).toBe('sin {2}');
  });

  it('elige el idioma guardado, luego el del sistema y si no español', () => {
    expect(pickLang('de', ['en-US'])).toBe('de');
    expect(pickLang(null, ['pt-BR', 'en'])).toBe('pt');
    expect(pickLang('xx', ['ja-JP', 'zh-CN'])).toBe('zh');
    expect(pickLang(null, ['ja-JP'])).toBe('es');
  });
});
