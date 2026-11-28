/**
 * 配置模式键盘处理器
 * 根据 task.configState 分发按键
 *
 * 状态机（单一拥有者）：
 *   select 态（schedule-select / priority-select / tags-select）→ 由本处理器独占
 *   edit 态（schedule-edit / tags-edit）→ 由配置输入框独占（其 keydown 已 .stop 拦截 Enter/Escape 并转回同类型 select 态）
 *
 * 面板内键位（c = 配置导航前缀——单一命名空间，杜绝 cc 开/清歧义）：
 *   c 是导航前缀 —— cc 收起面板（与 normal 模式 cc 组成开关）、cs/cp/ct 直达 日程/优先级/标签、cd/cw/cm/cy 清除对应 repeat，600ms 超时或无匹配则取消
 *   e 是重复前缀 —— ed/ew/em/ey 设置每天/每周/每月/每年重复
 *   j/k/0/$ 进入 nav 态（焦点锁定当前任务，绝不切换任务）：j → 第一个候选项、k → 最后一个、
 *     0 → 第一个、$ → 最后一个；nav 内 j/k 逐项移动、0/$ 直达首/尾、Enter 选中高亮项（唯一生效路径）→ 退回 select；
 *     Esc 退出 nav 回 select（再 Esc 关面板）。不按 j/k 时保留原快捷流：1/2/3 直接选、Enter 打开输入（schedule/tags）
 *   tags-select 数字直达：1-9 跳转到第 N 个标签（nav 高亮，x 删除高亮标签、无高亮清空全部）；
 *     连按数字在 600ms 窗口内累加成多位序号（3→33），编号不存在则取消高亮（显示与操作一致）
 *   J/K 放行命令层切换 section（纵向列表用纵向键，H/L 在面板内消费无动作）；其余未知键一律消费，防止落到命令层触发 paste/delete/undo 等全局副作用
 */

import { Store } from '../state/store';
import { TaskPriority } from '../task';
import { parseScheduleFromString } from '../../utils/schedule-helper';
import type { ScheduleRepeat } from '../schedule';
import { t } from '../../i18n';

/** e/c 前缀的 repeat 键位：d/w/m/y → daily/weekly/monthly/yearly */
const REPEAT_MAP: Record<string, ScheduleRepeat> = {
  d: 'daily', w: 'weekly', m: 'monthly', y: 'yearly',
};

/** edit 态由配置输入框独占，ConfigKeyHandler 与命令层均不处理 */
export function isConfigEditState(cs: string | undefined): boolean {
  return cs === 'schedule-edit' || cs === 'tags-edit';
}

const JUMP_MAP: Record<string, string> = { s: 'schedule-select', p: 'priority-select', t: 'tags-select' };

export class ConfigKeyHandler {
  private cPending = false;
  private cTimeout: ReturnType<typeof setTimeout> | null = null;
  /** repeat 设置前缀（ed/ew/em/ey）：e 后跟 d/w/m/y */
  private ePending = false;
  private eTimeout: ReturnType<typeof setTimeout> | null = null;
  /** 数字直达缓冲：tags-select 内连按数字在 600ms 窗口累加成多位序号（如 3→33） */
  private numBuffer = '';
  private numTimeout: ReturnType<typeof setTimeout> | null = null;
  private numPendingAt = 0;

