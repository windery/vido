import { describe, it, expect } from 'vitest';
import { TaskList } from '../entities/task-list';
import { Task, TaskPriority } from '../task';
import { sortTasks, pasteTask, deleteSelected } from '../operations/task-crud';

function task(id: number, title: string, opts: Partial<Task> = {}): Task {
  const t = new Task(id);
  t.title = title;
  Object.assign(t, opts);
  return t;
}

const titles = (l: TaskList) => l.items.map((t) => t.title);

describe(':sort priority', () => {
  it('未设置优先级排在所有已设置的之后（默认空 ≠ 中）', () => {
    const list = new TaskList([
      task(1, 'none'),
      task(2, 'low', { priority: TaskPriority.LOW }),
      task(3, 'high', { priority: TaskPriority.HIGH }),
      task(4, 'mid', { priority: TaskPriority.MEDIUM }),
    ]);
    expect(titles(sortTasks(list, 'priority'))).toEqual(['high', 'mid', 'low', 'none']);
  });

  it('同优先级保持原相对顺序（稳定排序）', () => {
    const list = new TaskList([task(1, 'a'), task(2, 'b'), task(3, 'c', { priority: TaskPriority.LOW })]);
    expect(titles(sortTasks(list, 'priority'))).toEqual(['c', 'a', 'b']);
  });
});

describe(':sort 保持子任务跟随父任务', () => {
  const tree = () =>
    new TaskList([
      task(1, 'Zeta'),
      task(2, 'z-child', { indent: 1 }),
      task(3, 'a-child', { indent: 1 }),
      task(4, 'Alpha'),
      task(5, 'Mid'),
      task(6, 'm-child', { indent: 1 }),
    ]);

  it('title：父任务按标题排，子任务整体跟随且组内排序，绝不出现首行孤儿子任务', () => {
    const sorted = sortTasks(tree(), 'title');
    expect(titles(sorted)).toEqual(['Alpha', 'Mid', 'm-child', 'Zeta', 'a-child', 'z-child']);
    expect(sorted.items[0].indent).toBe(0);
  });

  it('所有排序类型都不会让子任务换父任务', () => {
    for (const type of ['title', 'priority', 'created', 'updated', 'completed']) {
      const sorted = sortTasks(tree(), type);
      const parentOf = new Map<string, string>();
      let parent = '';
      for (const t of sorted.items) {
        if (t.indent === 0) parent = t.title;
        else parentOf.set(t.title, parent);
      }
      expect(parentOf.get('z-child'), type).toBe('Zeta');
      expect(parentOf.get('a-child'), type).toBe('Zeta');
      expect(parentOf.get('m-child'), type).toBe('Mid');
    }
  });
});

describe('粘贴与删除不拆散子任务分组', () => {
  const tree = (selectedId: number) => {
    const items = [
      task(1, 'P1'),
      task(2, 'c1', { indent: 1 }),
      task(3, 'c2', { indent: 1 }),
      task(4, 'P2'),
    ];
    items.forEach((t) => { t.selected = t.id === selectedId; });
    return new TaskList(items);
  };
  const clip = task(0, 'X');
  const shape = (l: TaskList) => l.items.map((t) => `${t.indent ? '  ' : ''}${t.title}`);

  it('父任务上 p：落在整组子任务之后（子任务仍归原父任务）', () => {
    expect(shape(pasteTask(tree(1), clip).list)).toEqual(['P1', '  c1', '  c2', 'X', 'P2']);
  });

  it('父任务上 P：落在父任务之前', () => {
    expect(shape(pasteTask(tree(1), clip, true).list)).toEqual(['X', 'P1', '  c1', '  c2', 'P2']);
  });

  it('子任务上 p / P：粘贴成同组子任务', () => {
    expect(shape(pasteTask(tree(2), clip).list)).toEqual(['P1', '  c1', '  X', '  c2', 'P2']);
    expect(shape(pasteTask(tree(2), clip, true).list)).toEqual(['P1', '  X', '  c1', '  c2', 'P2']);
  });

  it('剪贴板为空：不变', () => {
    const l = tree(1);
    expect(pasteTask(l, null).list).toBe(l);
  });

  it('删除父任务：子任务升为顶级，不被上方任务收养', () => {
    const items = [task(9, 'Above'), ...tree(1).items];
    items.forEach((t) => { t.selected = t.id === 1; });
    expect(shape(deleteSelected(new TaskList(items)))).toEqual(['Above', 'c1', 'c2', 'P2']);
  });
});
