// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
// 故障注入：模拟写到一半磁盘满（写临时文件 fd 时抛错）与 rename 失败
const failures = vi.hoisted(() => ({ write: false, rename: false, exist: false }));
vi.mock('fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('fs')>();
  return {
    ...real,
    writeFileSync: (...args: Parameters<typeof real.writeFileSync>) => {
      if (failures.write) {
        real.writeFileSync(args[0], 'partial-'); // 往正在写的目标先写进半截内容，再失败（直接覆写实现会因此毁掉旧文件）
        throw new Error('ENOSPC: disk full');
      }
      return real.writeFileSync(...args);
    },
    openSync: (...args: Parameters<typeof real.openSync>) => {
      // 模拟随机临时名碰撞：别人恰好已有同名文件，wx 排他创建因此 EEXIST
      if (failures.exist && args[1] === 'wx') real.writeFileSync(args[0] as string, 'someone-else');
      return real.openSync(...args);
    },
    renameSync: (...args: Parameters<typeof real.renameSync>) => {
      if (failures.rename) throw new Error('EXDEV: rename failed');
      return real.renameSync(...args);
    },
  };
});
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

  it('写到一半失败：旧 tasks.json 字节完整保留，错误抛出，临时文件被清理', () => {
    const dir = fresh();
    const f = path.join(dir, 'tasks.json');
    const old = JSON.stringify({ tasks: [{ id: 1, title: '旧数据' }] });
    fs.writeFileSync(f, old);
    failures.write = true;
    try {
      expect(() => writeFileAtomic(f, '{"tasks":[]}')).toThrow(/ENOSPC/);
    } finally {
      failures.write = false;
    }
    expect(fs.readFileSync(f, 'utf8')).toBe(old);
    expect(tmpLeft(dir)).toEqual([]);
  });

  it('rename 失败：错误向上传播，旧文件不变，临时文件被清理', () => {
    const dir = fresh();
    const f = path.join(dir, 'tasks.json');
    fs.writeFileSync(f, 'old');
    failures.rename = true;
    try {
      expect(() => writeFileAtomic(f, 'new')).toThrow(/rename failed/);
    } finally {
      failures.rename = false;
    }
    expect(fs.readFileSync(f, 'utf8')).toBe('old');
    expect(tmpLeft(dir)).toEqual([]);
  });

  const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;

  it.skipIf(asRoot)('目标文件只读（直接或经符号链接）：拒绝保存，原字节与链接都保留；可写链接照常成功', () => {
    const dir = fresh();
    const syncDir = fresh();
    const target = path.join(syncDir, 'tasks.json');
    fs.writeFileSync(target, 'readonly-original');
    fs.chmodSync(target, 0o444);
    const link = path.join(dir, 'tasks.json');
    fs.symlinkSync(target, link);
    expect(() => writeFileAtomic(link, 'new')).toThrow(/EACCES|EPERM/);
    expect(fs.readFileSync(target, 'utf8')).toBe('readonly-original');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(tmpLeft(syncDir)).toEqual([]);

    const plain = path.join(dir, 'prefs.json');
    fs.writeFileSync(plain, 'ro');
    fs.chmodSync(plain, 0o444);
    expect(() => writeFileAtomic(plain, 'new')).toThrow(/EACCES|EPERM/);
    expect(fs.readFileSync(plain, 'utf8')).toBe('ro');

    fs.chmodSync(target, 0o644);
    writeFileAtomic(link, 'writable-ok');
    expect(fs.readFileSync(target, 'utf8')).toBe('writable-ok');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  });

  it('临时名碰撞（EEXIST）：报错，且不删除那个不属于本次的同名文件', () => {
    const dir = fresh();
    const f = path.join(dir, 'tasks.json');
    fs.writeFileSync(f, 'old');
    failures.exist = true;
    try {
      expect(() => writeFileAtomic(f, 'new')).toThrow(/EEXIST/);
    } finally {
      failures.exist = false;
    }
    expect(fs.readFileSync(f, 'utf8')).toBe('old');
    const others = tmpLeft(dir);
    expect(others).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, others[0]), 'utf8')).toBe('someone-else');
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
