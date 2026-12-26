// Puente con el núcleo .NET. En la app de Windows usa WebView2 (postMessage); en el teléfono,
// la ventana web de MAUI; en el navegador de desarrollo, un WebSocket a /bridge (servidor `icp ui`).

import { t } from './i18n';
type Listener = (data: unknown) => void;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

interface WebViewBridge {
  postMessage(msg: string): void;
  addEventListener(type: 'message', cb: (e: { data: unknown }) => void): void;
}

const host = window as unknown as { chrome?: { webview?: WebViewBridge }; HybridWebView?: { SendRawMessage(msg: string): void } };
const webview = host.chrome?.webview;
/** Teléfono o tablet: MAUI sirve la interfaz desde esta dirección reservada. */
const phone = location.hostname === '0.0.0.1';

let nextId = 1;
const pending = new Map<number, Pending>();
const listeners = new Map<string, Set<Listener>>();
let socket: WebSocket | null = null;
let ready: Promise<void>;
let onConnection: (ok: boolean) => void = () => {};

function receive(raw: unknown) {
  const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (msg && typeof msg === 'object' && 'event' in msg) {
    listeners.get(msg.event as string)?.forEach((l) => l(msg.data));
    return;
  }
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  if (msg.ok) p.resolve(msg.data);
  else p.reject(new Error(msg.error ?? t('Error desconocido')));
}

function connectSocket(): Promise<void> {
  return new Promise((resolve) => {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/bridge`;
    socket = new WebSocket(url);
    socket.onopen = () => { onConnection(true); resolve(); };
    socket.onmessage = (e) => receive(e.data);
    socket.onclose = () => {
      onConnection(false);
      pending.forEach((p) => p.reject(new Error(t('Conexión con el núcleo perdida'))));
      pending.clear();
      setTimeout(() => { ready = connectSocket(); }, 1500);
    };
  });
}

function connectPhone(): Promise<void> {
  window.addEventListener('HybridWebViewMessageReceived', (e) => receive((e as CustomEvent<{ message: string }>).detail.message));
  return new Promise((resolve) => {
    const s = document.createElement('script'); // lo pone MAUI; no vale import(): lo sirve como JSON
    s.src = '/_framework/hybridwebview.js';
    s.onload = () => resolve();
    document.head.append(s);
  });
}

if (phone) {
  ready = connectPhone();
} else if (webview) {
  webview.addEventListener('message', (e) => receive(e.data));
  ready = Promise.resolve();
} else {
  ready = connectSocket();
}

export const bridge = {
  inApp: phone || !!webview,
  phone,

  async request<T = unknown>(type: string, payload?: unknown): Promise<T> {
    await ready;
    const id = nextId++;
    const msg = JSON.stringify({ id, type, payload });
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      if (phone) host.HybridWebView!.SendRawMessage(msg);
      else if (webview) webview.postMessage(msg);
      else socket!.send(msg);
    });
  },

  on<T>(event: string, cb: (data: T) => void): () => void {
    if (!listeners.has(event)) listeners.set(event, new Set());
    const set = listeners.get(event)!;
    set.add(cb as Listener);
    return () => set.delete(cb as Listener);
  },

  onConnectionChange(cb: (ok: boolean) => void) { onConnection = cb; },
};
