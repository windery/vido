/**
 * 主进程 Logger 实现
 * 直接写入磁盘文件；格式与渲染进程保持一致（见 docs/superpowers/specs/2026-08-01-logging-design.md）
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { getVidoLogDir } from './paths';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

export interface LogEntry {
  level: LogLevel;
  module: string;
  message: string;
  data?: any;
}

export const LEVEL_ORDER: Record<LogLevel, number> = {
  DEBUG: 1,
  INFO: 2,
  WARN: 3,
  ERROR: 4,
};

export const LOG_LEVEL: LogLevel =
  ((process.env.VIDO_LOG_LEVEL as LogLevel) || 'INFO');

/** 纯函数：按级别阈值判断是否输出（与渲染进程同构） */
export function shouldLog(level: LogLevel, threshold: LogLevel = LOG_LEVEL): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[threshold];
}

/** 纯函数：唯一日志格式来源（与渲染进程同构） */
export function formatLogEntry(level: LogLevel, module: string, message: string, data?: any): string {
  const ts = new Date().toISOString();
  let line = `${ts} [${level}] [${module}] ${message}`;
  if (data !== undefined && data !== null) {
    const normalized = data instanceof Error ? { error: data.message } : data;
    const parts = Object.entries(normalized).map(([k, v]) => `${k}=${JSON.stringify(v)}`);
    if (parts.length > 0) line += ` | ${parts.join(' | ')}`;
  }
  return line;
}

/** 渲染进程经 IPC 送来的日志：只接受结构化对象，规整字段，杜绝换行伪造日志行与超大写盘（字符串形式不接受） */
export function sanitizeLogEntry(raw: unknown): LogEntry {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const level = (['DEBUG', 'INFO', 'WARN', 'ERROR'] as const).find((l) => l === r.level) ?? 'INFO';
  const oneLine = (v: unknown, max: number) => String(v ?? '').replace(/[\r\n]+/g, ' ⏎ ').slice(0, max);
  const module = /^[\w.-]{1,40}$/.test(String(r.module)) ? String(r.module) : 'Renderer';
  let data: unknown = undefined;
  if (r.data !== undefined && r.data !== null) {
    try {
      const json = JSON.stringify(r.data);
      data = json && json.length <= 8_000 && typeof r.data === 'object' ? r.data : { data: oneLine(json, 8_000) };
    } catch {
      data = { data: '[unserializable]' };
    }
  }
  return { level, module, message: oneLine(r.message, 2_000), data };
}

/** 当日日志文件路径：<root>/log/vido-YYYY-MM-DD.log（dev: ~/.vido-dev/log，prod: ~/.vido/log） */
export function getLogFilePath(): string {
  const dateString = new Date().toISOString().split('T')[0];
  return path.join(getVidoLogDir(), `vido-${dateString}.log`);
}

/** 写入日志文件。接受结构化 entry 或（兼容）已格式化字符串 */
export function writeLogToFile(entry: LogEntry | string): void {
  try {
    if (typeof entry === 'string') {
      fs.appendFileSync(getLogFilePath(), `${new Date().toISOString()} ${entry}\n`);
      return;
    }
    if (!shouldLog(entry.level)) return;

    const logDir = getVidoLogDir();
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }

    fs.appendFileSync(getLogFilePath(), `${formatLogEntry(entry.level, entry.module, entry.message, entry.data)}\n`);
  } catch (error) {
    console.error('Failed to write log:', error);
  }
}

// 主进程 logger 对象 - 接收结构化参数
export const logger = {
  info: (module: string, message: string, data?: any) => {
    writeLogToFile({ level: 'INFO', module, message, data });
  },
  warn: (module: string, message: string, data?: any) => {
    writeLogToFile({ level: 'WARN', module, message, data });
  },
  error: (module: string, message: string, data?: any) => {
    writeLogToFile({ level: 'ERROR', module, message, data });
  },
  debug: (module: string, message: string, data?: any) => {
    writeLogToFile({ level: 'DEBUG', module, message, data });
  },
};
