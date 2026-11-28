import { Schedule, ScheduleRepeat, ScheduleType, Weekday } from '../domain/schedule';
import { logger } from './logger';
import {
  getCurrentDate,
  getTomorrowDate,
  parseDateTime,
  parseDate,
  formatDate,
} from './date-formatter';

export function getScheduleDisplayText(schedule: Schedule): string {
  return schedule.getDisplayText();
}

export function getScheduleShortText(schedule: Schedule): string {
  return schedule.getShortText();
}

/** 提取日程的时刻（HH:MM）；无时间信息返回 ''。供日历任务格等紧凑展示使用（显示文本对过期日程不携带时间） */
export function getScheduleTime(schedule: Schedule): string {
  const raw =
    schedule.type === ScheduleType.RANGE
      ? schedule.rangeTime?.startDateTime
      : schedule.quickTime?.time;
  if (raw) {
    const d = parseDateTime(raw);
    if (d) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  const m = schedule.getDisplayText().match(/(\d{1,2}:\d{2})/);
  return m ? m[1] : '';
}

export function createTodaySchedule(): Schedule {
  return new Schedule(ScheduleType.QUICK, {
    quickTime: { date: getCurrentDate() },
  });
}

export function createTomorrowSchedule(): Schedule {
  return new Schedule(ScheduleType.QUICK, {
    quickTime: { date: getTomorrowDate() },
  });
}

export function createSpecificDateSchedule(date: string): Schedule {
  return new Schedule(ScheduleType.QUICK, {
    quickTime: { date },
  });
}

export function createSpecificDateTimeSchedule(dateTime: string): Schedule {
  return new Schedule(ScheduleType.TIME, {
    quickTime: { time: dateTime },
  });
}

export function createWeekdaySchedule(
  weekday: Weekday,
  recurring: boolean = false
): Schedule {
  return new Schedule(ScheduleType.WEEKLY, {
    weeklyTime: { days: [weekday], recurring },
  });
}

export function createTimeRangeSchedule(
  startTime: string,
  endTime: string
): Schedule {
  const today = getCurrentDate();
  return new Schedule(ScheduleType.RANGE, {
    rangeTime: {
      startDateTime: `${today} ${startTime}`,
      endDateTime: `${today} ${endTime}`,
    },
  });
}

export function createDateTimeRangeSchedule(
  startDateTime: string,
  endDateTime: string
): Schedule {
  return new Schedule(ScheduleType.RANGE, {
    rangeTime: { startDateTime, endDateTime },
  });
}

const WEEKDAY_KEYWORDS: Record<string, Weekday> = {
  '周一': Weekday.MONDAY, '星期一': Weekday.MONDAY,
  'monday': Weekday.MONDAY, 'mon': Weekday.MONDAY,
  '周二': Weekday.TUESDAY, '星期二': Weekday.TUESDAY,
  'tuesday': Weekday.TUESDAY, 'tue': Weekday.TUESDAY,
  '周三': Weekday.WEDNESDAY, '星期三': Weekday.WEDNESDAY,
  'wednesday': Weekday.WEDNESDAY, 'wed': Weekday.WEDNESDAY,
  '周四': Weekday.THURSDAY, '星期四': Weekday.THURSDAY,
  'thursday': Weekday.THURSDAY, 'thu': Weekday.THURSDAY,
  '周五': Weekday.FRIDAY, '星期五': Weekday.FRIDAY,
  'friday': Weekday.FRIDAY, 'fri': Weekday.FRIDAY,
  '周六': Weekday.SATURDAY, '星期六': Weekday.SATURDAY,
  'saturday': Weekday.SATURDAY, 'sat': Weekday.SATURDAY,
  '周日': Weekday.SUNDAY, '星期日': Weekday.SUNDAY,
  'sunday': Weekday.SUNDAY, 'sun': Weekday.SUNDAY,
};

const REPEAT_KEYWORDS: Array<{ word: string; repeat: ScheduleRepeat }> = [
  // :help 与 Tab 补全写的是 every day/week/month/year，必须能解析
  { word: 'every day', repeat: 'daily' },
  { word: 'every week', repeat: 'weekly' },
  { word: 'every month', repeat: 'monthly' },
  { word: 'every year', repeat: 'yearly' },
  { word: 'daily', repeat: 'daily' },
  { word: 'weekly', repeat: 'weekly' },
  { word: 'monthly', repeat: 'monthly' },
  { word: 'yearly', repeat: 'yearly' },
  { word: '每天', repeat: 'daily' },
  { word: '每星期', repeat: 'weekly' },
  { word: '每周', repeat: 'weekly' },
  { word: '每月', repeat: 'monthly' },
  { word: '每年', repeat: 'yearly' },
];

/** 从输入尾部剥离 repeat 关键词（"2026-05-08 daily" → 日期 + daily） */
export function parseRepeatKeyword(timeStr: string): { body: string; repeat: ScheduleRepeat | undefined } {
  const trimmed = timeStr.trim().toLowerCase();
  for (const { word, repeat } of REPEAT_KEYWORDS) {
    if (trimmed === word) return { body: '', repeat };
    if (trimmed.endsWith(` ${word}`)) {
      return { body: trimmed.slice(0, -(word.length + 1)).trim(), repeat };
    }
  }
  return { body: trimmed, repeat: undefined };
}

/** 周几日程的起始日：days 里最近一个即将到来的那天（今天正是则今天），YYYY-MM-DD；无 days 返回 null */
export function weeklyStartDate(schedule: Schedule, today: Date = new Date()): string | null {
  const days = schedule.weeklyTime?.days;
  if (!days?.length) return null;
  const ahead = Math.min(...days.map((d) => (d - today.getDay() + 7) % 7));
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + ahead);
  return formatDate(d);
}