  handleKey(
    event: KeyboardEvent,
    key: string,
    taskDataManager: Store
  ): boolean {
    const state = taskDataManager.getTaskDataState();
    const task = state.tasks.find((t: any) => t.configState);
    if (!task) return false;

    const cs = task.configState;

    // edit 态由输入框独占，此处不拦截
    if (isConfigEditState(cs)) return false;

    // 数字直达缓冲：任何非数字键或离开 tags-select 都中断多位数字序列（33 不是两次 3）。
    // 必须先判定再重置：0 只有在多位序号窗口内才是数字（10、20），否则是「跳首项」
    const tagDigit = cs === 'tags-select' && this.isTagDigit(key);
    if (!tagDigit) this.resetNumBuffer();
    // tags-select 数字直达放在 nav 块之前：nav 态下窗口内的 0 是序号的一位，不是跳首项
    if (tagDigit) {
      event.preventDefault();
      this.pushTagDigit(key, taskDataManager, task);
      return true;
    }

    // nav 态（j/k/0/$ 进入，焦点锁定当前任务的配置项，绝不切换任务）：
    // j/k 逐项移动、0/$ 直达首/尾，Enter 选中高亮项（唯一生效路径），Esc 只退出 nav 回 select，
    // H/L 放行切 section，其余键取消 nav 后按正常流程继续
    if ((state as any).configNavIndex > 0) {
      if (key === 'j' || key === 'k') {
        event.preventDefault();
        this.moveNav(taskDataManager, task, cs, key === 'j' ? 1 : -1);
        return true;
      }
      if (key === '0' || key === '$') {
        event.preventDefault();
        this.jumpNav(taskDataManager, task, cs, key === '0' ? 'first' : 'last');
        return true;
      }
      if (key === 'Enter') {
        event.preventDefault();
        this.activateNav(taskDataManager, task, cs, (state as any).configNavIndex);
        return true;
      }
      if (key === 'Escape') {
        event.preventDefault();
        taskDataManager.setConfigNavIndex(0);
        return true;
      }
      if (key === 'J' || key === 'K') {
        taskDataManager.setConfigNavIndex(0);
        return false; // 放行命令层：J/K 切 section
      }
      taskDataManager.setConfigNavIndex(0); // 其余键取消 nav，继续正常流程
    }

    // c 前缀序列：cc 收起面板（开关）、cs/cp/ct 跳转、cd/cw/cm/cy 清除对应 repeat
    if (this.cPending) {
      this.cancelCPending();
      if (key === 'c') {
        // cc 与 normal 模式的 cc 组成对称开关：收起面板，绝不清除（清除走 x 键）
        event.preventDefault();
        taskDataManager.setConfigState(task.id, undefined);
        return true;
      }
      if (REPEAT_MAP[key]) {
        // 仅清除与当前 repeat 匹配的（cd 清 daily、cw 清 weekly…）
        event.preventDefault();
        const task = state.tasks.find((t: any) => t.configState);
        const cur = task?.schedule?.repeat;
        if (cur === REPEAT_MAP[key]) {
          taskDataManager.setScheduleRepeat(task.id, undefined);
        }
        return true;
      }
      if (JUMP_MAP[key]) {
        event.preventDefault();
        taskDataManager.setConfigState(task.id, JUMP_MAP[key]);
        return true;
      }
    }

    // e 前缀序列：ed/ew/em/ey 设置每天/每星期/每月/每年重复
    if (this.ePending) {
      this.cancelEPending();
      if (REPEAT_MAP[key]) {
        event.preventDefault();
        taskDataManager.setScheduleRepeat(task.id, REPEAT_MAP[key]);
        return true;
      }
    }

    switch (key) {
      case 'X':
        // X = 清空全部标签（显式大写，和单删分开：按错序号再按 x 绝不会演变成全清）
        event.preventDefault();
        if (cs === 'tags-select' && task.tags?.length) taskDataManager.updateTaskProperty(task.id, 'tags', []);
        return true;
      case 'x':
        // x = 清除当前配置项：tags 只删高亮的那个标签（没有高亮则提示、不动数据）；schedule/priority 直接清除
        event.preventDefault();
        {
          const nav = (state as any).configNavIndex;
          if (cs === 'tags-select' && nav > 0 && nav <= (task.tags?.length || 0)) {
            const tags = task.tags || [];
            taskDataManager.updateTaskProperty(task.id, 'tags', tags.filter((_: string, i: number) => i !== nav - 1));
          } else if (cs === 'tags-select') {
            if (task.tags?.length) taskDataManager.setFlashMessage(t('flash.tagPickFirst'));
          } else if (cs === 'schedule-select') {
            taskDataManager.updateTaskProperty(task.id, 'schedule', undefined);
          } else if (cs === 'priority-select') {
            taskDataManager.updateTaskProperty(task.id, 'priority', undefined);
          }
        }
        taskDataManager.setConfigNavIndex(0);
        return true;

      case 'c':
        event.preventDefault();
        this.cPending = true;
        this.cTimeout = setTimeout(() => {
          this.cPending = false;
          this.cTimeout = null;
        }, 600);
        return true;

      case 'e':
        event.preventDefault();
        this.ePending = true;
        this.eTimeout = setTimeout(() => {
          this.ePending = false;
          this.eTimeout = null;
        }, 600);
        return true;

      case '?':
        // 面板内按 ? 打开完整键位参考（nav 高亮清理，面板保持展开）
        event.preventDefault();
        taskDataManager.setConfigNavIndex(0);
        // help 按配置子态拆分：schedule / priority / tags 各自展示自己的键位
        taskDataManager.toggleHelp(
          cs === 'priority-select' ? 'config-priority'
          : cs === 'tags-select' || cs === 'tags-edit' ? 'config-tags'
          : 'config-schedule'
        );
        return true;

      case 'Escape':
        event.preventDefault();
        taskDataManager.setConfigState(task.id, undefined);
        return true;

      case 'Enter':
        if (cs === 'schedule-select') {
          event.preventDefault();
          taskDataManager.setConfigState(task.id, 'schedule-edit');
          return true;
        }
        if (cs === 'tags-select') {
          event.preventDefault();
          taskDataManager.setConfigState(task.id, 'tags-edit');
          return true;
        }
        return true; // priority 只有 select 态，Enter 无操作

      default:
        // J/K 放行命令层切换 section；j/k/0/$ 进入 nav 态（j/0 → 第一项、k/$ → 最后一项，Enter 才选中生效）；
        // 其余未知键一律消费，避免落到命令层产生全局副作用
        if (key === 'J' || key === 'K') return false;
        if (key === 'j') {
          event.preventDefault();
          this.jumpNav(taskDataManager, task, cs, 'first');
          return true;
        }
        if (key === 'k') {
          event.preventDefault();
          this.jumpNav(taskDataManager, task, cs, 'last');
          return true;
        }
        if (key === '0') {
          event.preventDefault();
          this.jumpNav(taskDataManager, task, cs, 'first');
          return true;
        }
        if (key === '$') {
          event.preventDefault();
          this.jumpNav(taskDataManager, task, cs, 'last');
          return true;
        }
        if (cs === 'schedule-select') this.handleSchedule(event, key, taskDataManager, task.id);
        else if (cs === 'priority-select') this.handlePriority(event, key, taskDataManager, task.id);
        // tags-select：无快捷选择，直接消费
        return true;
    }
  }

