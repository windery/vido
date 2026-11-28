/**
 * 日期视图分组纯函数：范围计算 + repeat 展开 + 任务按日期收集。
 * 不依赖 Vue/Store，可独立测试。
 */
import type { Task } from '../domain/task';
import { ScheduleRepeat, ScheduleType } from '../domain/schedule';
import { formatDate, parseDate } from './date-formatter';
import { repeatMatches, weeklyStartDate } from './schedule-helper';

export type CalendarGranularity = 'day' | 'week' | 'month';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** 提取任务日程的主日期（"YYYY-MM-DD"）；每周类型/无日程 → null */
export function scheduleDate(task: Task): string | null {
  const s = task.schedule;
  if (!s) return null;
  const pick = (raw?: string): string | null => {
    if (!raw) return null;
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
  };
  switch (s.type) {
    case ScheduleType.QUICK:
      if (s.quickTime?.date) return s.quickTime.date;
      return pick(s.quickTime?.time);
    case ScheduleType.TIME:
      return pick(s.quickTime?.time);
    case ScheduleType.RANGE:
      return pick(s.rangeTime?.startDateTime);
    default:
      return null; // WEEKLY：无主日期，重复日期由 weeklyDates 展开
  }
}

/** 每周重复（`:schedule every monday`）在 [start, end] 内的出现日期；非重复的周几日程无锚定日期，不入日历 */
export function weeklyDates(task: Task, startStr: string, endStr: string): string[] {
  const wt = task.schedule?.type === ScheduleType.WEEKLY ? task.schedule.weeklyTime : undefined;
  if (!wt?.recurring || !wt.days?.length) return [];
  const out: string[] = [];
  const cur = parseDate(startStr)!;
  const end = parseDate(endStr)!;
  while (cur <= end) {
    if (wt.days.includes(cur.getDay())) out.push(formatDate(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

/** repeat 展开：任务主日期在 [start, end] 内的所有出现日期（含 repeat 扩展） */
export function repeatDates(
  dateStr: string,
  repeat: ScheduleRepeat | undefined,
  startStr: string,
  endStr: string
): string[] {
  const base = parseDate(dateStr);
  const start = parseDate(startStr)!;
  const end = parseDate(endStr)!;
  const out: string[] = [];
  if (base && base >= start && base <= end) out.push(dateStr);
  if (!base || !repeat) return out;

  // 只从起始日往后展开（曾把今天才开始的每天重复铺满整月乃至历史年份）
  const cur = new Date(Math.max(start.getTime(), base.getTime()));
  while (cur <= end) {
    if (repeatMatches(cur, base, repeat)) {
      const ds = formatDate(cur);
      if (ds !== dateStr && !out.includes(ds)) out.push(ds);
    }
    cur.setDate(cur.getDate() + 1);
  }
  return out.sort();
}

/** 当前视图范围：day = 锚点当天；week = 锚点所在周（周日~周六）；month = 锚点所在月 */
export function getCalendarRange(
  granularity: CalendarGranularity,
  anchor: string
): { start: Date; end: Date; label: string } {
  const a = parseDate(anchor) || new Date();
  if (granularity === 'day') {
    return { start: a, end: a, label: formatDate(a) };
  }
  if (granularity === 'week') {
    const start = new Date(a);
    start.setDate(a.getDate() - a.getDay()); // 周日
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { start, end, label: `${formatDate(start)} ~ ${formatDate(end)}` };
  }
  const start = new Date(a.getFullYear(), a.getMonth(), 1);
  const end = new Date(a.getFullYear(), a.getMonth() + 1, 0);
  return { start, end, label: `${MONTH_NAMES[a.getMonth()]} ${a.getFullYear()}` };
}

/** 收集范围内任务，按日期分组排序 */
export function collectTasksInRange(
  tasks: Task[],
  granularity: CalendarGranularity,
  anchor: string
): Array<{ date: string; tasks: Task[] }> {
  const { start, end } = getCalendarRange(granularity, anchor);
  const s = formatDate(start);
  const e = formatDate(end);
  const map = new Map<string, Task[]>();
  for (const t of tasks) {
    // 旧存档里「周几 + repeat」叠在一起的日程：以即将到来的那天为起始日按 repeat 展开（新数据已统一为日期 + repeat）
    const legacyWeeklyRepeat = t.schedule?.type === ScheduleType.WEEKLY && t.schedule.repeat;
    const dateStr = scheduleDate(t) ?? (legacyWeeklyRepeat ? weeklyStartDate(t.schedule!) : null);
    const dates = dateStr ? repeatDates(dateStr, t.schedule?.repeat, s, e) : weeklyDates(t, s, e);
    for (const ds of dates) {
      if (!map.has(ds)) map.set(ds, []);
      map.get(ds)!.push(t);
    }
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([date, ts]) => ({ date, tasks: ts }));
}

/** 日期对应的周几名 */
export function weekdayName(dateStr: string): string {
  const d = parseDate(dateStr);
  return d ? DAY_NAMES[d.getDay()] : '';
}

/**
 * 日期组件网格的日期序列（j/k 按此顺序移动日焦点）：
 * day = 锚点当天；week = 锚点所在周 7 天（周日~周六）；
 * month = **仅当月天数**（1..N，1 号对齐其星期列，上/下月日期不占格）
 */
export function calendarGridCells(
  granularity: CalendarGranularity,
  anchor: string
): string[] {
  const a = parseDate(anchor) || new Date();
  if (granularity === 'day') return [anchor];
  if (granularity === 'week') {
    const start = new Date(a);
    start.setDate(a.getDate() - a.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return formatDate(d);
    });
  }
  const year = a.getFullYear();
  const month = a.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: daysInMonth }, (_, i) =>
    formatDate(new Date(year, month, 1 + i))
  );
}
