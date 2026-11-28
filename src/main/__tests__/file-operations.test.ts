// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vido-fileops-'));
vi.mock('../paths', () => ({ getVidoDataDir: () => tmpRoot }));

const { resolveDataFile, writeFileAtomic, readThemePref } = await import('../file-operations');

describe('resolveDataFile — 渲染进程只能碰数据目录下的扁平 *.json', () => {
  it('合法文件名解析到数据目录内', () => {
    expect(resolveDataFile('tasks.json')).toBe(path.join(tmpRoot, 'tasks.json'));
    expect(resolveDataFile('prefs.json')).toBe(path.join(tmpRoot, 'prefs.json'));
  });

  it('越界、隐藏、非 json、非字符串一律拒绝', () => {
    for (const bad of ['../x.json', '../../.zshrc', 'a/b.json', '..\\x.json', '.hidden.json', '..json', 'tasks.txt', '/etc/passwd', '', 42, null]) {
      expect(() => resolveDataFile(bad as any), String(bad)).toThrow();
    }
  });
});

describe('writeFileAtomic / readThemePref', () => {
  it('原子写入后内容完整、不残留临时文件；主题读取容错', () => {
    const f = resolveDataFile('prefs.json');
    expect(readThemePref()).toBe('dark'); // 文件不存在
    writeFileAtomic(f, JSON.stringify({ theme: 'light' }));
    expect(readThemePref()).toBe('light');
    expect(fs.readdirSync(tmpRoot).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    fs.writeFileSync(f, '{broken');
    expect(readThemePref()).toBe('dark');
  });
});