  private cancelEPending(): void {
    this.ePending = false;
    if (this.eTimeout) {
      clearTimeout(this.eTimeout);
      this.eTimeout = null;
    }
  }

  private cancelCPending(): void {
    this.cPending = false;
    if (this.cTimeout) {
      clearTimeout(this.cTimeout);
      this.cTimeout = null;
    }
  }

  /** 清空数字直达缓冲（超时/非数字键/离开 tags-select 时调用） */
  /** 是否 tags 序号的一位：1-9 总是；0 只在多位序号窗口内（10、20） */
  private isTagDigit(key: string): boolean {
    if (key >= '1' && key <= '9') return true;
    return key === '0' && this.numBuffer !== '' && Date.now() - this.numPendingAt <= 600;
  }

  /** 连按数字在 600ms 窗口内累加成多位序号（3→33、1→10）；编号存在则高亮该标签，不存在则取消高亮 */
  private pushTagDigit(key: string, tdm: Store, task: any): void {
    const now = Date.now();
    if (now - this.numPendingAt > 600) this.numBuffer = '';
    this.numBuffer += key;
    this.numPendingAt = now;
    if (this.numTimeout) clearTimeout(this.numTimeout);
    this.numTimeout = setTimeout(() => this.resetNumBuffer(), 600);
    const n = parseInt(this.numBuffer, 10);
    tdm.setConfigNavIndex(n >= 1 && n <= (task.tags?.length || 0) ? n : 0);
  }

  private resetNumBuffer(): void {
    this.numBuffer = '';
    this.numPendingAt = 0;
    if (this.numTimeout) {
      clearTimeout(this.numTimeout);
      this.numTimeout = null;
    }
  }

