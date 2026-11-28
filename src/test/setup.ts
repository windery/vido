import { vi } from 'vitest';

// Node ≥25 自带全局 localStorage/sessionStorage（未配 --localstorage-file 时是不可用的空壳），
// 会遮住 jsdom 的实现，导致 localStorage.clear 等报错。统一换回 jsdom 的 Storage。
const dom = (globalThis as any).jsdom;
if (dom) {
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    if (typeof (globalThis as any)[key]?.clear !== 'function') {
      Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
    }
  }
}

(globalThis as any).window = globalThis;
(window as any).electronAPI = {
  invoke: vi.fn(),
};
(window as any).vidoLogger = {
  writeLog: vi.fn(),
};
