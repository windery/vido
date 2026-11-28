import { describe, it, expect } from 'vitest';
import { LastLineModeHandler } from '../keyboard/lastline-mode-handler';
import { Store } from '../state/store';
import { Task, TaskState, normalizeTag } from '../task';
import { TaskList } from '../entities/task-list';
import { TaskListManager } from '../manager/task-list-manager';

function setup(): Store {
  const store = new Store();
  const t = new Task(1);
  t.title = 'A';
  t.selected = true;
  t.status = TaskState.SELECTED;
  store.manager = new TaskListManager(new TaskList([t]), 2);
  store.syncSelection();
  return store;
}

const run = (store: Store, cmd: string) => (new LastLineModeHandler() as any).executeVimCommand(cmd, store);

describe('LastLine 命令：参数保留原始大小写', () => {
  it(':new 标题与 :t 标签保留大小写，只有命令名不区分大小写', () => {
    const store = setup();
    run(store, 'NEW Fix OAuth2  Token');
    const created = store.manager.list.selected!;
    expect(created.title).toBe('Fix OAuth2  Token');
    run(store, 't CamelTag');
    expect(store.manager.list.selected!.tags).toEqual(['CamelTag']);
  });

  it(':t #backend 不会存成 #backend（显示成 ##backend）', () => {
    const store = setup();
    run(store, 't #backend');
    expect(store.manager.list.selected!.tags).toEqual(['backend']);
  });

  it(':sort / :p 参数仍不区分大小写', () => {
    const store = setup();
    expect(run(store, 'SORT Priority')).toBe(true);
    run(store, 'p 1');
    expect(store.manager.list.selected!.priority).toBe('P1');
  });
});

describe('normalizeTag', () => {
  it('去前导 # 与空白', () => {
    expect(normalizeTag('  ##work ')).toBe('work');
    expect(normalizeTag('#')).toBe('');
  });
});