/** 旧存档里「周几 + 显式 repeat」叠加的日程换算成「即将到来的那天 + 同一 repeat」；其余原样返回。
 *  列表显示、日历展开、Space 完成都先经过这里，三处对同一条旧数据的理解一致。 */
export function normalizeLegacyWeekly(schedule: Schedule, today: Date = new Date()): Schedule {
  if (schedule.type !== ScheduleType.WEEKLY || !schedule.repeat) return schedule;
  const start = weeklyStartDate(schedule, today);
  return start ? new Schedule(ScheduleType.QUICK, { quickTime: { date: start }, repeat: schedule.repeat }) : schedule;
}

/** 给 Schedule 加上 repeat，统一成「具体起始日期 + 重复规则」：
 *  周几日程先落到即将到来的那天（周几规则和 repeat 叠在一起时，列表、日历、存档各自理解不一致）；无日期时用今天兜底 */
export function withRepeat(schedule: Schedule, repeat: ScheduleRepeat): Schedule {
  if (schedule.type === ScheduleType.WEEKLY) {
    const start = weeklyStartDate(schedule);
    if (start) return new Schedule(ScheduleType.QUICK, { quickTime: { date: start }, repeat });
  }
  return applyRepeat(schedule, repeat);
}

/** 给 Schedule 应用 repeat；无日期时用今天兜底 */
function applyRepeat(schedule: Schedule, repeat: ScheduleRepeat): Schedule {
  const body = schedule.getShortText();
  let s = schedule;
  // 无日期（只有时间/范围）时附加今天日期，保证 repeat 有锚点
  if (schedule.type !== ScheduleType.WEEKLY && !body) {
    s = createSpecificDateTimeSchedule(`${getCurrentDate()} 10:00:00`);
  }
  return new Schedule(s.type, {
    quickTime: s.quickTime,
    weeklyTime: s.weeklyTime,
    rangeTime: s.rangeTime,
    repeat,
  });
}