  private handleSchedule(e: KeyboardEvent, key: string, tdm: Store, taskId: number): void {
    const map: Record<string, string> = { '1': 'today', '2': 'tomorrow', '3': 'next_week' };
    if (map[key]) {
      e.preventDefault();
      const s = parseScheduleFromString(map[key]);
      if (s) tdm.updateTaskProperty(taskId, 'schedule', s);
      tdm.setConfigState(taskId, 'schedule-select'); // 选后留在 schedule-select
    }
  }

  private handlePriority(e: KeyboardEvent, key: string, tdm: Store, taskId: number): void {
    const map: Record<string, TaskPriority> = { '1': TaskPriority.HIGH, '2': TaskPriority.MEDIUM, '3': TaskPriority.LOW };
    if (map[key]) {
      e.preventDefault();
      tdm.updateTaskProperty(taskId, 'priority', map[key]);
      tdm.setConfigState(taskId, 'priority-select'); // 选后留在 priority-select（CLAUDE.md 状态机：不改配置类型）
    }
  }

  /** schedule-select 的 nav 选项（固定排序：时间序 + 自定义；清除走 x 键，不作为导航项） */
  static readonly SCHEDULE_OPTIONS = ['today', 'tomorrow', 'next_week', 'custom'] as const;
  /** priority-select 的 nav 选项（固定排序：优先级降序；清除走 x 键） */
  static readonly PRIORITY_OPTIONS = ['high', 'medium', 'low'] as const;

  /** nav 选项总数（tags = 标签数 + add + clear） */
  private navTotal(task: any, cs: string): number {
    return configNavTotal(task, cs);
  }

  /** j/0 → 第一项、k/$ → 最后一项（固定起点，与当前值无关）；nav 内 0/$ 直达首/尾 */
  private jumpNav(tdm: Store, task: any, cs: string, where: 'first' | 'last'): void {
    const total = this.navTotal(task, cs);
    tdm.setConfigNavIndex(where === 'first' ? 1 : total);
  }

  /** nav 态内 j/k 移动高亮（循环） */
  private moveNav(tdm: Store, task: any, cs: string, dir: 1 | -1): void {
    const total = this.navTotal(task, cs);
    const cur = (tdm.getTaskDataState() as any).configNavIndex || 1;
    tdm.setConfigNavIndex(((cur - 1 + dir) % total + total) % total + 1);
  }

  /** Enter 选中 nav 高亮项（唯一生效路径），随后退出 nav 回 select 态 */
  private activateNav(tdm: Store, task: any, cs: string, index: number): void {
    if (cs === 'schedule-select') {
      const opt = ConfigKeyHandler.SCHEDULE_OPTIONS[index - 1];
      if (opt === 'custom') tdm.setConfigState(task.id, 'schedule-edit');
      else {
        const s = parseScheduleFromString(opt);
        if (s) tdm.updateTaskProperty(task.id, 'schedule', s);
      }
    } else if (cs === 'priority-select') {
      const opt = ConfigKeyHandler.PRIORITY_OPTIONS[index - 1];
      const map: Record<string, TaskPriority> = { high: TaskPriority.HIGH, medium: TaskPriority.MEDIUM, low: TaskPriority.LOW };
      if (map[opt]) tdm.updateTaskProperty(task.id, 'priority', map[opt]);
    } else if (cs === 'tags-select') {
      const tags = task.tags || [];
      if (index > tags.length) {
        // 高亮在 Add：Enter 打开标签输入（与默认 Enter 一致）
        tdm.setConfigState(task.id, 'tags-edit');
      }
      // 高亮在某个标签上：Enter 无操作（删除统一走 x，避免误删）
    }
    tdm.setConfigNavIndex(0);
  }
}

/** 配置面板 nav 候选数：j/k 循环与状态栏 [n/total] 共用这一处（曾各写一份，状态栏分母多算 1） */
export function configNavTotal(task: { tags?: string[] } | null | undefined, cs: string | undefined): number {
  if (cs === 'tags-select') return (task?.tags?.length || 0) + 1; // 各标签 + Add
  if (cs === 'schedule-select') return ConfigKeyHandler.SCHEDULE_OPTIONS.length;
  if (cs === 'priority-select') return ConfigKeyHandler.PRIORITY_OPTIONS.length;
  return 0;
}
