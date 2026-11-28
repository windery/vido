/**
 * TaskList 聚合根 —— 任务列表的数据和导航/查询逻辑
 * 不可变：所有方法返回新 TaskList
 */

import { Task, TaskState } from '../task';

/** 搜索匹配（与 vido.html 一致：大小写不敏感，匹配标题/内容/标签） */
export function taskMatchesSearch(t: Task, term: string): boolean {
  if (!term) return true;
  const q = term.toLowerCase();
  return (t.title || '').toLowerCase().includes(q)
    || (t.content || '').toLowerCase().includes(q)
    || (t.tags || []).some((x) => x.toLowerCase().includes(q));
}

/** 搜索过滤下是否显示：匹配搜索词，或正在编辑（改名改到不再匹配时，行不能在打字途中消失；
 *  编辑结束后才按搜索词重新过滤）。列表渲染与 Store 的导航/删除口径共用这一个判定。 */
export function visibleUnderSearch(t: Task, term: string): boolean {
  return t.status === TaskState.TITLE_EDITING || t.status === TaskState.CONTENT_EDITING || taskMatchesSearch(t, term);
}

export class TaskList {
  constructor(readonly items: Task[]) {}

  // ======== 查询 ========

  get all(): Task[] {
    return this.items;
  }

  get selected(): Task | null {
    return this.all.find((t) => t.selected) || null;
  }

  get selectedIndex(): number {
    return this.all.findIndex((t) => t.selected);
  }

  // ======== 导航 ========

  selectTask(id: number): TaskList {
    const matchIdx = this.items.reduce(
      (last, t, i) => (t.id === id ? i : last), -1
    );
    if (matchIdx < 0) return this;
    return this.withItems(
      this.items.map((t, i) => ({
        ...t,
        selected: i === matchIdx,
        status: i === matchIdx ? TaskState.SELECTED : TaskState.VIEWING,
      }))
    );
  }

  selectNext(): TaskList {
    const visible = this.all;
    if (visible.length === 0) return this;
    const idx = visible.findIndex((t) => t.selected);
    const nextIdx = idx < visible.length - 1 ? idx + 1 : 0;
    if (nextIdx === idx) return this;
    return this.selectTask(visible[nextIdx].id);
  }

  selectPrevious(): TaskList {
    const visible = this.all;
    if (visible.length === 0) return this;
    const idx = visible.findIndex((t) => t.selected);
    const prevIdx = idx > 0 ? idx - 1 : visible.length - 1;
    if (prevIdx === idx) return this;
    return this.selectTask(visible[prevIdx].id);
  }

  goToFirst(): TaskList {
    const visible = this.all;
    return visible.length > 0 ? this.selectTask(visible[0].id) : this;
  }

  goToLast(): TaskList {
    const visible = this.all;
    return visible.length > 0
      ? this.selectTask(visible[visible.length - 1].id)
      : this;
  }

  /** 取消选中（搜索无匹配时：屏幕上没有任务，就不能有看不见的选中项被 dd/Space 作用到） */
  deselectAll(): TaskList {
    if (!this.items.some((t) => t.selected)) return this;
    return this.withItems(this.items.map((t) => ({ ...t, selected: false, status: TaskState.VIEWING })));
  }

  // ======== 内部工具 ========

  withItems(items: Task[]): TaskList {
    return new TaskList(items);
  }
}