function parseScheduleBody(timeStr: string): Schedule | null {
  const trimmed = timeStr.trim().toLowerCase();

  if (trimmed === '今天' || trimmed === 'today') {
    return createTodaySchedule();
  }
  if (trimmed === '明天' || trimmed === 'tomorrow') {
    return createTomorrowSchedule();
  }
  if (trimmed === '下周' || trimmed === 'next week' || trimmed === 'next_week') {
    const now = new Date();
    const day = now.getDay();
    const daysUntilNextMonday = (8 - (day === 0 ? 7 : day)) % 7 || 7;
    const nextMonday = new Date(now);
    nextMonday.setDate(now.getDate() + daysUntilNextMonday);
    return createSpecificDateSchedule(formatDate(nextMonday));
  }

  const isRecurring = trimmed.startsWith('每') || trimmed.startsWith('every');
  const cleanTrimmed = isRecurring
    ? trimmed.replace(/^每|^every\s*/, '').trim()
    : trimmed;

  // 周几：every/每 → 每周重复；单独的周几 = 即将到来的那一天（今天正是则今天），落成具体日期，
  // 这样会进日历、会过期（无锚点的「周一」既不知道是哪周，也永远不会过期）
  const weekdaySchedule = (weekday: Weekday): Schedule => {
    if (isRecurring) {
      // every monday = 从即将到来的周一起每周重复（具体起始日期 + weekly，与 ed/ew 同一模型，完成后能滚到下一次）
      return withRepeat(new Schedule(ScheduleType.WEEKLY, { weeklyTime: { days: [weekday], recurring: true } }), 'weekly');
    }
    const d = new Date();
    d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7));
    return createSpecificDateSchedule(formatDate(d));
  };
  // 优先全词匹配
  for (const [key, weekday] of Object.entries(WEEKDAY_KEYWORDS)) {
    if (cleanTrimmed === key) return weekdaySchedule(weekday);
  }
  // 回退到子串匹配
  for (const [key, weekday] of Object.entries(WEEKDAY_KEYWORDS)) {
    if (cleanTrimmed.includes(key)) return weekdaySchedule(weekday);
  }

  // 202603061513 → 2026-03-06 15:13:00
  if (/^\d{12}$/.test(trimmed)) {
    const y = trimmed.slice(0, 4);
    const m = trimmed.slice(4, 6);
    const d = trimmed.slice(6, 8);
    const hh = trimmed.slice(8, 10);
    const mm = trimmed.slice(10, 12);
    return createSpecificDateTimeSchedule(`${y}-${m}-${d} ${hh}:${mm}:00`);
  }
  // 20260306 → 2026-03-06（无时间 = 全天，与快捷「Today/Tomorrow」一致）
  if (/^\d{8}$/.test(trimmed)) {
    return createSpecificDateSchedule(`${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`);
  }
  // 15:33 或 15:33:00 → 今天的时间
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const today = getCurrentDate();
    const parts = trimmed.split(':');
    const hh = parts[0].padStart(2, '0');
    const mm = parts[1];
    const ss = parts[2] || '00';
    return createSpecificDateTimeSchedule(`${today} ${hh}:${mm}:${ss}`);
  }

  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const dt = trimmed.split(':').length === 2 ? `${trimmed}:00` : trimmed;
    return createSpecificDateTimeSchedule(dt);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    // 纯日期无时间 = 全天（曾默认 10:00，当天 10 点后刚输完就显示 10:00 (expired)）
    return createSpecificDateSchedule(trimmed);
  }

  if (trimmed.includes('-') || trimmed.includes('到')) {
    const sep = trimmed.includes('-') ? '-' : '到';
    const parts = trimmed.split(sep).map((p) => p.trim());
    if (parts.length === 2) {
      const [start, end] = parts;
      const isDateTime = (s: string) =>
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s);
      if (isDateTime(start) && isDateTime(end)) {
        const pad = (s: string) =>
          s.includes(':') && s.split(':').length === 2 ? `${s}:00` : s;
        return createDateTimeRangeSchedule(pad(start), pad(end));
      }
      if (/^\d{2}:\d{2}:\d{2}$/.test(start) && /^\d{2}:\d{2}:\d{2}$/.test(end)) {
        return createTimeRangeSchedule(start, end);
      }
    }
  }

  // 各分支返回前统一应用 repeat：改造为在具体分支内处理
  return null;
}

