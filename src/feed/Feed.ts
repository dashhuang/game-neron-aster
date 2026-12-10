/**
 * Feed - XD Games 信息流协议（游戏 ↔ 外壳）
 * 协议见 xd-games 仓库的 GAME-PROTOCOL.md。
 *
 * 必须最先 import（main.ts 第一行）：要在任何代码读 localStorage 之前装好存档桥。
 * 单独打开（不在 iframe 里）时 IN_FEED = false，这里什么都不做，游戏是一个普通网页游戏。
 */

export const IN_FEED = (() => {
  try { return window.parent !== window; } catch (_) { return true; }
})();

export type FeedMode = 'ai' | 'human';
export interface Safe { top: number; bottom: number; right: number }

export const feed = {
  mode: (IN_FEED ? 'ai' : 'human') as FeedMode,
  running: !IN_FEED,
  skill: 0.82,
  muted: false,
  visit: undefined as unknown,
  safe: { top: 0, bottom: 0, right: 0 } as Safe,
};

export function send(type: string, payload?: Record<string, unknown>): void {
  if (!IN_FEED) return;
  try {
    parent.postMessage(Object.assign({ __g: 1, type }, payload || {}), '*');
  } catch (_) { /* 外壳不在了 */ }
}

/* ---------- 存档桥：信息流里一律用外壳代存的一份（window.name 带进来，写入时发回 store） ---------- */
if (IN_FEED) {
  let store: Record<string, string> = {};
  try { store = JSON.parse(window.name || '{}').feedStore || {}; } catch (_) { /* 没有存档 */ }
  const push = () => send('store', { data: store });
  const shim = {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => { store[k] = String(v); push(); },
    removeItem: (k: string) => { delete store[k]; push(); },
    clear: () => { store = {}; push(); },
    key: (i: number) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; },
  };
  try { Object.defineProperty(window, 'localStorage', { value: shim, configurable: true }); } catch (_) { /* ignore */ }
}

/** 外壳消息的回调（Engine 填） */
export const feedHooks = {
  init: (_m: any) => {},
  run: (_on: boolean) => {},
  mode: (_mode: FeedMode, _prev: FeedMode) => {},
  safe: (_s: Safe) => {},
  mute: (_muted: boolean) => {},
  unlock: () => {},
  tap: (_x: number, _y: number) => {},
};

if (IN_FEED) {
  addEventListener('message', (e: MessageEvent) => {
    const m = e.data;
    if (!m || !m.__h) return;
    switch (m.type) {
      case 'init':
        if (m.safe) feed.safe = { top: m.safe.top || 0, bottom: m.safe.bottom || 0, right: m.safe.right || 0 };
        if (m.mode) feed.mode = m.mode;
        if (typeof m.aiSkill === 'number') feed.skill = m.aiSkill;
        feed.muted = !!m.muted;
        feedHooks.init(m);
        break;
      case 'run':
        feed.running = !!m.on;
        if (m.on && m.visit !== undefined) feed.visit = m.visit;
        feedHooks.run(feed.running);
        break;
      case 'mode': {
        const prev = feed.mode;
        feed.mode = m.mode === 'human' ? 'human' : 'ai';
        feedHooks.mode(feed.mode, prev);
        break;
      }
      case 'safe':
        feed.safe = { top: m.safe?.top || 0, bottom: m.safe?.bottom || 0, right: m.safe?.right || 0 };
        feedHooks.safe(feed.safe);
        break;
      case 'mute':
        feed.muted = !!m.muted;
        feedHooks.mute(feed.muted);
        break;
      case 'unlock':
        feedHooks.unlock();
        break;
      case 'input':
        if (m.ev && m.ev.type === 'tap') feedHooks.tap(Number(m.ev.x) || 0, Number(m.ev.y) || 0);
        break;
    }
  });

  // 焦点在游戏里时，翻页 / 交还键转给外壳
  addEventListener('keydown', (e: KeyboardEvent) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Escape'].includes(e.key)) {
      // ↑ ↓ 也是游戏里的移动键：只有看 AI 玩时才转给外壳翻页
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && feed.mode === 'human') return;
      e.preventDefault();
      send('key', { key: e.key });
    }
  });
}

/* ---------- 触屏防护（单独打开时也要有好手感；信息流里外壳也会注入一份） ---------- */
const isEdit = (t: EventTarget | null) => {
  const el = t && (t as Node).nodeType === 1 ? (t as Element) : (t as Node | null)?.parentElement;
  return !!(el && ((el as HTMLElement).isContentEditable || el.closest?.('input,textarea,[contenteditable="true"],[contenteditable=""]')));
};
for (const t of ['selectstart', 'contextmenu', 'dragstart']) {
  document.addEventListener(t, e => { if (!isEdit(e.target)) e.preventDefault(); });
}
document.addEventListener('gesturestart', e => e.preventDefault(), { passive: false } as AddEventListenerOptions);
