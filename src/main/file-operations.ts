/**
 * Electron 主进程文件操作
 * 处理文件系统操作，通过 IPC 与渲染进程通信
 */

import * as fs from 'fs';
import * as path from 'path';
import { ipcMain } from 'electron';
import { randomBytes } from 'node:crypto';
import { logger } from './logger';
import { getVidoDataDir } from './paths';

/**
 * 确保 <root>/data 目录存在（dev: ~/.vido-dev/data，prod: ~/.vido/data）
 */
function ensureVidoDataDir(): void {
  const dataDir = getVidoDataDir();

  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
      logger.info('FileOperations', `Created data directory: ${dataDir}`);
    }
  } catch (error) {
    logger.error(
      'FileOperations',
      'Failed to create data directory',
      error
    );
    throw error;
  }
}

/** 渲染进程能读写的全部数据文件（固定文件名，渲染进程无法指定任何路径） */
export const DATA_FILES = ['tasks.json', 'prefs.json'] as const;

/** 把渲染进程传来的文件名映射到数据目录下的固定文件；名单外一律拒绝 */
export function resolveDataFile(filename: unknown): string {
  if (typeof filename !== 'string' || !(DATA_FILES as readonly string[]).includes(filename)) {
    throw new Error(`Invalid data file name: ${String(filename)}`);
  }
  return path.join(getVidoDataDir(), filename);
}

/**
 * 原子写：同目录随机名临时文件（wx 排他创建，不跟随已存在的同名路径）→ 写入并 fsync → rename 覆盖。
 * - 目标已是符号链接（例如用户把 tasks.json 链到同步盘）：写到链接最终指向的文件并保留链接本身，
 *   与旧版直接写入（跟随链接）的结果一致，不会把链接静默替换成普通文件、让同步目标停在旧版本；
 * - 最终目标不是普通文件（目录、悬空链接等）或当前用户无权写入（只读文件）：拒绝，原数据不动；
 * - 任何一步失败都清理本次临时文件。
 * 断电持久性只保证到「内容已 fsync + rename 原子替换」，不做目录 fsync。
 */
export function writeFileAtomic(filePath: string, content: string): void {
  let target = filePath;
  let mode = 0o644;
  const linkStat = lstatOrNull(filePath);
  if (linkStat) {
    if (linkStat.isSymbolicLink()) {
      if (!fs.existsSync(filePath)) throw new Error(`Refusing to write through a dangling link: ${filePath}`);
      target = fs.realpathSync(filePath);
    }
    const st = fs.statSync(target);
    if (!st.isFile()) throw new Error(`Refusing to overwrite a non-regular file: ${target}`);
    mode = st.mode & 0o777;
    // 保留目标文件自身的写授权语义：rename 只看目录权限，会绕过只读文件（含链到同步盘的只读目标）。
    // 以可写方式打开（不截断）实测授权，失败就停止，原文件与链接都不动。
    fs.closeSync(fs.openSync(target, 'r+'));
  }
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${randomBytes(6).toString('hex')}.tmp`);
  let fd: number | undefined;
  let created = false;
  try {
    fd = fs.openSync(tmp, 'wx', mode);
    created = true;
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, target);
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    // 只清理本次自己创建的临时文件：wx 碰上同名已存在的项（EEXIST）时那不是我们的，不能删
    if (created) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* 已被 rename 走或不存在 */
      }
    }
    throw error;
  }
}

function lstatOrNull(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

/** 主进程建窗前同步读取主题偏好（首帧前套用，避免深浅色闪屏）；读不到一律 dark */
export function readThemePref(): 'light' | 'dark' {
  try {
    const prefs = JSON.parse(fs.readFileSync(resolveDataFile('prefs.json'), 'utf8'));
    return prefs?.theme === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/** 发送者校验函数：由 main/index.ts 注入（只放行主窗口顶层帧上的应用页面） */
export type SenderGuard = (frame: Electron.WebFrameMain | null | undefined) => boolean;

/**
 * 初始化文件操作 IPC 处理器：只有渲染进程实际使用的读/写两个通道
 */
export function initializeFileOperations(isTrusted: SenderGuard): void {
  ipcMain.handle('save-json-file', async (event, filename: string, data: unknown) => {
    try {
      if (!isTrusted(event.senderFrame)) throw new Error('Untrusted IPC sender');
      ensureVidoDataDir();
      const filePath = resolveDataFile(filename);
      writeFileAtomic(filePath, JSON.stringify(data, null, 2));
      logger.info('FileOperations', `Saved JSON file: ${filePath}`);
      return { success: true, filePath };
    } catch (error) {
      logger.error('FileOperations', 'Failed to save JSON file', error);
      return { success: false, error: (error as Error).message };
    }
  });

  ipcMain.handle('load-json-file', async (event, filename: string) => {
    try {
      if (!isTrusted(event.senderFrame)) throw new Error('Untrusted IPC sender');
      const filePath = resolveDataFile(filename);
      if (!fs.existsSync(filePath)) {
        logger.info('FileOperations', `JSON file not found: ${filePath}`);
        return { success: true, data: null };
      }
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      logger.info('FileOperations', `Loaded JSON file: ${filePath}`);
      return { success: true, data };
    } catch (error) {
      logger.error('FileOperations', 'Failed to load JSON file', error);
      return { success: false, error: (error as Error).message };
    }
  });
}