/**
 * 解析日程字符串，支持尾随 repeat 关键词：
 * - "2026-05-08 daily" → 该日期 + 每天重复
 * - "daily"（单独）→ 今天 + 每天重复
 * - "weekly"/"monthly"/"yearly" 及中文 每天/每星期/每月/每年 同理
 */
export function parseScheduleFromString(timeStr: string): Schedule | null {
  const { body, repeat } = parseRepeatKeyword(timeStr);
  if (repeat && body === '') {
    return applyRepeat(createTodaySchedule(), repeat);
  }
  const base = parseScheduleBody(body);
  if (!base) return null;
  return repeat ? withRepeat(base, repeat) : base;
}

/** 重复规则是否在 cur 这天出现（base 为起始日；与日历展开同一判定） */
export function repeatMatches(cur: Date, base: Date, repeat: ScheduleRepeat): boolean {
  if (cur < base) return false; // 重复只从起始日往后展开
  switch (repeat) {
    case 'daily': return true;
    case 'weekly': return cur.getDay() === base.getDay();
    case 'monthly': return cur.getDate() === base.getDate();
    default: return cur.getMonth() === base.getMonth() && cur.getDate() === base.getDate();
  }
}

/** 重复日程在 today 当天或之后的下一次出现日期（YYYY-MM-DD）；起始日在今天及以后则就是起始日 */
export function nextOccurrence(dateStr: string, repeat: ScheduleRepeat, today: Date): string {
  const base = parseDate(dateStr);
  if (!base) return dateStr;
  const cur = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (cur <= base) return dateStr;
  for (let i = 0; i < 366 * 4; i++) {
    if (repeatMatches(cur, base, repeat)) return formatDate(cur);
    cur.setDate(cur.getDate() + 1);
  }
  return dateStr;
}

/** 日程的锚点日期（YYYY-MM-DD）：quick 的 date / time 与 range 的开始日；没有返回 null */
function anchorDate(s: Schedule): string | null {
  if (s.quickTime?.date) return s.quickTime.date;
  const raw = s.type === ScheduleType.RANGE ? s.rangeTime?.startDateTime : s.quickTime?.time;
  const m = raw?.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/** 把日程整体平移 days 天（时刻不变；range 的起止一起移） */
function shiftSchedule(s: Schedule, days: number): Schedule {
  const shift = (raw: string | undefined): string | undefined => {
    if (!raw) return raw;
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})(.*)$/);
    const d = m && parseDate(m[1]);
    if (!d) return raw;
    d.setDate(d.getDate() + days);
    return formatDate(d) + m![2];
  };
  return new Schedule(s.type, {
    quickTime: s.quickTime ? { date: shift(s.quickTime.date), time: shift(s.quickTime.time) } : undefined,
    weeklyTime: s.weeklyTime,
    rangeTime: s.rangeTime ? { startDateTime: shift(s.rangeTime.startDateTime)!, endDateTime: shift(s.rangeTime.endDateTime)! } : undefined,
    repeat: s.repeat,
  });
}

/**
 * 完成一次重复任务：返回排到「当前这次之后的下一次」的日程（任务保持未完成）。
 * 不是重复日程返回 null（照常标记完成）。旧存档的单日「every 周几」先转成具体日期 + weekly。
 */
