import { describe, it, expect } from 'vitest';
import {
  parseScheduleFromString,
  isScheduleExpired,
  migrateSchedule,
  createTodaySchedule,
  createTomorrowSchedule,
  createSpecificDateSchedule,
  createSpecificDateTimeSchedule,
  createWeekdaySchedule,
  getScheduleDisplay,
  nextOccurrence,
  advanceRepeat,
} from '../schedule-helper';
import { Schedule, ScheduleType, Weekday } from '../../domain/schedule';

describe('parseScheduleFromString', () => {
  it('parses "今天" as today', () => {
    const s = parseScheduleFromString('今天');
    expect(s).not.toBeNull();
    expect(s!.type).toBe(ScheduleType.QUICK);
    expect(s!.quickTime?.date).toBeTruthy();
  });

  it('parses "today" as today', () => {
    const s = parseScheduleFromString('today');
    expect(s!.type).toBe(ScheduleType.QUICK);
  });

  it('parses "明天" as tomorrow', () => {
    const s = parseScheduleFromString('明天');
    expect(s!.type).toBe(ScheduleType.QUICK);
    expect(s!.quickTime?.date).toBeTruthy();
  });

  it('parses "tomorrow" as tomorrow', () => {
    const s = parseScheduleFromString('tomorrow');
    expect(s!.type).toBe(ScheduleType.QUICK);
  });

  it('单独的周几（周一 / mon）= 即将到来的那一天的具体日期（今天正是则今天），会进日历、会过期', () => {
    for (const word of ['周一', 'mon', 'monday']) {
      const s = parseScheduleFromString(word)!;
      expect(s.type, word).toBe(ScheduleType.QUICK);
      const d = new Date(s.quickTime!.date + 'T00:00:00');
      expect(d.getDay(), word).toBe(Weekday.MONDAY);
      const diffDays = Math.round((d.getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
      expect(diffDays >= 0 && diffDays < 7, word).toBe(true);
    }
  });

  it('every 周几 / 每周几 = 从即将到来的那天起每周重复（具体日期 + weekly，完成后能滚到下一次）', () => {
    for (const word of ['每周一', 'every monday', 'every mon']) {
      const s = parseScheduleFromString(word)!;
      expect(s.type, word).toBe(ScheduleType.QUICK);
      expect(s.repeat, word).toBe('weekly');
      expect(new Date(s.quickTime!.date + 'T00:00:00').getDay(), word).toBe(Weekday.MONDAY);
    }
  });

  it('纯日期 "2026-05-15" = 全天（不捏造 10:00，否则当天 10 点后刚输完就显示过期）', () => {
    const s = parseScheduleFromString('2026-05-15');
    expect(s!.type).toBe(ScheduleType.QUICK);
    expect(s!.quickTime?.date).toBe('2026-05-15');
  });

  it(':help / Tab 补全里的写法都能解析：next week、every day/week/month/year', () => {
    expect(parseScheduleFromString('next week')).not.toBeNull();
    for (const [word, repeat] of [['every day', 'daily'], ['every week', 'weekly'], ['every month', 'monthly'], ['every year', 'yearly']]) {
      expect(parseScheduleFromString(word)?.repeat, word).toBe(repeat);
      expect(parseScheduleFromString(`2026-05-15 ${word}`)?.repeat, word).toBe(repeat);
    }
  });

  it('parses compact datetime "202603061513" → YYYY-MM-DD HH:MM:SS', () => {
    const s = parseScheduleFromString('202603061513');
    expect(s!.type).toBe(ScheduleType.TIME);
    expect(s!.quickTime?.time).toBe('2026-03-06 15:13:00');
  });

  it('parses compact date "20260306" → 全天 2026-03-06', () => {
    const s = parseScheduleFromString('20260306');
    expect(s!.type).toBe(ScheduleType.QUICK);
    expect(s!.quickTime?.date).toBe('2026-03-06');
  });

  it('parses time-only "15:33" as today at that time', () => {
    const s = parseScheduleFromString('15:33');
    expect(s!.type).toBe(ScheduleType.TIME);
    expect(s!.quickTime?.time).toMatch(/^\d{4}-\d{2}-\d{2} 15:33:00$/);
  });

  it('parses time-only "9:05" with leading hour', () => {
    const s = parseScheduleFromString('9:05');
    expect(s!.type).toBe(ScheduleType.TIME);
    expect(s!.quickTime?.time).toMatch(/^\d{4}-\d{2}-\d{2} 09:05:00$/);
  });

  it('parses datetime string', () => {
    const s = parseScheduleFromString('2026-05-15 14:30:00');
    expect(s!.type).toBe(ScheduleType.TIME);
    expect(s!.quickTime?.time).toBe('2026-05-15 14:30:00');
  });

  it('returns null for unknown input', () => {
    expect(parseScheduleFromString('xyz')).toBeNull();
    expect(parseScheduleFromString('')).toBeNull();
  });
});

describe('isScheduleExpired', () => {
  it('returns false for QUICK schedule with future date', () => {
    const s = createSpecificDateSchedule('2099-12-31');
    expect(isScheduleExpired(s)).toBe(false);
  });

  it('returns true for QUICK schedule with past date', () => {
    const s = createSpecificDateSchedule('2020-01-01');
    expect(isScheduleExpired(s)).toBe(true);
  });

  it('returns false for WEEKLY schedule (never expires)', () => {
    const s = createWeekdaySchedule(Weekday.MONDAY);
    expect(isScheduleExpired(s)).toBe(false);
  });

  it('returns true for expired TIME schedule', () => {
    const s = new Schedule(ScheduleType.TIME, {
      quickTime: { time: '2020-01-01 00:00:00' },
    });
    expect(isScheduleExpired(s)).toBe(true);
  });
});

describe('migrateSchedule', () => {
  it('新版格式往返不丢任何字段（含 repeat）——Schedule 新增字段时这里会失败，提醒同步 migrateSchedule', () => {
    // 回归：曾漏传 repeat，重启加载或撤销后所有重复设置被静默抹掉
    const full = new Schedule(ScheduleType.QUICK, {
      quickTime: { date: '2026-11-28', time: '2026-11-28 09:00:00' },
      weeklyTime: { days: [1], recurring: true },
      rangeTime: { startDateTime: '2026-11-28 09:00:00', endDateTime: '2026-11-28 10:00:00' },
      repeat: 'daily' as any,
    });
    const keys = Object.keys(full).filter((k) => (full as any)[k] !== undefined);
    const migrated = migrateSchedule(JSON.parse(JSON.stringify(full)))!;
    for (const k of keys) expect((migrated as any)[k], k).toEqual((full as any)[k]);
  });

  it('returns undefined for null/undefined', () => {
    expect(migrateSchedule(null)).toBeUndefined();
    expect(migrateSchedule(undefined)).toBeUndefined();
  });

  it('returns undefined for type "none"', () => {
    expect(migrateSchedule({ type: 'none' })).toBeUndefined();
  });

  it('migrates old "today" to QUICK', () => {
    const s = migrateSchedule({ type: 'today' });
    expect(s).toBeInstanceOf(Schedule);
    expect(s!.type).toBe(ScheduleType.QUICK);
  });

  it('migrates old "specific_date" to QUICK', () => {
    const s = migrateSchedule({ type: 'specific_date', specificDate: '2025-05-08' });
    expect(s!.type).toBe(ScheduleType.QUICK);
    expect(s!.quickTime?.date).toBe('2025-05-08');
  });

  it('migrates old "weekday" preserving isRecurring', () => {
    const s = migrateSchedule({ type: 'weekday', weekday: 1, isRecurring: true });
    expect(s!.type).toBe(ScheduleType.WEEKLY);
    expect(s!.weeklyTime?.days).toEqual([Weekday.MONDAY]);
    expect(s!.weeklyTime?.recurring).toBe(true);
  });

  it('migrates old "datetime_range" to RANGE', () => {
    const s = migrateSchedule({
      type: 'datetime_range',
      startDateTime: '2025-05-08 09:00:00',
      endDateTime: '2025-05-09 18:00:00',
    });
    expect(s!.type).toBe(ScheduleType.RANGE);
    expect(s!.rangeTime?.startDateTime).toBe('2025-05-08 09:00:00');
    expect(s!.rangeTime?.endDateTime).toBe('2025-05-09 18:00:00');
  });

  it('passes through new format data', () => {
    const s = migrateSchedule({
      type: 'weekly',
      weeklyTime: { days: [1, 3, 5], recurring: true },
    });
    expect(s).toBeInstanceOf(Schedule);
    expect(s!.type).toBe(ScheduleType.WEEKLY);
    expect(s!.weeklyTime?.days).toEqual([1, 3, 5]);
    expect(s!.weeklyTime?.recurring).toBe(true);
  });
});

describe('factory functions', () => {
  it('createTodaySchedule returns QUICK with today date', () => {
    const s = createTodaySchedule();
    expect(s.type).toBe(ScheduleType.QUICK);
    expect(s.quickTime?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('createTomorrowSchedule returns QUICK with future date', () => {
    const s = createTomorrowSchedule();
    expect(s.type).toBe(ScheduleType.QUICK);
    expect(s.quickTime?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('createWeekdaySchedule preserves recurring flag', () => {
    const s = createWeekdaySchedule(Weekday.FRIDAY, true);
    expect(s.type).toBe(ScheduleType.WEEKLY);
    expect(s.weeklyTime?.recurring).toBe(true);
  });
});

describe('getScheduleDisplay — 智能展示文案 + 提醒状态', () => {
  const NOW = new Date(2026, 4, 8, 12, 0, 0); // 2026-05-08 周五
  const date = (d: string) => createSpecificDateSchedule(d);
  const dt = (s: string) => createSpecificDateTimeSchedule(s);

  it('今天：显示 Today，状态 today', () => {
    const r = getScheduleDisplay(date('2026-05-08'), NOW);
    expect(r.text).toBe('Today');
    expect(r.status).toBe('today');
  });

  it('今天的时间：只显示时间不显示日期', () => {
    const r = getScheduleDisplay(dt('2026-05-08 14:30:00'), NOW);
    expect(r.text).toBe('14:30');
    expect(r.status).toBe('today');
  });

  it('明天：显示具体日期（+时间）', () => {
    expect(getScheduleDisplay(date('2026-05-09'), NOW).text).toBe('2026-05-09');
    expect(getScheduleDisplay(dt('2026-05-09 09:00:00'), NOW).text).toBe('2026-05-09 09:00');
  });

  it('昨天：Yesterday（有时刻带时刻）', () => {
    const r = getScheduleDisplay(date('2026-05-07'), NOW);
    expect(r.text).toBe('Yesterday');
    expect(r.status).toBe('overdue');
    expect(getScheduleDisplay(dt('2026-05-07 09:00:00'), NOW).text).toBe('Yesterday 09:00');
  });

  it('过期：状态 overdue；有时刻的过期日程保留时刻（不只剩日期）', () => {
    const r = getScheduleDisplay(date('2026-05-01'), NOW);
    expect(r.status).toBe('overdue');
    expect(getScheduleDisplay(dt('2026-05-01 09:00:00'), NOW).text).toBe('2026-05-01 09:00');
  });

  it('未来 7 天内：显示具体日期（+时间），状态 upcoming', () => {
    const r = getScheduleDisplay(date('2026-05-10'), NOW); // 周日
    expect(r.text).toBe('2026-05-10');
    expect(r.status).toBe('upcoming');
    const rt = getScheduleDisplay(dt('2026-05-10 08:30:00'), NOW);
    expect(rt.text).toBe('2026-05-10 08:30');
  });

  it('远期：原始日期，状态 normal', () => {
    const r = getScheduleDisplay(date('2026-12-01'), NOW);
    expect(r.text).toBe('2026-12-01');
    expect(r.status).toBe('normal');
  });

  it('每周重复：保持原文案，状态 normal', () => {
    const r = getScheduleDisplay(createWeekdaySchedule(Weekday.MONDAY, true), NOW);
    expect(r.status).toBe('normal');
    expect(r.text.length).toBeGreaterThan(0);
  });

  it('时间范围：显示起止时间', () => {
    const r = getScheduleDisplay(createSpecificDateTimeSchedule('2026-05-08 10:00:00'), NOW);
    void r;
    const range = new Schedule(ScheduleType.RANGE, {
      rangeTime: { startDateTime: '2026-05-08 10:00:00', endDateTime: '2026-05-08 12:00:00' },
    });
    const rr = getScheduleDisplay(range, NOW);
    expect(rr.text).toBe('10:00-12:00');
    expect(rr.status).toBe('today');
  });
});

describe('parseScheduleFromString — repeat 关键词', () => {
  it('尾随 daily：日期 + 每天重复', () => {
    const s = parseScheduleFromString('2026-05-08 daily')!;
    expect(s.repeat).toBe('daily');
    expect(s.getShortText()).toContain('2026-05-08');
  });

  it('单独 daily：今天 + 每天重复', () => {
    const s = parseScheduleFromString('daily')!;
    expect(s.repeat).toBe('daily');
  });

  it('weekly / monthly / yearly', () => {
    expect(parseScheduleFromString('2026-05-08 weekly')!.repeat).toBe('weekly');
    expect(parseScheduleFromString('2026-05-08 monthly')!.repeat).toBe('monthly');
    expect(parseScheduleFromString('2026-05-08 yearly')!.repeat).toBe('yearly');
  });

  it('中文关键词：每天/每星期/每月/每年', () => {
    expect(parseScheduleFromString('每天')!.repeat).toBe('daily');
    expect(parseScheduleFromString('每星期')!.repeat).toBe('weekly');
  });

  it('无 repeat 关键词：repeat 为空', () => {
    expect(parseScheduleFromString('2026-05-08')!.repeat).toBeUndefined();
  });
});

describe('重复日程：显示下一次出现，不挂过期', () => {
  const NOW = new Date(2026, 10, 28, 15, 0); // 2026-11-28 周六 15:00
  const withRepeat = (date: string, repeat: any) => new Schedule(ScheduleType.QUICK, { quickTime: { date }, repeat });

  it('上周开始的每天重复：今天显示 Today、状态 today、不算过期', () => {
    const s = withRepeat('2026-11-20', 'daily');
    expect(getScheduleDisplay(s, NOW)).toEqual({ text: 'Today', status: 'today' });
    expect(isScheduleExpired(s, NOW)).toBe(false);
  });

  it('每周重复：滚到下一个同星期（起始 11-23 周一 → 11-30）', () => {
    expect(nextOccurrence('2026-11-23', 'weekly', NOW)).toBe('2026-11-30');
    expect(getScheduleDisplay(withRepeat('2026-11-23', 'weekly'), NOW).status).toBe('upcoming');
  });

  it('起始日在未来：就是起始日', () => {
    expect(nextOccurrence('2026-12-05', 'daily', NOW)).toBe('2026-12-05');
  });
});

describe('advanceRepeat — 完成一次重复任务排到下一次', () => {
  const NOW = new Date(2026, 10, 28, 15, 0); // 2026-11-28 周六
  const q = (date: string, repeat: any) => new Schedule(ScheduleType.QUICK, { quickTime: { date }, repeat });

  it('每天：今天这次完成 → 明天', () => {
    expect(advanceRepeat(q('2026-11-20', 'daily'), NOW)?.date).toBe('2026-11-29');
  });

  it('每周：当前这次（11-30）之后的下一次 → 12-07；带时刻的保留时刻', () => {
    expect(advanceRepeat(q('2026-11-23', 'weekly'), NOW)?.date).toBe('2026-12-07');
    const timed = new Schedule(ScheduleType.TIME, { quickTime: { time: '2026-11-28 09:30:00' }, repeat: 'daily' });
    expect(advanceRepeat(timed, NOW)?.schedule.quickTime?.time).toBe('2026-11-29 09:30:00');
  });

  it('每月 31 号：当前这次是 12-31（11 月没有 31 号被跳过），完成后排到 1-31', () => {
    expect(nextOccurrence('2026-10-31', 'monthly', NOW)).toBe('2026-12-31');
    expect(advanceRepeat(q('2026-10-31', 'monthly'), NOW)?.date).toBe('2027-01-31');
  });

  it('旧存档的 every 周一（weekly 类型）也能滚动；不是重复日程返回 null', () => {
    const legacy = new Schedule(ScheduleType.WEEKLY, { weeklyTime: { days: [1], recurring: true } });
    expect(advanceRepeat(legacy, NOW)?.date).toBe('2026-12-07');
    expect(advanceRepeat(q('2026-11-28', undefined), NOW)).toBeNull();
    expect(advanceRepeat(undefined, NOW)).toBeNull();
  });
});
