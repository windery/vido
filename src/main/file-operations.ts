/**
 * Electron 主进程文件操作
 * 处理文件系统操作，通过 IPC 与渲染进程通信
 */

import * as fs from 'fs';
import * as path from 'path';
import { ipcMain } from 'electron';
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

/**
 * 渲染进程只能读写数据目录下的扁平 *.json 文件：拒绝路径分隔符、`..`、隐藏文件名，
 * 防止越界写入/删除数据目录外的文件（path.join 会照单全收 ../）。
 */
export function resolveDataFile(filename: unknown): string {
  if (typeof filename !== 'string' || !/^[\w-][\w.-]*\.json$/.test(filename)) {
    throw new Error(`Invalid data file name: ${String(filename)}`);
  }
  return path.join(getVidoDataDir(), filename);
}

/** 原子写：先写同目录临时文件再 rename，写到一半崩溃/断电也不会留下半截 JSON 把任务数据弄坏 */
export function writeFileAtomic(filePath: string, content: string): void {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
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

/**
 * 初始化文件操作 IPC 处理器
 */
export function initializeFileOperations(): void {
  // 保存 JSON 文件
  ipcMain.handle(
    'save-json-file',
    async (event, filename: string, data: any) => {
      try {
        ensureVidoDataDir();

        const filePath = resolveDataFile(filename);

        const jsonData = JSON.stringify(data, null, 2);
        writeFileAtomic(filePath, jsonData);

        logger.info('FileOperations', `Saved JSON file: ${filePath}`);
        return { success: true, filePath };
      } catch (error) {
        logger.error('FileOperations', 'Failed to save JSON file', error);
        return { success: false, error: (error as Error).message };
      }
    }
  );

  // 加载 JSON 文件
  ipcMain.handle('load-json-file', async (event, filename: string) => {
    try {
      const filePath = resolveDataFile(filename);

      if (!fs.existsSync(filePath)) {
        logger.info('FileOperations', `JSON file not found: ${filePath}`);
        return { success: true, data: null };
      }

      const jsonData = fs.readFileSync(filePath, 'utf8');
      const data = JSON.parse(jsonData);

      logger.info('FileOperations', `Loaded JSON file: ${filePath}`);
      return { success: true, data };
    } catch (error) {
      logger.error('FileOperations', 'Failed to load JSON file', error);
      return { success: false, error: (error as Error).message };
    }
  });

  // 检查 JSON 文件是否存在
  ipcMain.handle('json-file-exists', async (event, filename: string) => {
    try {
      const filePath = resolveDataFile(filename);
      const exists = fs.existsSync(filePath);

      return { success: true, exists };
    } catch (error) {
      logger.error('FileOperations', 'Failed to check file existence', error);
      return { success: false, error: (error as Error).message };
    }
  });

  // 删除 JSON 文件
  ipcMain.handle('delete-json-file', async (event, filename: string) => {
    try {
      const filePath = resolveDataFile(filename);

      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        logger.info('FileOperations', `Deleted JSON file: ${filePath}`);
      }

      return { success: true };
    } catch (error) {
      logger.error('FileOperations', 'Failed to delete JSON file', error);
      return { success: false, error: (error as Error).message };
    }
  });

  // 列出所有 JSON 文件
  ipcMain.handle('list-json-files', async (_event) => {
    try {
      const dataDir = getVidoDataDir();

      if (!fs.existsSync(dataDir)) {
        return { success: true, files: [] };
      }

      const files = fs.readdirSync(dataDir);
      const jsonFiles = files.filter((file) => file.endsWith('.json'));

      logger.info(
        'FileOperations',
        `Found ${jsonFiles.length} JSON files in ${dataDir}`
      );
      return { success: true, files: jsonFiles };
    } catch (error) {
      logger.error('FileOperations', 'Failed to list JSON files', error);
      return { success: false, error: (error as Error).message };
    }
  });

  logger.info('FileOperations', 'IPC handlers initialized');
}