export function advanceRepeat(schedule: Schedule | undefined, today: Date = new Date()): { schedule: Schedule; date: string } | null {
  if (!schedule) return null;
  let s = normalizeLegacyWeekly(schedule, today);
  if (s.type === ScheduleType.WEEKLY && s.weeklyTime?.recurring && s.weeklyTime.days?.length === 1 && !s.repeat) {
    s = withRepeat(s, 'weekly');
  }
  if (!s.repeat) return null;
  const base = anchorDate(s);
  const baseDate = base ? parseDate(base) : null;
  if (!base || !baseDate) return null;
  const current = parseDate(nextOccurrence(base, s.repeat, today))!;
  const cur = new Date(current.getFullYear(), current.getMonth(), current.getDate() + 1);
  for (let i = 0; i < 366 * 4; i++, cur.setDate(cur.getDate() + 1)) {
    if (repeatMatches(cur, baseDate, s.repeat)) {
      const days = Math.round((cur.getTime() - baseDate.getTime()) / 86_400_000);
      return { schedule: shiftSchedule(s, days), date: formatDate(cur) };
    }
  }
  return null;
}

export function isScheduleExpired(schedule: Schedule, now: Date = new Date()): boolean {
  // 重复日程永远有下一次，不算过期（曾让每天重复的任务第二天起一直挂着 (expired)）
  if (schedule.repeat) return false;

  switch (schedule.type) {
    case ScheduleType.QUICK: {
      const dateStr = schedule.quickTime?.date;
      if (dateStr) {
        const d = parseDate(dateStr);
        if (d) {
          d.setHours(23, 59, 59, 999);
          return now > d;
        }
      }
      return false;
    }
    case ScheduleType.TIME: {
      const timeStr = schedule.quickTime?.time;
      if (timeStr) {
        const d = parseDateTime(timeStr);
        if (d) return now > d;
      }
      return false;
    }
    case ScheduleType.RANGE: {
      const endStr = schedule.rangeTime?.endDateTime;
      if (endStr) {
        const d = parseDateTime(endStr);
        if (d) return now > d;
      }
      return false;
    }
    case ScheduleType.WEEKLY:
      // 周类型不判定过期（每周重复）
      return false;
    default:
      return false;
  }
}

/**
 * 将旧版 TaskSchedule 数据迁移为新的 Schedule 对象。
 * 旧版 type 值: none/today/tomorrow/specific_date/specific_datetime/
 *              weekday/time_range/datetime_range
 */
export function migrateSchedule(raw: any): Schedule | undefined {
  if (!raw || typeof raw !== 'object') return undefined;

  const oldType = raw.type;
  if (!oldType || oldType === 'none') return undefined;

  // 已经是新版格式直接构造返回
  if (['quick', 'time', 'weekly', 'range'].includes(oldType)) {
    // 必须带上 repeat：加载与撤销/重做都经过这里，漏掉会在重启或按 u 后静默抹掉所有重复设置
    return new Schedule(oldType as ScheduleType, {
      quickTime: raw.quickTime,
      weeklyTime: raw.weeklyTime,
      rangeTime: raw.rangeTime,
      repeat: raw.repeat,
    });
  }

  // 旧版格式逐一转换
  switch (oldType) {
    case 'today':
      return createTodaySchedule();
    case 'tomorrow':
      return createTomorrowSchedule();
    case 'specific_date':
      if (raw.specificDate) return createSpecificDateSchedule(raw.specificDate);
      return undefined;
    case 'specific_datetime':
      if (raw.specificDateTime)
        return createSpecificDateTimeSchedule(raw.specificDateTime);
      return undefined;
    case 'weekday':
      if (raw.weekday !== undefined)
        return createWeekdaySchedule(raw.weekday, raw.isRecurring);
      return undefined;
    case 'time_range':
      if (raw.startTime && raw.endTime)
        return createTimeRangeSchedule(raw.startTime, raw.endTime);
      return undefined;
    case 'datetime_range':
      if (raw.startDateTime && raw.endDateTime)
        return createDateTimeRangeSchedule(raw.startDateTime, raw.endDateTime);
      return undefined;
    default:
      logger.warn('schedule-helper', `Unknown old schedule type: ${oldType}`);
      return undefined;
  }
}

