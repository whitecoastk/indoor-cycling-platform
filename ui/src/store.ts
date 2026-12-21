import { t } from './i18n';
import { bridge } from './bridge';
import type { AppState } from './types';

type Sub = (s: AppState) => void;

let state: AppState | null = null;
const subs = new Set<Sub>();

export const store = {
  get(): AppState {
    if (!state) throw new Error(t('Estado no cargado'));
    return state;
  },
  loaded: () => state !== null,
  set(s: AppState) {
    state = s;
    subs.forEach((f) => f(s));
  },
  async refresh() {
    store.set(await bridge.request<AppState>('state.get'));
  },
  subscribe(f: Sub) {
    subs.add(f);
    return () => subs.delete(f);
  },
};
