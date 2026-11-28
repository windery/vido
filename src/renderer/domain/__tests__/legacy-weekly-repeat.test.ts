/**
 * 审查第 1 轮回归：旧存档的「周几」日程（type: weekly）加上重复后，
 * 列表、日历、存档必须是同一个含义（曾保存了 repeat: daily，日历却仍按周几展开或干脆不显示）。
 * 走真实持久化层：旧 JSON 加载 → 设置重复 → 保存 → 重新加载 → 核对列表文本与日历日期。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

const disk = vi.hoisted(() => ({ files: {} as Record<string, unknown> }));
vi.mock('../../utils/file-operations-ipc', () => ({
  saveJsonFile: vi.fn(async (name: string, data: unknown) => { disk.files[name] = JSON.parse(JSON.stringify(data)); }),
  loadJsonFile: vi.fn(async (name: string) => disk.files[name] ?? null),
}));

import { Store } from '../state/store';
import { TaskListManager } from '../manager/task-list-manager';
import { collectTasksInRange } from '../../utils/calendar';
import { getScheduleDisplay } from '../../utils/schedule-helper';

describe('旧周几日程 + 重复', () => {
  afterEach(() => vi.useRealTimers());

  for (const recurring of [false, true]) {
    it(`weekly(days=[周一], recurring=${recurring}) → ed：落成「即将到来的周一 + 每天」，重载后日历从那天起每天出现`, async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 10, 28, 9, 0)); // 2026-11-28 周六
      disk.files['tasks.json'] = {
        tasks: [{ id: 1, title: 'standup', content: '', completed: false, flagged: false, tags: [], indent: 0,
          schedule: { type: 'weekly', weeklyTime: { days: [1], recurring } } }],
        maxId: 1, version: '1.0.0',
      };

      const store = new Store();
      store.manager = (await TaskListManager.load())!;
      store.setScheduleRepeat(1, 'daily');
      await store.manager.save();

      const reloaded = (await TaskListManager.load())!;
      const task = reloaded.list.items[0];
      expect(task.schedule?.type).toBe('quick');
      expect(task.schedule?.quickTime?.date).toBe('2026-11-30');
      expect(task.schedule?.repeat).toBe('daily');
      expect(getScheduleDisplay(task.schedule!, new Date()).text).toBe('2026-11-30');

      const dates = collectTasksInRange(reloaded.list.items, 'month', '2026-11-28').map((d) => d.date);
      expect(dates).toEqual(['2026-11-30']); // 11 月只剩 30 号；不会把 11-02 等之前的周一/每天也铺上
      const dec = collectTasksInRange(reloaded.list.items, 'week', '2026-12-02').map((d) => d.date);
      expect(dec).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
    });
  }

  it('旧存档里已经叠了 weekly + repeat 的日程：日历按「即将到来的那天 + repeat」展开', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 9, 0));
    const t = { id: 2, title: 'x', schedule: { type: 'weekly', weeklyTime: { days: [1], recurring: false }, repeat: 'daily' } } as any;
    expect(collectTasksInRange([t], 'week', '2026-12-02').map((d) => d.date)[0]).toBe('2026-11-30');
  });

  it('旧 weekly(days=[周一], recurring=false) 带显式 repeat: daily：列表显示日期而非 Mon；Space → 12-01、仍每天、未完成；u 还原', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 9, 0));
    disk.files['tasks.json'] = {
      tasks: [{ id: 1, title: 'standup', content: '', completed: false, flagged: false, tags: [], indent: 0, selected: true,
        schedule: { type: 'weekly', weeklyTime: { days: [1], recurring: false }, repeat: 'daily' } }],
      maxId: 1, version: '1.0.0',
    };
    const store = new Store();
    store.manager = (await TaskListManager.load())!;
    store.manager.selectTask(1);
    store.syncSelection();
    expect(getScheduleDisplay(store.manager.list.items[0].schedule!, new Date()).text).toBe('2026-11-30');

    store.toggleTaskCompletion();
    await store.manager.save();
    const reloaded = (await TaskListManager.load())!.list.items[0];
    expect(reloaded.completed).toBe(false);
    expect(reloaded.schedule?.quickTime?.date).toBe('2026-12-01');
    expect(reloaded.schedule?.repeat).toBe('daily');

    store.undo();
    expect(store.manager.list.items[0].schedule?.type).toBe('weekly');
    expect(store.manager.list.items[0].completed).toBe(false);
  });
});