// ==================== 智能展示（相对今天文案 + 提醒状态） ====================

export type ScheduleStatus = 'today' | 'overdue' | 'upcoming' | 'normal';

export interface ScheduleDisplay {
  text: string;
  status: ScheduleStatus;
}

const DAY_MS = 86400000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function dayDiff(dateStr: string, today: Date): number | null {
  const d = parseDate(dateStr);
  if (!d) return null;
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((target.getTime() - today.getTime()) / DAY_MS);
}

/**
 * 智能展示文案 + 提醒状态：
 * - 今天 → "Today"（有时间只显示时间 "14:30"）
 * - 明天 → "Tomorrow"（+时间）
 * - 昨天 → "Yesterday"
 * - 未来 7 天内 → 周几 "Fri"（+时间）
 * - 其他 → 原日期
 * 状态：today=今天 / overdue=过期 / upcoming=未来7天内 / normal=其他
 */
export function getScheduleDisplay(
  rawSchedule: Schedule,
  now: Date = new Date()
): ScheduleDisplay {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const schedule = normalizeLegacyWeekly(rawSchedule, today);

  // 周类型：每周重复，保持原文案
  if (schedule.type === ScheduleType.WEEKLY) {
    return { text: schedule.getDisplayText(), status: 'normal' };
  }

  let dateStr: string | null = null;
  let timeStr: string | null = null;
  let fallback = '';

  const pickDateTime = (raw: string | undefined): void => {
    if (!raw) return;
    const d = parseDateTime(raw);
    if (d) {
      dateStr = formatDate(d);
      timeStr = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    } else {
      fallback = raw;
    }
  };

  if (schedule.type === ScheduleType.QUICK) {
    const qt = schedule.quickTime;
    if (qt?.date) {
      dateStr = qt.date;
    } else if (qt?.time) {
      pickDateTime(qt.time);
    }
  } else if (schedule.type === ScheduleType.TIME) {
    pickDateTime(schedule.quickTime?.time);
  } else if (schedule.type === ScheduleType.RANGE) {
    const st = schedule.rangeTime?.startDateTime;
    const et = schedule.rangeTime?.endDateTime;
    if (st) {
      const d = parseDateTime(st);
      if (d) {
        dateStr = formatDate(d);
        timeStr = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      }
    }
    if (et) {
      const ed = parseDateTime(et);
      if (ed && timeStr) {
        timeStr = `${timeStr}-${pad2(ed.getHours())}:${pad2(ed.getMinutes())}`;
      }
    }
  }

  if (!dateStr) return { text: fallback || schedule.getDisplayText(), status: 'normal' };
  // 重复日程：起始日已过则显示下一次出现（每天重复 → 每天都是 Today）
  if (schedule.repeat) dateStr = nextOccurrence(dateStr, schedule.repeat, today);

  const diff = dayDiff(dateStr, today);
  let status: ScheduleStatus = 'normal';
  if (diff !== null && diff < 0) status = 'overdue';
  else if (diff === 0) status = 'today';
  else if (diff !== null && diff > 0 && diff <= 7) status = 'upcoming';

  let text: string;
  if (diff === 0) {
    // 今天：有时间只显示时间；否则 Today
    text = timeStr || 'Today';
  } else if (diff === 1) {
    // 明天也显示具体日期（统一：日期提示用日期，不用文字）
    text = timeStr ? `${dateStr} ${timeStr}` : dateStr;
  } else if (diff === -1) {
    text = timeStr ? `Yesterday ${timeStr}` : 'Yesterday';
  } else if (diff !== null && diff > 1 && diff <= 7) {
    // 未来一周内：直接显示具体日期（周几太不明显）
    text = timeStr ? `${dateStr} ${timeStr}` : dateStr;
  } else {
    text = timeStr ? `${dateStr} ${timeStr}` : dateStr; // 更早的过期 / 远期：原始日期（有时刻带时刻）
  }
  return { text, status };
}
