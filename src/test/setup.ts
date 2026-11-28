import { vi } from 'vitest';

// 测试不受启动环境影响：在 VIDO_BACKGROUND=1 的 shell 里跑测试时，路径相关断言会落进后台测试目录分支。
// 需要测后台模式的用例自行设置该变量。
Reflect.deleteProperty(process.env, 'VIDO_BACKGROUND');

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
