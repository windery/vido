import { Schedule } from './schedule';

export class Task {
  id: number;
  title: string;
  content: string;
  completed: boolean;
  flagged: boolean;
  selected: boolean;
  status: TaskState;
  tags?: string[];
  priority?: TaskPriority;
  schedule?: Schedule;
  configState?: string;
  /** 最近一次数据变更时间戳（ms），供 :sort updated */
  updatedAt?: number;
  /** 剪贴板任务保留原始任务 id，供 paste 日志记录来源 */
  sourceId?: number;
  cursorLine: number;
  cursorColumn: number;
  /** 缩进层级（子任务）：0 = 顶级，tab 缩进、Shift+Tab 取消 */
  indent: number;

  constructor(id?: number) {
    this.id = id || 0;
    this.title = '';
    this.content = '';
    this.selected = false;
    this.status = TaskState.VIEWING;
    this.tags = [];
    this.priority = undefined;
    this.completed = false;
    this.flagged = false;
    this.cursorLine = 0;
    this.cursorColumn = 0;
    this.indent = 0;
  }
}

export enum TaskState {
  VIEWING,
  SELECTED,
  CONTENT_NAVIGATION,
  TITLE_EDITING,
  CONTENT_EDITING,
}

export enum TaskPriority {
  LOW = 'P3',
  MEDIUM = 'P2',
  HIGH = 'P1',
}

/** 标签规范化：去首尾空白与前导 #（显示时统一加 #，用户习惯性输入 #backend 不应变成 ##backend）；空串表示无效 */
export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').trim();
}
