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

  it('拦截导航的日志只记协议，不写完整 URL（可能带凭证/签名）', () => {
    const block = mainIndex.slice(mainIndex.indexOf('const blockForeignNavigation'), mainIndex.indexOf("win.webContents.on('will-navigate'"));
    expect(block).toContain('{ protocol }');
    expect(block).not.toMatch(/\{ url \}|url=/);
  });

  it('不暴露 open-win（会开 nodeIntegration + 关 contextIsolation 的窗口）', () => {
    expect(mainIndex).not.toContain("'open-win'");
    expect(setOf('INVOKE_CHANNELS').has('open-win')).toBe(false);
  });
});

describe('index.html CSP', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf-8');
  it('script-src 不含 unsafe-inline，也没有内联脚本（首帧主题走 public/boot-theme.js）', () => {
    const csp = html.match(/Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? '';
    const scriptSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src')) ?? '';
    expect(scriptSrc).toBe("script-src 'self'");
    expect(csp).toContain("img-src 'self' data:");
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      expect(m[1].includes('src=') || m[2].trim() === '', m[0].slice(0, 60)).toBe(true);
    }
  });
});

describe('preload 不暴露 on/off 与常驻 testAPI', () => {
  it('没有 on/off；testAPI 只在 --vido-test-api 时挂载', () => {
    expect(preload).not.toMatch(/\bon\(\.\.\.args|\boff\(/);
    expect(preload).toMatch(/if \(process\.argv\.includes\('--vido-test-api'\)\) contextBridge\.exposeInMainWorld\('testAPI'/);
  });
});
