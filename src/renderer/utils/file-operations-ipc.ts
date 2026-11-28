/**
 * 文件操作工具函数 - IPC 客户端
 * 通过 Electron IPC 与主进程通信来操作文件
 */

import { logger } from './logger';

// 获取 Electron IPC 渲染进程 API
const electronAPI = (window as any).electronAPI || (window as any).ipcRenderer;

/**
 * 检查是否在 Electron 环境中
 */
function isElectronEnvironment(): boolean {
  return typeof electronAPI !== 'undefined';
}

/**
 * 将数据保存为 JSON 文件
 */
export async function saveJsonFile(filename: string, data: any): Promise<void> {
  if (!isElectronEnvironment()) {
    logger.warn(
      'FileOperations',
      'Not in Electron environment, falling back to localStorage'
    );
    // 在非 Electron 环境中回退到 localStorage
    localStorage.setItem(`vido-${filename}`, JSON.stringify(data));
    return;
  }

  try {
    const result = await electronAPI.invoke('save-json-file', filename, data);

    if (result.success) {
      logger.debug('FileOperations', `Saved JSON file: ${filename}`); // 主进程已记 INFO（含完整路径），此处不重复
    } else {
      throw new Error(result.error);
    }
  } catch (error) {
    logger.error('FileOperations', 'Failed to save JSON file', {
      error,
      filename,
    });
    throw error;
  }
}

/**
 * 从 JSON 文件加载数据
 */
export async function loadJsonFile(filename: string): Promise<any | null> {
  if (!isElectronEnvironment()) {
    logger.warn(
      'FileOperations',
      'Not in Electron environment, falling back to localStorage'
    );
    // 在非 Electron 环境中回退到 localStorage
    const data = localStorage.getItem(`vido-${filename}`);
    if (!data) return null;
    try {
      return JSON.parse(data);
    } catch {
      return null;
    }
  }

  try {
    const result = await electronAPI.invoke('load-json-file', filename);

    if (result.success) {
      logger.debug('FileOperations', `Loaded JSON file: ${filename}`);
      return result.data;
    } else {
      throw new Error(result.error);
    }
  } catch (error) {
    logger.error('FileOperations', 'Failed to load JSON file', {
      error,
      filename,
    });
    return null;
  }
}
