/**
 * 审查第 2 轮回归：含 emoji 的内容经块选删除、跨行移动后 dw，保存并重载后仍是合法、完整的文本。
 */
import { describe, it, expect, vi } from 'vitest';

const disk = vi.hoisted(() => ({ files: {} as Record<string, unknown> }));
vi.mock('../../utils/file-operations-ipc', () => ({
  saveJsonFile: vi.fn(async (name: string, data: unknown) => { disk.files[name] = JSON.parse(JSON.stringify(data)); }),
  loadJsonFile: vi.fn(async (name: string) => disk.files[name] ?? null),
}));

import { Store } from '../state/store';
import { Task, TaskState } from '../task';
import { TaskList } from '../entities/task-list';
import { TaskListManager } from '../manager/task-list-manager';
import { blockRowRange, dropLoneSurrogates } from '../operations/task-crud';

const isWellFormed = (s: string) => dropLoneSurrogates(s) === s;

function navStore(content: string): Store {
  const store = new Store();
  const t = new Task(1);
  t.title = 'A';
  t.selected = true;
  t.status = TaskState.SELECTED;
  t.content = content;
  store.manager = new TaskListManager(new TaskList([t]), 2);
  store.transition('i');
  store.startContentNavigation();
  return store;
}

async function saveReload(store: Store): Promise<string> {
  await store.manager.save();
  return (await TaskListManager.load())!.list.items[0].content;
}

describe('emoji 不被劈开（保存重载后核对完整字符串）', () => {
  it('a😀 b：i → e → Ctrl-V → x 删掉完整的 😀（块选锚点在 emoji 上）', async () => {
    const s = navStore('a😀 b');
    s.moveCursorWordEnd();
    s.startVisual('block');
    s.deleteVisual();
    const saved = await saveReload(s);
    expect(isWellFormed(saved)).toBe(true);
    expect(saved).toBe('a b');
  });

  it('ab / 😀 beta：i → l → j → dw 删掉完整的「😀 」', async () => {
    const s = navStore('ab\n😀 beta');
    s.moveCursorRight();
    s.moveCursorDown();
    expect(s.manager.list.selected!.cursorColumn).toBe(0); // 不落在 emoji 中间
    s.deleteWordForward();
    const saved = await saveReload(s);
    expect(saved).toBe('ab\nbeta');
  });

  it('块选端点：起点归一到字符起点、止点扩到字符末尾（高亮层与删除共用）', () => {
    expect(blockRowRange('a😀b', 0, 1)).toEqual([0, 3]);
    expect(blockRowRange('a😀b', 2, 2)).toEqual([1, 3]);
    expect(blockRowRange('ab', 5, 6)).toEqual([2, 2]);
  });

  it('兜底：内容写入去掉孤立代理项', () => {
    expect(dropLoneSurrogates('a\ud83d b\ude00')).toBe('a b');
    expect(dropLoneSurrogates('a😀')).toBe('a😀');
  });
});
