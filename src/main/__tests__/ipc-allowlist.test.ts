// @vitest-environment node
/**
 * IPC 白名单契约：preload 只放行应用实际用到的通道；渲染进程用到的通道必须都在白名单里，
 * 主进程不得再注册可开启 nodeIntegration 窗口的 open-win。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(__dirname, '../../..');
const preload = readFileSync(join(root, 'src/preload/index.ts'), 'utf-8');
const mainIndex = readFileSync(join(root, 'src/main/index.ts'), 'utf-8');

function setOf(name: string): Set<string> {
  const m = preload.match(new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]\\)`));
  if (!m) throw new Error(`preload 缺少 ${name}`);
  return new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
}

function rendererSources(dir = join(root, 'src/renderer')): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : rendererSources(p);
    return /\.(ts|vue)$/.test(n) ? [readFileSync(p, 'utf-8')] : [];
  });
}

describe('IPC 白名单', () => {
  const src = rendererSources().join('\n');

  it('渲染进程 invoke/send 的通道都在 preload 白名单内（新增通道须同步白名单）', () => {
    const invoke = setOf('INVOKE_CHANNELS');
    const send = setOf('SEND_CHANNELS');
    for (const m of src.matchAll(/\.invoke\('([^']+)'/g)) expect(invoke.has(m[1]), m[1]).toBe(true);
    for (const m of src.matchAll(/ipcRenderer\.send\('([^']+)'/g)) expect(send.has(m[1]), m[1]).toBe(true);
  });

  it('不暴露 open-win（会开 nodeIntegration + 关 contextIsolation 的窗口）', () => {
    expect(mainIndex).not.toContain("'open-win'");
    expect(setOf('INVOKE_CHANNELS').has('open-win')).toBe(false);
  });
});
