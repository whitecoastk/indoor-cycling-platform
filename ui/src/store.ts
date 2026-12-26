import { t } from './i18n';
import { bridge } from './bridge';
import type { AppState } from './types';

let state: AppState | null = null;

export const store = {
  get(): AppState {
    if (!state) throw new Error(t('Estado no cargado'));
    return state;
  },
  loaded: () => state !== null,
  set(s: AppState) {
    state = s;
  },
  async refresh() {
    store.set(await bridge.request<AppState>('state.get'));
  },
};
