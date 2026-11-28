import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import CalendarView from '../CalendarView.vue';
import { Task, TaskPriority } from '../../domain/task';
import { createSpecificDateTimeSchedule } from '../../utils/schedule-helper';
import { formatDate } from '../../utils/date-formatter';

const baseProps = {
  tasks: [],
  granularity: 'month' as const,
  anchor: '2026-05-08',
  selectedDate: '2026-05-08',
  selectedTaskId: undefined,
  dayDetail: false,
};

describe('CalendarView — 仅当月天数网格（上/下月不占格）', () => {
  it('month 视图只渲染当月天数（2026-05 有 31 格），无邻月格', () => {
    const wrapper = mount(CalendarView, { props: baseProps });
    const cells = wrapper.findAll('.cal-cell');
    expect(cells.length).toBe(31);
    expect(cells.every((c) => c.text().includes('-'))).toBe(false);
  });

  it('1 号对齐其星期列（2026-05-01 是周五 → 第 6 列）', () => {
    const wrapper = mount(CalendarView, { props: baseProps });
    const cells = wrapper.findAll('.cal-cell');
    expect((cells[0].element as HTMLElement).style.gridColumnStart).toBe('6');
  });

  it('1 号列取当月 1 号的星期，与锚点是哪天无关（锚点 11-28 周六，11-01 周日 → 第 1 列）', () => {
    // 回归：曾用锚点日的星期定 1 号列，锚点不在 1 号同星期时整月错位（28 号周六显示在周五列）
    for (const anchor of ['2026-11-28', '2026-11-01', '2026-11-18']) {
      const wrapper = mount(CalendarView, { props: { ...baseProps, anchor, selectedDate: anchor } });
      const first = wrapper.findAll('.cal-cell')[0].element as HTMLElement;
      expect(first.style.gridColumnStart, anchor).toBe('1');
    }
  });

  it('2 月（非闰年 28 天）：只渲染 28 格', () => {
    const wrapper = mount(CalendarView, {
      props: { ...baseProps, anchor: '2026-02-10', selectedDate: '2026-02-10' },
    });
    expect(wrapper.findAll('.cal-cell').length).toBe(28);
  });

  it('week 视图：7 列日计划表（每周 7 格，无置灰月格）', () => {
    const wrapper = mount(CalendarView, {
      props: { ...baseProps, granularity: 'week', anchor: '2026-05-08', selectedDate: '2026-05-08' },
    });
    const cells = wrapper.findAll('.cal-cell');
    expect(cells.length).toBe(7);
    expect(cells.filter((c) => c.classes().includes('is-out')).length).toBe(0);
    expect(cells.filter((c) => c.classes().includes('is-week')).length).toBe(0);
    // 选中列有焦点框
    expect(cells.filter((c) => c.classes().includes('is-focused')).length).toBe(1);
  });

  it('week 跨月：列头各标自己月份（8/30、31、9/1…），活跃周 7 格完整', () => {
    // 活跃周 08-30..09-05（anchor 周日 08-30）
    const wrapper = mount(CalendarView, {
      props: { ...baseProps, granularity: 'week', anchor: '2026-08-30', selectedDate: '2026-08-30' },
    });
    const cells = wrapper.findAll('.cal-cell');
    expect(cells.length).toBe(7);
    const heads = wrapper.findAll('.cal-cell-head');
    expect(heads[0].text()).toContain('8/30'); // 周日 8/30
    expect(heads[1].text()).toContain('31'); // 周一 8/31（同月不带前缀）
    expect(heads[2].text()).toContain('9/1'); // 周二 9/1（跨月带月前缀）
    expect(heads[6].text()).toContain('5'); // 周六 9/5
  });

  it('day 视图走详情分支，不渲染网格', () => {
    const wrapper = mount(CalendarView, {
      props: { ...baseProps, granularity: 'day' },
    });
    expect(wrapper.findAll('.cal-cell').length).toBe(1); // cal-single 单格
    expect(wrapper.find('.cal-grid').exists()).toBe(false);
  });

  it('今天标记 is-today（不再用高亮边框，与选中日焦点区分）', () => {
    const today = formatDate(new Date());
    const wrapper = mount(CalendarView, {
      props: { ...baseProps, anchor: today, selectedDate: today },
    });
    const todayCell = wrapper.findAll('.cal-cell').find((c) => c.classes().includes('is-today'));
    expect(todayCell).toBeTruthy();
    // 今天 ≠ 选中焦点：两个状态独立（样式上今天无边框、焦点有边框）
    const focused = wrapper.findAll('.cal-cell').find((c) => c.classes().includes('is-focused'));
    expect(focused).toBeTruthy();
  });

  it('头部不常驻快捷键提示（按 ? 查询，与配置面板一致）', () => {
    const wrapper = mount(CalendarView, { props: baseProps });
    expect(wrapper.find('.cal-hint').exists()).toBe(false);
  });

  it('任务格显示优先级与日程时间标记（!!! / ◷10:00）', () => {
    const t = new Task(1);
    t.title = 'A';
    t.priority = TaskPriority.HIGH;
    t.schedule = createSpecificDateTimeSchedule('2026-05-08 10:00:00');
    const wrapper = mount(CalendarView, { props: { ...baseProps, tasks: [t] } });
    const row = wrapper.find('.cal-task');
    expect(row.find('.cal-pri').text()).toBe('!!!');
    expect(row.find('.cal-time').text()).toBe('◷10:00');
    // 无优先级/无时间的任务不渲染标记
    const t2 = new Task(2);
    t2.title = 'B';
    const w2 = mount(CalendarView, { props: { ...baseProps, anchor: '2026-05-08', tasks: [t2] } });
    expect(w2.find('.cal-task .cal-pri').exists()).toBe(false);
    expect(w2.find('.cal-task .cal-time').exists()).toBe(false);
  });
});
