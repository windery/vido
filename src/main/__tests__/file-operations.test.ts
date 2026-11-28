// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vido-fileops-'));
vi.mock('../paths', () => ({ getVidoDataDir: () => tmpRoot }));

const { resolveDataFile, writeFileAtomic, readThemePref } = await import('../file-operations');

describe('resolveDataFile — 只允许 tasks.json / prefs.json 两个固定文件', () => {
  it('固定文件名解析到数据目录内', () => {
    expect(resolveDataFile('tasks.json')).toBe(path.join(tmpRoot, 'tasks.json'));
    expect(resolveDataFile('prefs.json')).toBe(path.join(tmpRoot, 'prefs.json'));
  });

  it('名单外（含越界、大小写别名、Windows 设备名、非字符串）一律拒绝', () => {
    for (const bad of ['other.json', 'Tasks.json', 'TASKS.JSON', 'con.json', '../tasks.json', 'a/tasks.json', '..\\tasks.json', '', 42, null]) {
      expect(() => resolveDataFile(bad as any), String(bad)).toThrow();
    }
  });
});

describe('writeFileAtomic — 原子、排他临时文件、保留链接', () => {
  const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vido-atomic-'));
  const tmpLeft = (dir: string) => fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));

  it('普通写入：内容完整、不残留临时文件、保留原文件权限', () => {
    const dir = fresh();
    const f = path.join(dir, 'tasks.json');
    fs.writeFileSync(f, 'old', { mode: 0o600 });
    writeFileAtomic(f, '{"v":1}');
    expect(fs.readFileSync(f, 'utf8')).toBe('{"v":1}');
    expect(fs.statSync(f).mode & 0o777).toBe(0o600);
    expect(tmpLeft(dir)).toEqual([]);
  });

  it('tasks.json 是链到别处（如同步盘）的符号链接：写到目标、链接本身保留（不被替换成普通文件）', () => {
    const dir = fresh();
    const syncDir = fresh();
    const target = path.join(syncDir, 'tasks.json');
    fs.writeFileSync(target, 'old');
    const link = path.join(dir, 'tasks.json');
    fs.symlinkSync(target, link);
    writeFileAtomic(link, 'new');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('new');
    expect(tmpLeft(dir)).toEqual([]);
    expect(tmpLeft(syncDir)).toEqual([]);
  });

  it('悬空链接 / 目标是目录：拒绝，原状不变，不留临时文件', () => {
    const dir = fresh();
    const dangling = path.join(dir, 'tasks.json');
    fs.symlinkSync(path.join(dir, 'nowhere.json'), dangling);
    expect(() => writeFileAtomic(dangling, 'x')).toThrow();
    expect(fs.existsSync(path.join(dir, 'nowhere.json'))).toBe(false);

    const asDir = path.join(dir, 'prefs.json');
    fs.mkdirSync(asDir);
    expect(() => writeFileAtomic(asDir, 'x')).toThrow();
    expect(fs.statSync(asDir).isDirectory()).toBe(true);
    expect(tmpLeft(dir)).toEqual([]);
  });

  it('readThemePref 容错：缺失/损坏都回落 dark', () => {
    const f = resolveDataFile('prefs.json');
    expect(readThemePref()).toBe('dark');
    writeFileAtomic(f, JSON.stringify({ theme: 'light' }));
    expect(readThemePref()).toBe('light');
    fs.writeFileSync(f, '{broken');
    expect(readThemePref()).toBe('dark');
  });
});
