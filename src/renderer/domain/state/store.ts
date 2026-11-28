/**
 * 全局应用状态 Store
 * 组合 TaskListManager + 编辑器模式 + UI 状态
 */

import type { CopyKind } from '../operations/task-crud';
import { reactive } from 'vue';
import { TaskListManager } from '../manager/task-list-manager';
import { TaskList, taskMatchesSearch, visibleUnderSearch } from '../entities/task-list';
import { Task, TaskState } from '../task';
import { EditorMode } from '../editor';
import { StateMachine, deriveTaskState } from '../state-machine';
import { logger } from '../../utils/logger';
import { migrateSchedule, withRepeat, advanceRepeat } from '../../utils/schedule-helper';
import { Schedule, ScheduleRepeat, ScheduleType } from '../schedule';
import { getCurrentDate, formatDate, parseDate } from '../../utils/date-formatter';
import { collectTasksInRange, calendarGridCells } from '../../utils/calendar';
import { writeSystemClipboard } from '../../utils/clipboard';
import { t } from '../../i18n';
import type { ContentCommand } from '../keyboard/content-command';
import {
  clampPosition, positionToOffset, offsetToPosition, nextGraphemeOffset,
  previousGraphemeOffset, resolveMotion, resolveOperatorRange, resolveVisualRange,
  deleteRange, replaceRange, applySimpleEdit,
  type Position, type ContentMotion, type ContentSelection,
} from '../operations/content-buffer';

export interface AppState {
  editorMode: EditorMode;
  contentCommand: string;
  contentComposing: boolean;
  taskState: number;
  selectedTaskId?: number;
  cursorPosition?: { line: number; column: number };
  lastlineContent: string;
  lastlineVisible: boolean;
  isHelpVisible: boolean;
  /** help 面板范围：normal=主线 / all=全部 / config-{schedule,priority,tags}=配置子态 / content=内容编辑 / calendar=日历 / command=命令 */
  helpScope: 'normal' | 'all' | 'config-schedule' | 'config-priority' | 'config-tags' | 'content' | 'calendar' | 'command';
  flashMessage: string | null;
  /** 未保存变更（状态行 [+] 指示器，vim 语义） */
  dirty: boolean;
  /** 配置面板 nav 态选项序号（1 基；0 = 未进入 nav）：j/k/数字 高亮导航、Enter 选中高亮项 */
  configNavIndex: number;
  /** v/V/Ctrl+V 可视模式：active + kind（char 字符 / line 行 / block 块）+ 锚点（进入模式时的光标）；
   *  选区 = 锚点 ↔ 当前光标（按 kind 语义），由纯操作推导 */
  visual: {
    active: boolean;
    kind: 'char' | 'line' | 'block';
    anchorLine: number;
    anchorCol: number;
  };
  /** 日期视图（g c 进入）：visible + 粒度（day/week/month）+ 锚点日期 + 网格日焦点（selectedDate）与选中任务；
   *  dayDetail：网格内 Enter 打开的当日详情子视图（Esc 返回网格） */
  calendarView: {
    visible: boolean;
    granularity: 'day' | 'week' | 'month';
    anchor: string;
    selectedDate?: string;
    selectedTaskId?: number;
    dayDetail: boolean;
  };
}

export class Store {
  manager: TaskListManager = new TaskListManager();
  state: AppState;
  private sm = new StateMachine();
  private _onChange: (() => void) | null = null;
  /** taskId/session 用于把一次文本编辑会话内的连续输入合并为一条撤销记录（vim 语义：一次插入 = 一次 u） */
  private history: { before: Task[]; after: Task[]; taskId?: number; session: number }[] = [];
  private historyIndex = -1;
  private editSessionId = 0;
  private contentChange: {
    before: Task[]; taskId: number; command?: ContentCommand;
    insertionBase?: string; insertionOffset?: number;
  } | null = null;
  private lastContentChange: { command: ContentCommand; inserted?: string } | null = null;
  private contentPreferredColumn: number | undefined;
  private contentPreferredTask: number | undefined;
  private contentRevision = 0;
  /** 命令/搜索历史（含 : 或 / 前缀，vim 语义：成功执行的才入栈），供 lastline ↑/↓ 浏览 */
  private lastlineHistory: string[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** o/O 新建、标题仍为空的任务 id：退出标题编辑时若仍为空则撤回这次新建 */
  private pendingNewTaskId: number | null = null;
  /** 进入标题编辑时的原标题：给已有任务改名后按 Esc 用来还原 */
  private titleEditOrigin: { id: number; title: string } | null = null;
  /** 草稿/改名开始前的历史检查点：取消时整体还原（任务列表 + 历史栈 + 位置），重做分支原样保留 */
  private editCheckpoint: { items: Task[]; history: Store['history']; historyIndex: number } | null = null;

  private takeEditCheckpoint(): void {
    this.editCheckpoint = { items: this.snap(), history: this.history.slice(), historyIndex: this.historyIndex };
  }

  /** 回到检查点：本次草稿/改名产生的数据与撤销记录全部消失，之前能 Ctrl-R 的仍能 Ctrl-R */
  private rollbackToEditCheckpoint(): boolean {
    const cp = this.editCheckpoint;
    this.editCheckpoint = null;
    if (!cp) return false;
    this.history = cp.history;
    this.historyIndex = cp.historyIndex;
    this.restore(cp.items);
    this.changed();
    this.scheduleSave();
    return true;
  }
  private flashTimer: ReturnType<typeof setTimeout> | null = null;

  afterChange(cb: () => void): void { this._onChange = cb; }
  private changed(): void { this._onChange?.(); }

  /** 防抖自动保存：数据变更后 800ms 写盘，连续操作合并为一次保存 */
  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.manager.save()
        .then(() => {
          this.state.dirty = false;
          this.changed();
        })
        .catch((e) => {
          logger.error('Store', 'auto save failed', { error: e });
          this.setFlashMessage(t('flash.saveFailed'));
        });
    }, 800);
  }

  // ======== 撤销 / 重做 ========

  private snap(): Task[] {
    return structuredClone(this.manager.list.items);
  }

  private record(before: Task[]): boolean {
    const after = this.snap();
    if (this.contentChange) return before.find(t => t.id === this.contentChange!.taskId)?.content !== after.find(t => t.id === this.contentChange!.taskId)?.content;
    if (JSON.stringify(before) === JSON.stringify(after)) return false;

    const selected = this.manager.list.selected;
    const inTextEdit =
      selected !== null &&
      (selected.status === TaskState.CONTENT_EDITING || selected.status === TaskState.TITLE_EDITING);
    const last = this.history[this.historyIndex];

    // vim 语义：一次编辑会话内的连续输入合并为一条撤销记录（一次插入 = 一次 u）
    if (inTextEdit && this.historyIndex === this.history.length - 1 && last && last.taskId === selected.id && last.session === this.editSessionId) {
      last.after = after;
      return true;
    }

    this.history.splice(this.historyIndex + 1);
    this.history.push({ before, after, taskId: selected?.id, session: this.editSessionId });
    if (this.history.length > 100) this.history.shift();
    this.historyIndex = this.history.length - 1;
    return true;
  }

  private restore(items: Task[]): void {
    // 撤销/重做只还原数据；status 是瞬态编辑态，统一归位，防止 undo 后任务卡在编辑框
    // 例外：撤销前处于 content-nav 导航态（vim normal 编辑操作 x/dd/dw…）时保持导航，
    // 否则块光标（caret-mirror）因 status 归位为 SELECTED 而消失
    const current = this.manager.list.selected;
    const keepNav = current?.status === TaskState.CONTENT_NAVIGATION;
    const normalized = items.map((t) => {
      const status = t.selected
        ? keepNav ? TaskState.CONTENT_NAVIGATION : TaskState.SELECTED
        : TaskState.VIEWING;
      const task = { ...t, status } as Task;
      // structuredClone 丢失 Schedule 原型，须重建，否则渲染时 getDisplayText 崩溃
      if (task.schedule && typeof (task.schedule as any).getDisplayText !== 'function') {
        task.schedule = migrateSchedule(task.schedule as any) || undefined;
      }
      return task;
    });
    this.manager.list = new TaskList(normalized);
    this.syncSelection();
    this.syncCursor();
    this.contentPreferredColumn = undefined;
    this.contentRevision++;
    // 撤销/重做可能把选中还原到被搜索隐藏的任务上：落回可见集（屏幕上没有的任务不能被 dd/Space 作用到）
    this.keepSelectionVisible();
  }

  /** 更新选中任务 status；进入文本编辑态时开新撤销会话，保证各次编辑独立成历史 */
  private setTaskStatus(status: TaskState): void {
    const prev = this.manager.list.selected?.status;
    this.manager.updateSelectedTaskStatus(status);
    if (status !== prev && (status === TaskState.CONTENT_EDITING || status === TaskState.TITLE_EDITING)) {
      this.editSessionId++;
    }
  }

  /** 包装结构写操作：操作前快照，操作后入历史栈，并防抖自动保存 */
  private mutate(fn: () => void): void {
    const before = this.snap();
    fn();
    if (this.record(before)) this.state.dirty = true;
    this.changed();
    this.scheduleSave();
  }

  undo(): void {
    this.finishContentChange();
    if (this.historyIndex < 0) return;
    const entry = this.history[this.historyIndex];
    this.historyIndex--;
    this.restore(entry.before);
    this.state.dirty = true;
    this.changed();
    this.scheduleSave();
    logger.info('Store', 'undo', { step: this.historyIndex, total: this.history.length, tasks: this.manager.list.items });
  }

  redo(): void {
    this.finishContentChange();
    if (this.historyIndex >= this.history.length - 1) return;
    const entry = this.history[this.historyIndex + 1];
    this.historyIndex++;
    this.restore(entry.after);
    this.state.dirty = true;
    this.changed();
    this.scheduleSave();
    logger.info('Store', 'redo', { step: this.historyIndex, total: this.history.length, tasks: this.manager.list.items });
  }

  constructor() {
    this.state = reactive({
      editorMode: EditorMode.COMMAND,
      contentCommand: '',
      contentComposing: false,
      taskState: 0,
      selectedTaskId: undefined,
      cursorPosition: undefined,
      lastlineContent: '',
      lastlineVisible: false,
      isHelpVisible: false,
      helpScope: 'normal',
      flashMessage: null,
      dirty: false,
      configNavIndex: 0,
      visual: { active: false, kind: 'block', anchorLine: 0, anchorCol: 0 },
      calendarView: { visible: false, granularity: 'week', anchor: '', selectedDate: undefined, selectedTaskId: undefined, dayDetail: false },
    });
  }

  // ======== 初始化 ========

  async init(): Promise<void> {
    const saved = await TaskListManager.load();
    if (saved) {
      this.manager = saved;
      // selected 不持久化：加载后若无选中任务，默认选中第一个（vim 打开文件光标在顶部）
      if (this.manager.list.items.length > 0 && !this.manager.list.selected) {
        this.manager.goToFirst();
      }
      this.syncSelection();
      logger.info('Store', `Loaded ${this.manager.list.items.length} tasks`);
    }
    this.changed();
  }

  // ======== 状态转换 ========

  // ======== 任务选择同步 ========

  syncSelection(): void {
    this.state.selectedTaskId = this.manager.list.selected?.id;
  }

  syncCursor(): void {
    const task = this.manager.list.selected;
    if (task) {
      this.state.cursorPosition = { line: task.cursorLine ?? 0, column: task.cursorColumn ?? 0 };
    }
  }

  // ======== 搜索 ========

  private getSearchTerm(): string {
    const f = this.state.lastlineContent;
    return f && f.startsWith('/') && f.length > 1 ? f.slice(1) : '';
  }

  /** 屏幕上可见的任务：搜索激活时为匹配集，否则全部。所有「按位置」的导航/删除落点都以它为准，
   *  保证选中项永远是看得见的那一个（搜索态 dd 曾删掉屏幕外的隐藏任务）。 */
  visibleTasks(): Task[] {
    const items = this.manager.list.items;
    if (!this.isSearchActive()) return items;
    const term = this.getSearchTerm();
    return items.filter((t) => visibleUnderSearch(t, term));
  }

  /** 有选中项且它在屏幕上看得见（搜索过滤下才可能看不见） */
  private isSelectionVisible(): boolean {
    return this.visibleTasks().some((t) => t.selected);
  }

  /** 选中项必须在可见集内：不在则落到可见集第 fallbackIdx 个（越界取末项）；可见集为空则取消选中 */
  private keepSelectionVisible(fallbackIdx = 0): void {
    const visible = this.visibleTasks();
    if (visible.some((t) => t.selected)) return;
    if (visible.length === 0) this.manager.deselectAll();
    else this.manager.selectTask(visible[Math.min(Math.max(fallbackIdx, 0), visible.length - 1)].id);
    this.syncSelection();
  }

  /** 搜索确认：让选中项落在匹配集合内（vido.html 行为：选中第一个匹配；无匹配则不留隐藏的选中项） */
  applySearch(filter?: string): void {
    const term = filter ?? this.getSearchTerm();
    const visible = this.manager.list.items.filter((t) => visibleUnderSearch(t, term));
    if (visible.length > 0 && !visible.some((t) => t.selected)) {
      this.manager.selectTask(visible[0].id);
      this.syncSelection();
    } else if (visible.length === 0 && this.isSearchActive()) {
      this.manager.deselectAll();
      this.syncSelection();
    }
    this.changed();
    logger.info('Store', 'search', { term, matches: visible.length, selectedId: this.manager.list.selected?.id });
  }

  /** 设置状态栏瞬时反馈消息，3 秒后自动清除 */
  setFlashMessage(msg: string | null): void {
    this.state.flashMessage = msg;
    this.changed();
    if (this.flashTimer) clearTimeout(this.flashTimer);
    if (msg) {
      this.flashTimer = setTimeout(() => {
        this.flashTimer = null;
        this.state.flashMessage = null;
        this.changed();
      }, 3000);
    }
  }

  // ======== 命令历史 ========

  /** 压入一条命令/搜索历史：去空、与末条相同的连续去重、上限 50 条（丢最旧） */
  pushLastlineHistory(content: string): void {
    const c = content.trim();
    if (!c) return;
    if (this.lastlineHistory[this.lastlineHistory.length - 1] === c) return;
    this.lastlineHistory.push(c);
    if (this.lastlineHistory.length > 50) this.lastlineHistory.shift();
  }

  /** 返回历史副本（防止外部改内部数组） */
  getLastlineHistory(): string[] {
    return [...this.lastlineHistory];
  }

  /** 清除搜索（Esc / :clear）：清空 lastlineContent 驱动 UI 过滤回退 */
  clearSearch(): void {
    if (this.state.lastlineContent.startsWith('/')) {
      this.state.lastlineContent = '';
    }
    this.keepSelectionVisible();
    this.changed();
    logger.info('Store', 'clear search');
  }

  /** n / N：跳到下一个/上一个匹配任务 */
  searchNext(dir: number): void {
    const term = this.getSearchTerm();
    const visible = this.manager.list.items.filter((t) => taskMatchesSearch(t, term));
    if (visible.length === 0) return;
    const idx = visible.findIndex((t) => t.selected);
    const nextIdx = (idx + (dir > 0 ? 1 : -1) + visible.length) % visible.length;
    this.manager.selectTask(visible[nextIdx].id);
    this.syncSelection();
    this.changed();
  }

  /** vim * / #：以选中任务标题为搜索词，跳到下一个/上一个匹配（无匹配时仅提示，不移动） */
  searchWordUnderCursor(dir: 1 | -1): void {
    const title = this.manager.list.selected?.title?.trim();
    if (!title) return;
    this.state.lastlineContent = '/' + title;
    const visible = this.manager.list.items.filter((t) => taskMatchesSearch(t, title));
    if (visible.length === 0) {
      this.setFlashMessage(t('flash.noMatch'));
      return;
    }
    const idx = visible.findIndex((t) => t.selected);
    const nextIdx = (idx + dir + visible.length) % visible.length;
    this.manager.selectTask(visible[nextIdx].id);
    this.syncSelection();
    this.changed();
    logger.info('Store', 'search word', { term: title, matches: visible.length, selectedId: visible[nextIdx].id });
  }

  // ======== 兼容旧 TaskDataManager API ========

  getState(): any {
    return {
      editorMode: this.state.editorMode,
      contentCommand: this.state.contentCommand,
      contentComposing: this.state.contentComposing,
      taskState: this.state.taskState,
      // 以 manager 的选中任务为唯一事实来源（create/delete/paste/sort 后 state.selectedTaskId 可能滞后，
      // 滞后值会导致 :schedule/cc/i 等键位作用到错误任务——严重 bug）
      selectedTaskId: this.manager.list.selected?.id,
      cursorPosition: this.state.cursorPosition,
      isHelpVisible: this.state.isHelpVisible,
      helpScope: this.state.helpScope,
      lastlineContent: this.state.lastlineContent,
      lastlineVisible: this.state.lastlineVisible,
      flashMessage: this.state.flashMessage,
      configNavIndex: this.state.configNavIndex,
      visual: this.state.visual,
      calendarView: this.state.calendarView,
      tasks: this.manager.list.items,
    };
  }

  getTaskDataState(): any {
    return {
      ...this.getState(),
      maxId: this.manager.maxId,
      clipboard: this.manager.clipboard,
      tasks: this.manager.list.items,
    };
  }

  get selectedTask(): any { return this.manager.list.selected; }
  get filteredTasks(): any[] { return this.manager.list.all; }

  // 转发 manager 方法（每个写操作后触发 changed）
  selectTask(id: number): void { this.resetConfigNav(); this.resetVisual(); this.manager.selectTask(id); this.syncSelection(); this.changed(); }
  /** 搜索激活时 j/k 只在匹配集内移动（所见即所动）；否则全量移动 */
  selectNext(): void {
    this.resetConfigNav();
    this.resetVisual();
    if (this.isSearchActive()) { this.searchNext(1); return; }
    this.manager.selectNext(); this.syncSelection(); this.changed();
  }
  selectPrevious(): void {
    this.resetConfigNav();
    this.resetVisual();
    if (this.isSearchActive()) { this.searchNext(-1); return; }
    this.manager.selectPrevious(); this.syncSelection(); this.changed();
  }
  goToFirst(): void { this.goToVisible('first'); }
  goToLast(): void { this.goToVisible('last'); }
  private goToVisible(which: 'first' | 'last'): void {
    this.resetConfigNav();
    this.resetVisual();
    const visible = this.visibleTasks();
    if (visible.length > 0) this.manager.selectTask(visible[which === 'first' ? 0 : visible.length - 1].id);
    this.syncSelection();
    this.changed();
  }

  /** nav 高亮是面板瞬态 UI：任务移动时清理，防止高亮残留到其他任务 */
  private resetConfigNav(): void {
    if (this.state.configNavIndex !== 0) this.state.configNavIndex = 0;
  }
  /** 可视选区绑定当前任务内容，任务移动/退出导航时一并清理 */
  resetVisual(): void {
    this.contentRevision++;
    this.state.contentCommand = "";
    if (this.state.visual.active) {
      this.state.visual.active = false;
      this.changed();
    }
  }

  /** 搜索是否激活（lastlineContent 以 / 开头且有词） */
  private isSearchActive(): boolean {
    const f = this.state.lastlineContent;
    return !!(f && f.startsWith('/') && f.length > 1);
  }
  createNewTask(title?: string, after?: boolean): any {
    // 搜索过滤下新建：新任务不匹配搜索词，会在看不见的行里编辑——先退出过滤
    if (this.isSearchActive()) this.clearSearch();
    if (!title) this.takeEditCheckpoint(); // 空草稿：取消时整体回到新建之前
    let result: any;
    this.mutate(() => { result = this.manager.createNewTask(title, after); });
    this.syncSelection();
    this.pendingNewTaskId = title ? null : result.id;
    logger.info('Store', 'create task', { id: result.id, title: result.title });
    return result;
  }

  /** 退出标题编辑时调用：o/O 新建后标题仍为空（且没写内容）就撤回这次新建，不留「[No title]」垃圾任务。
   *  回到新建前的检查点（列表 + 撤销历史），u 不会撤销一个看不见的空任务，之前的重做分支也不丢。返回是否撤回。 */
  discardEmptyNewTask(): boolean {
    const id = this.pendingNewTaskId;
    this.pendingNewTaskId = null;
    const task = this.manager.list.selected;
    if (id === null || !task || task.id !== id || task.title.trim() !== '' || task.content.trim() !== '') {
      if (id !== null) this.editCheckpoint = null; // 草稿已有内容：保留新建，检查点作废
      return false;
    }
    if (!this.rollbackToEditCheckpoint()) {
      this.mutate(() => this.manager.deleteSelectedTask());
      this.syncSelection();
    }
    logger.info('Store', 'discard empty task', { id });
    return true;
  }
  deleteSelectedTask(): void {
    const task = this.manager.list.selected;
    const id = task?.id;
    const title = task?.title;
    const visIdx = this.visibleTasks().findIndex((t) => t.selected);
    // 只删屏幕上看得见的选中项：选中项被搜索隐藏时什么都不做（兜底）
    if (!task || !this.isSelectionVisible()) return;
    this.mutate(() => {
      this.manager.deleteSelectedTask();
      this.keepSelectionVisible(visIdx); // 搜索态：落到下一个可见匹配，没有了就取消选中
    });
    this.syncSelection();
    logger.info('Store', 'delete task', { id, title });
  }
  /** Space：普通任务切换完成；未完成的重复任务则「完成这一次」——日程排到下一次出现、任务保持未完成（u 可撤销） */
  toggleTaskCompletion(): void {
    const sel = this.manager.list.selected;
    if (!this.isSelectionVisible()) return; // 被搜索隐藏的选中项不能被 Space 作用到
    const next = sel && !sel.completed ? advanceRepeat(sel.schedule) : null;
    if (sel && next) {
      this.mutate(() => this.manager.updateTaskProperty(sel.id, 'schedule', next.schedule));
      this.setFlashMessage(t('flash.repeatNext', { date: next.date }));
      logger.info('Store', 'complete repeat', { id: sel.id, next: next.date });
      return;
    }
    this.mutate(() => this.manager.toggleTaskCompletion());
    const task = this.manager.list.selected;
    logger.info('Store', 'toggle complete', { id: task?.id, completed: task?.completed });
  }
  toggleFlag(): void {
    if (!this.isSelectionVisible()) return;
    this.mutate(() => this.manager.toggleFlag());
    const task = this.manager.list.selected;
    logger.info('Store', 'toggle flag', { id: task?.id, flagged: task?.flagged });
  }
  updateTaskProperty(id: number, key: string, val: any): void {
    if (key === 'content') this.contentRevision++;
    this.mutate(() => this.manager.updateTaskProperty(id, key, val));
    logger.info('Store', 'update task', { id, field: key, value: val });
  }

  /** 设置/清除日程重复（ed/ew/em/ey、cd/cw/cm/cy）；无日程时先建今天日程 */
  setScheduleRepeat(taskId: number, repeat: ScheduleRepeat | undefined): void {
    this.mutate(() => {
      const task = this.manager.list.items.find((t) => t.id === taskId);
      const s = task?.schedule;
      if (!s) {
        if (!repeat) return; // 无日程且清 repeat：无操作
        this.manager.updateTaskProperty(
          taskId,
          'schedule',
          new Schedule(ScheduleType.QUICK, { quickTime: { date: getCurrentDate() }, repeat })
        );
        return;
      }
      this.manager.updateTaskProperty(
        taskId,
        'schedule',
        repeat
          ? withRepeat(s, repeat) // 周几日程会先落成具体起始日期，保证列表/日历/存档同一含义
          : new Schedule(s.type, { quickTime: s.quickTime, weeklyTime: s.weeklyTime, rangeTime: s.rangeTime })
      );
    });
    logger.info('Store', 'set schedule repeat', { taskId, repeat });
  }

  // ============ 日期视图（g c 进入 / H L 切粒度 / [ ] 翻页 / jkhl 上下左右 / 数字跳日期 / Enter 打开） ============

  /** 日历视图内可见条目（按日期分组展开后拍平，含 repeat 出现；搜索激活时同样过滤）。
   *  范围与各粒度视图的展示一致：day=当天、week=活跃周 7 天、month=当月 */
  private calendarEntries(): Array<{ date: string; task: Task }> {
    const term = this.getSearchTerm();
    const base = term
      ? this.manager.list.items.filter((t) => taskMatchesSearch(t, term))
      : this.manager.list.items;
    const rangeGran = this.state.calendarView.granularity;
    const days = collectTasksInRange(base, rangeGran, this.state.calendarView.anchor);
    const out: Array<{ date: string; task: Task }> = [];
    for (const d of days) {
      for (const t of d.tasks) out.push({ date: d.date, task: t });
    }
    return out;
  }

  /** 锚点/粒度变化后校正选中项：同任务优先跟随，否则落在范围内第一项 */
  private syncCalendarSelection(): void {
    const cv = this.state.calendarView;
    const entries = this.calendarEntries();
    if (entries.length === 0) {
      cv.selectedDate = undefined;
      cv.selectedTaskId = undefined;
      return;
    }
    const cur = entries.find((e) => e.task.id === cv.selectedTaskId && e.date === cv.selectedDate);
    if (cur) return;
    const sameTask = entries.find((e) => e.task.id === cv.selectedTaskId);
    if (sameTask) {
      cv.selectedDate = sameTask.date;
      return;
    }
    cv.selectedDate = entries[0].date;
    cv.selectedTaskId = entries[0].task.id;
  }

  openCalendarView(): void {
    const today = getCurrentDate();
    const selected = this.manager.list.selected;
    // 锚点：当前选中任务有日程则用其日期，否则今天
    let anchor = today;
    const sd = selected?.schedule;
    if (sd) {
      const d = (sd as any).getShortText ? sd.getShortText() : '';
      if (d && /^\d{4}-\d{2}-\d{2}/.test(d)) anchor = d.slice(0, 10);
    }
    // 默认 month 视图；日焦点 = 锚点
    this.state.calendarView = { visible: true, granularity: 'month', anchor, selectedDate: anchor, selectedTaskId: undefined, dayDetail: false };
    // 预选：当前选中任务在当月网格内的首次出现，否则当月网格内第一个条目
    const entries = this.calendarEntries();
    const cells = calendarGridCells('month', anchor);
    const pick =
      entries.find((e) => e.task.id === selected?.id && cells.includes(e.date)) ??
      entries.find((e) => cells.includes(e.date));
    if (pick) {
      this.state.calendarView.selectedDate = pick.date;
      this.state.calendarView.selectedTaskId = pick.task.id;
    } else {
      this.state.calendarView.selectedTaskId = this.calendarTasksOn(anchor)[0]?.id;
    }
    this.changed();
    logger.info('Store', 'open calendar view', { anchor, granularity: 'month' });
  }

  closeCalendarView(): void {
    this.state.calendarView.visible = false;
    this.changed();
    logger.info('Store', 'close calendar view');
  }

  cycleCalendarGranularity(dir: 1 | -1): void {
    const order: Array<'day' | 'week' | 'month'> = ['day', 'week', 'month'];
    const cur = this.state.calendarView.granularity;
    const idx = order.indexOf(cur);
    const next = order[(idx + dir + order.length) % order.length];
    this.state.calendarView.granularity = next;
    this.state.calendarView.dayDetail = false; // 切粒度回到网格
    this.syncCalendarSelection();
    this.changed();
  }

  shiftCalendarPage(dir: 1 | -1): void {
    const cv = this.state.calendarView;
    // 翻页**只改显示**（锚点翻月/周，同一天号、目标月天数不足收敛月末）：
    // month/week 的选中（高亮）保持之前选择的月份和日期**不动**，
    // 用户按 jkhl/数字才移动焦点（选中不在显示范围内时，移动从锚点起航）。
    const d = parseDate(cv.anchor) || new Date();
    if (cv.granularity === 'day') {
      d.setDate(d.getDate() + dir);
    } else if (cv.granularity === 'week') {
      d.setDate(d.getDate() + 7 * dir);
    } else {
      const y = d.getFullYear();
      const m = d.getMonth() + dir;
      const daysInTarget = new Date(y, m + 1, 0).getDate();
      d.setFullYear(y, m, Math.min(d.getDate(), daysInTarget));
    }
    cv.anchor = formatDate(d);
    cv.dayDetail = false; // 翻页回到网格
    if (cv.granularity === 'day') {
      // day 视图选中即当日，随翻页移动
      cv.selectedDate = cv.anchor;
      cv.selectedTaskId = this.calendarTasksOn(cv.anchor)[0]?.id;
    }
    this.changed();
  }

  /** 某日期在视图内的任务（repeat 展开、搜索过滤后）——按天精确收集 */
  private calendarTasksOn(date: string): Task[] {
    const term = this.getSearchTerm();
    const base = term
      ? this.manager.list.items.filter((t) => taskMatchesSearch(t, term))
      : this.manager.list.items;
    const days = collectTasksInRange(base, 'day', date);
    return days.find((d) => d.date === date)?.tasks ?? [];
  }

  /**
   * 网格内 jkhl 二维移动（vim 语义）：
   * - month：仅当月天数网格（1 号对齐星期列）——h/l ±1 天、j/k ±7 天即行列移动，移出当月时显示月份翻到目标所在月
   * - week：展示当月网格但仅当前周可切换——h/l 在周内左右移（跨周自动翻周），j/k 上下翻周；显示月份跟随活跃周
   * - day：h/l ±1 天、j/k ±7 天
   */
  moveCalendarDirection(dir: 'up' | 'down' | 'left' | 'right'): void {
    const cv = this.state.calendarView;
    if (!cv.visible) return;
    const step = dir === 'left' ? -1 : dir === 'right' ? 1 : dir === 'up' ? -7 : 7;

    if (cv.granularity === 'day') {
      const d = parseDate(cv.anchor) || new Date();
      d.setDate(d.getDate() + step);
      cv.anchor = formatDate(d);
      cv.selectedDate = cv.anchor;
      cv.selectedTaskId = this.calendarTasksOn(cv.anchor)[0]?.id;
      this.changed();
      return;
    }

    if (cv.granularity === 'week') {
      const weekCells = calendarGridCells('week', cv.anchor);
      const cur = cv.selectedDate && weekCells.includes(cv.selectedDate) ? cv.selectedDate : weekCells[0];
      if (dir === 'left' || dir === 'right') {
        const idx = weekCells.indexOf(cur);
        const nIdx = idx + (dir === 'right' ? 1 : -1);
        if (nIdx >= 0 && nIdx < weekCells.length) {
          cv.selectedDate = weekCells[nIdx];
        } else {
          // 跨周：锚点翻周，落点对侧边缘
          const base = parseDate(cv.anchor) || new Date();
          base.setDate(base.getDate() + (dir === 'right' ? 7 : -7));
          cv.anchor = formatDate(base);
          const nc = calendarGridCells('week', cv.anchor);
          cv.selectedDate = dir === 'right' ? nc[0] : nc[nc.length - 1];
        }
      } else {
        // j/k：整周上下翻
        const base = parseDate(cv.anchor) || new Date();
        base.setDate(base.getDate() + (dir === 'down' ? 7 : -7));
        cv.anchor = formatDate(base);
        const curD = parseDate(cur) || new Date();
        curD.setDate(curD.getDate() + (dir === 'down' ? 7 : -7));
        cv.selectedDate = formatDate(curD);
      }
      cv.selectedTaskId = this.calendarTasksOn(cv.selectedDate)[0]?.id;
      this.changed();
      return;
    }

    // month：仅当月天数网格（1 号对齐星期列）——h/l ±1 天、j/k ±7 天即行列移动，
    // 日期算术天然对齐星期列；移出当月 → 显示月份翻到目标所在月
    const inMonth = cv.selectedDate && cv.selectedDate.slice(0, 7) === cv.anchor.slice(0, 7);
    const curD = parseDate(inMonth ? cv.selectedDate! : cv.anchor) ?? new Date();
    curD.setDate(curD.getDate() + step);
    const target = formatDate(curD);
    if (target.slice(0, 7) === cv.anchor.slice(0, 7)) {
      cv.selectedDate = target;
    } else {
      cv.anchor = target; // 锚点=目标日 → 显示月份翻到目标所在月
      cv.selectedDate = target;
    }
    cv.selectedTaskId = this.calendarTasksOn(cv.selectedDate)[0]?.id;
    this.changed();
  }

  /**
   * 数字跳日期（类似 tags 数字直达）：
   * - month：1..31 连按累加成多位序号 → 显示月份的第 N 天；无效（> 当月天数）→ 取消日焦点
   * - week（7 列日计划表）：1..7 → 活跃周的第 N 个星期列（1=周日）；无效 → 取消日焦点
   */
  jumpCalendarDay(n: number): void {
    const cv = this.state.calendarView;
    if (!cv.visible || cv.granularity === 'day') return;
    if (cv.granularity === 'week') {
      const cells = calendarGridCells('week', cv.anchor);
      if (n < 1 || n > 7) {
        cv.selectedDate = undefined;
        cv.selectedTaskId = undefined;
        this.changed();
        return;
      }
      cv.selectedDate = cells[n - 1];
      cv.selectedTaskId = this.calendarTasksOn(cv.selectedDate)[0]?.id;
      this.changed();
      return;
    }
    const a = parseDate(cv.anchor) || new Date();
    const daysInMonth = new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate();
    if (n < 1 || n > daysInMonth) {
      cv.selectedDate = undefined;
      cv.selectedTaskId = undefined;
      this.changed();
      return;
    }
    const target = formatDate(new Date(a.getFullYear(), a.getMonth(), n));
    cv.selectedDate = target;
    cv.selectedTaskId = this.calendarTasksOn(target)[0]?.id;
    this.changed();
  }

  /** 当日详情内 j/k：在聚焦日的任务间移动选择 */
  moveCalendarDaySelection(dir: 1 | -1): void {
    const cv = this.state.calendarView;
    const date = cv.granularity === 'day' ? cv.anchor : (cv.selectedDate ?? cv.anchor);
    const tasks = this.calendarTasksOn(date);
    cv.selectedDate = date;
    if (tasks.length === 0) {
      cv.selectedTaskId = undefined;
      this.changed();
      return;
    }
    const idx = tasks.findIndex((t) => t.id === cv.selectedTaskId);
    const nextIdx = idx < 0 ? 0 : (idx + dir + tasks.length) % tasks.length;
    cv.selectedTaskId = tasks[nextIdx].id;
    this.changed();
  }

  /** 网格内 Enter：打开聚焦日的任务详情列表 */
  openCalendarDayDetail(): void {
    const cv = this.state.calendarView;
    const date = cv.granularity === 'day' ? cv.anchor : (cv.selectedDate ?? cv.anchor);
    cv.selectedDate = date;
    const tasks = this.calendarTasksOn(date);
    if (cv.selectedTaskId === undefined || !tasks.some((t) => t.id === cv.selectedTaskId)) {
      cv.selectedTaskId = tasks[0]?.id;
    }
    cv.dayDetail = true;
    this.changed();
    logger.info('Store', 'open calendar day detail', { date, tasks: tasks.length });
  }

  /** 详情内 Esc：返回日期网格 */
  closeCalendarDayDetail(): void {
    this.state.calendarView.dayDetail = false;
    this.changed();
  }

  /** Enter：退出日期视图并选中视图内当前任务（任务列表随之滚动到该任务） */
  selectCalendarTask(): void {
    const id = this.state.calendarView.selectedTaskId;
    this.state.calendarView.visible = false;
    if (id !== undefined) {
      this.manager.selectTask(id);
      this.syncSelection();
    }
    this.changed();
    logger.info('Store', 'open task from calendar', { taskId: id });
  }
  startTitleEditing(): void {
    const sel = this.manager.list.selected;
    this.titleEditOrigin = sel ? { id: sel.id, title: sel.title } : null;
    // 改名（非新建草稿）也先记检查点：Esc 放弃时连同本次的撤销记录一起还原
    if (sel && this.pendingNewTaskId !== sel.id) this.takeEditCheckpoint();
    this.manager.startTitleEditing();
    this.changed();
  }

  /** 退出标题编辑（已切回 NORMAL 后调用）。
   *  - o/O 新建的任务：Esc 与 Enter 都保留已输入的标题（vim 的 o 是插入一行），只有留空才撤回这次新建；
   *  - 给已有任务改名：Enter 保存，Esc 放弃本次修改回到原标题（与配置输入框 Esc 取消一致），本次编辑不留撤销记录。 */
  finishTitleEditing(cancel: boolean): void {
    const origin = this.titleEditOrigin;
    this.titleEditOrigin = null;
    const isNewDraft = origin !== null && this.pendingNewTaskId === origin.id;
    if (this.discardEmptyNewTask() || isNewDraft || !origin) return;
    if (!cancel) {
      this.editCheckpoint = null; // Enter 保存：本次编辑照常留在历史里
      this.keepSelectionVisible(); // 搜索中改名后可能不再匹配：选中项落回可见集
      return;
    }
    // Esc 放弃：按会话整体回到检查点——即使中途改了又改回原标题，中间输入已截断的重做分支也要还原
    if (!this.rollbackToEditCheckpoint()) {
      this.manager.updateTaskProperty(origin.id, 'title', origin.title);
      this.changed();
      this.scheduleSave();
    }
    logger.info('Store', 'cancel title edit', { id: origin.id, title: origin.title });
  }
  startContentNavigation(): void { this.setTaskStatus(TaskState.CONTENT_NAVIGATION); this.changed(); }
  setConfigState(id: number, s: string | undefined): void {
    // 关闭/切换配置 section 时清理残留的 nav 导航高亮
    this.resetConfigNav();
    this.manager.setConfigState(id, s);
    this.changed();
  }
  /** 配置面板 nav 态选项序号（1 基；0 = 退出 nav），由 ConfigKeyHandler 写入，驱动面板高亮 */
  setConfigNavIndex(n: number): void { this.state.configNavIndex = n; this.changed(); }
  updateTaskCursorPosition(id: number, l: number, c: number): void { this.manager.updateTaskCursor(id, l, c); this.changed(); }
  insertNewLineBelow(): void {
    const taskId = this.manager.list.selected?.id;
    this.mutate(() => this.manager.insertNewLineBelow());
    const task = this.manager.list.selected;
    logger.info('Store', 'insert line', { taskId, line: task?.cursorLine });
  }
  insertLineAbove(): void {
    const taskId = this.manager.list.selected?.id;
    this.mutate(() => this.manager.insertLineAbove());
    const task = this.manager.list.selected;
    logger.info('Store', 'insert line', { taskId, line: task?.cursorLine, dir: 'above' });
  }
  deleteLineAtCursor(): void {
    const taskId = this.manager.list.selected?.id;
    const line = this.manager.list.selected?.cursorLine;
    this.mutate(() => this.manager.deleteLineAtCursor());
    logger.info('Store', 'delete line', { taskId, line });
  }

  // ============ content-nav vim 编辑操作 ============

  private contentClipboard: { text: string; isLine: boolean } | null = null;

  deleteCharAtCursor(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteCharAtCursor()); logger.info('Store', 'delete char', { taskId: id }); }
  deleteCharBeforeCursor(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteCharBeforeCursor()); logger.info('Store', 'delete char before', { taskId: id }); }
  deleteWordForward(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteWordForward()); logger.info('Store', 'delete word', { taskId: id, dir: 'forward' }); }
  deleteWordBackward(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteWordBackward()); logger.info('Store', 'delete word', { taskId: id, dir: 'backward' }); }
  deleteWordEnd(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteWordEnd()); logger.info('Store', 'delete word', { taskId: id, dir: 'end' }); }
  deleteChangeWord(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteChangeWord()); logger.info('Store', 'delete word', { taskId: id, dir: 'change' }); }
  deleteToLineEnd(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteToLineEnd()); logger.info('Store', 'delete to line end', { taskId: id }); }
  deleteToLineStart(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteToLineStart()); logger.info('Store', 'delete to line start', { taskId: id }); }
  deleteToFirstLine(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteToFirstLine()); logger.info('Store', 'delete to first line', { taskId: id }); }
  deleteToLastLine(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.deleteToLastLine()); logger.info('Store', 'delete to last line', { taskId: id }); }
  mergeLineBelow(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.mergeLineBelow()); logger.info('Store', 'merge line', { taskId: id }); }
  replaceCharAtCursor(char: string): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.replaceCharAtCursor(char)); logger.info('Store', 'replace char', { taskId: id }); }
  swapCaseAtCursor(): void { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.swapCaseAtCursor()); logger.info('Store', 'swap case', { taskId: id }); }

  // 内容剪贴板（y 复制 / p 粘贴）
  copyLine(): void { this.copyMotion('line'); }
  copyWord(): void { this.copyMotion('word'); }
  copyToLineEnd(): void { this.copyMotion('toEnd'); }
  /** y + motion：按行的范围（yy/ygg/yG）以整行模式进剪贴板，其余字符式 */
  copyMotion(kind: CopyKind): void {
    const linewise = kind === 'line' || kind === 'toFirstLine' || kind === 'toLastLine';
    this.setContentClipboard(this.manager.copyText(kind), linewise);
  }
  pasteAfter(): void { const cb = this.contentClipboard; if (cb) { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.pasteText(cb.text, cb.isLine, false)); logger.info('Store', 'paste content', { taskId: id }); } }
  pasteBefore(): void { const cb = this.contentClipboard; if (cb) { const id = this.manager.list.selected?.id; this.mutate(() => this.manager.pasteText(cb.text, cb.isLine, true)); logger.info('Store', 'paste content', { taskId: id }); } }
  /** p/P 粘贴外部文本（系统剪贴板）：字符式多行切行插入 */
  pasteTextRaw(text: string, before: boolean): void {
    if (!text) return;
    const id = this.manager.list.selected?.id;
    this.mutate(() => this.manager.pasteExternal(text, before));
    logger.info('Store', 'paste content', { taskId: id, source: 'system', chars: text.length });
  }

  /** yank 统一入口：写内部缓冲并尽力写回系统剪贴板（vim clipboard=unnamedplus 语义） */
  private setContentClipboard(text: string, isLine: boolean): void {
    this.contentClipboard = { text, isLine };
    writeSystemClipboard(isLine ? text + '\n' : text);
  }

  // ============ v/V/Ctrl+V 可视模式（字符 / 行 / 块） ============

  /** 进入可视模式：kind = char（v 字符）/ line（V 行）/ block（Ctrl+V 块）；锚点 = 当前光标 */
  startVisual(kind: 'char' | 'line' | 'block'): void {
    const t = this.manager.list.selected;
    this.state.visual = {
      active: true,
      kind,
      anchorLine: t?.cursorLine ?? 0,
      anchorCol: t?.cursorColumn ?? 0,
    };
    this.changed();
    logger.info('Store', 'start visual', { kind, anchorLine: this.state.visual.anchorLine, anchorCol: this.state.visual.anchorCol });
  }

  endVisual(): void {
    if (!this.state.visual.active) return;
    this.state.visual.active = false;
    this.changed();
  }

  getContentSelection(): ContentSelection | null {
    const task = this.manager.list.selected;
    const v = this.state.visual;
    if (!task || !v.active) return null;
    return resolveVisualRange(task.content, { line: v.anchorLine, column: v.anchorCol },
      this.contentPosition(), v.kind);
  }

  copyVisual(): void {
    const selection = this.getContentSelection();
    if (!selection) return;
    this.setContentClipboard(selection.kind === 'line' ? selection.text.replace(/\n$/, '') : selection.text, selection.kind !== 'char');
    this.endVisual();
  }

  deleteVisual(): void {
    const selection = this.getContentSelection();
    const task = this.manager.list.selected;
    if (!selection || !task) return;
    this.beginContentChange();
    this.setContentClipboard(selection.kind === 'line' ? selection.text.replace(/\n$/, '') : selection.text, selection.kind !== 'char');
    this.applyContentResult(deleteRange(task.content, selection));
    this.endVisual();
    this.finishContentChange();
  }

  changeVisual(): void {
    const selection = this.getContentSelection();
    const task = this.manager.list.selected;
    if (!selection || !task) return;
    this.beginContentChange();
    this.setContentClipboard(selection.kind === 'line' ? selection.text.replace(/\n$/, '') : selection.text, selection.kind !== 'char');
    const result = deleteRange(task.content, selection);
    if (selection.kind === 'line') {
      const lines = task.content.split('\n');
      lines.splice(selection.startLine, selection.endLine - selection.startLine + 1, '');
      result.text = lines.join('\n');
      result.position = { line: selection.startLine, column: 0 };
    }
    this.applyContentResult(result, true);
    this.endVisual();
    this.prepareContentInsertion();
    this.transition('i');
  }

  getContentClipboard(): { text: string; isLine: boolean } | null {
    return this.contentClipboard ? { ...this.contentClipboard } : null;
  }

  replaceVisual(text: string): void {
    const selection = this.getContentSelection();
    const task = this.manager.list.selected;
    if (!selection || !task) return;
    this.beginContentChange();
    this.applyContentResult(replaceRange(task.content, selection, text));
    this.endVisual();
    this.finishContentChange();
  }

  // ============ 正文命令、事务和输入桥接 ============

  setContentCommand(value: string): void { this.state.contentCommand = value; this.changed(); }
  setContentComposing(value: boolean): void { this.state.contentComposing = value; this.changed(); }

  private contentPosition(): Position {
    const task = this.manager.list.selected;
    return { line: task?.cursorLine ?? 0, column: task?.cursorColumn ?? 0 };
  }

  updateContentCursor(taskId: number, offset: number): void {
    const task = this.manager.list.items.find(t => t.id === taskId);
    if (!task) return;
    const pos = clampPosition(task.content, offsetToPosition(task.content, offset), task.status === TaskState.CONTENT_EDITING);
    if (pos.line !== task.cursorLine || pos.column !== task.cursorColumn) this.contentRevision++;
    this.manager.updateTaskCursor(taskId, pos.line, pos.column);
    this.syncCursor();
    this.changed();
  }

  updateContentInput(taskId: number, value: string, offset: number): void {
    if (this.state.editorMode !== EditorMode.CONTENT_EDIT || this.manager.list.selected?.id !== taskId) return;
    if (!this.contentChange) this.beginContentChange();
    if (value !== this.manager.list.selected.content) this.updateTaskProperty(taskId, 'content', value);
    this.updateContentCursor(taskId, offset);
  }

  moveContentCursor(motion: ContentMotion, count = 1, explicitCount = false): void {
    const task = this.manager.list.selected;
    if (!task) return;
    if (this.contentPreferredTask !== task.id) this.contentPreferredColumn = undefined;
    const result = resolveMotion(task.content, this.contentPosition(), motion, count, this.contentPreferredColumn, explicitCount);
    this.contentRevision++;
    this.contentPreferredTask = task.id;
    this.contentPreferredColumn = result.preferredColumn;
    this.manager.updateTaskCursor(task.id, result.position.line, result.position.column);
    this.syncCursor();
    this.changed();
  }

  private applyContentResult(result: { text: string; position: Position }, insert = false): void {
    const task = this.manager.list.selected;
    if (!task) return;
    const pos = clampPosition(result.text, result.position, insert);
    this.mutate(() => {
      if (task.content !== result.text) {
        this.manager.updateTaskProperty(task.id, 'content', result.text);
        this.contentRevision++;
        logger.info('Store', 'edit content', { taskId: task.id, command: this.contentChange?.command?.kind ?? 'selection-or-paste', chars: result.text.length, line: pos.line, column: pos.column });
      }
      this.manager.updateTaskCursor(task.id, pos.line, pos.column);
    });
    this.contentPreferredColumn = undefined;
    this.syncCursor();
    this.changed();
  }

  beginContentChange(command?: ContentCommand): void {
    const task = this.manager.list.selected;
    if (!task || this.contentChange) return;
    this.contentChange = { before: this.snap(), taskId: task.id, command };
    this.editSessionId++;
  }

  private prepareContentInsertion(): void {
    const task = this.manager.list.selected;
    if (!task || !this.contentChange) return;
    this.contentChange.insertionBase = task.content;
    this.contentChange.insertionOffset = positionToOffset(task.content, this.contentPosition());
  }

  finishContentChange(): void {
    const change = this.contentChange;
    if (!change) return;
    this.contentChange = null;
    const task = this.manager.list.items.find(t => t.id === change.taskId);
    const original = change.before.find(t => t.id === change.taskId);
    if (!task || task.content === original?.content) return;
    this.history.splice(this.historyIndex + 1);
    this.history.push({ before: change.before, after: this.snap(), taskId: task.id, session: this.editSessionId });
    if (this.history.length > 100) this.history.shift();
    this.historyIndex = this.history.length - 1;
    let inserted: string | undefined;
    let repeatable = !!change.command;
    if (change.insertionBase !== undefined && change.insertionOffset !== undefined) {
      const prefix = change.insertionBase.slice(0, change.insertionOffset);
      const suffix = change.insertionBase.slice(change.insertionOffset);
      repeatable = repeatable && task.content.startsWith(prefix) && task.content.endsWith(suffix)
        && task.content.length >= prefix.length + suffix.length;
      if (repeatable) inserted = task.content.slice(prefix.length, task.content.length - suffix.length);
    }
    this.lastContentChange = repeatable ? { command: change.command!, inserted } : null;
    if (!repeatable) this.setFlashMessage(t('flash.contentCannotRepeat'));
    this.changed();
  }

  repeatContentChange(): void {
    const previous = this.lastContentChange;
    if (!previous) { this.setFlashMessage(t('flash.contentCannotRepeat')); return; }
    this.executeContentCommand(previous.command);
    if (this.state.editorMode === EditorMode.CONTENT_EDIT) {
      const task = this.manager.list.selected!;
      const offset = positionToOffset(task.content, this.contentPosition());
      const inserted = previous.inserted ?? '';
      this.updateContentInput(task.id, task.content.slice(0, offset) + inserted + task.content.slice(offset), offset + inserted.length);
      this.transition('Escape');
    }
    this.lastContentChange = previous;
  }

  executeContentCommand(command: ContentCommand): void {
    const task = this.manager.list.selected;
    if (!task) return;
    switch (command.kind) {
      case 'move': this.moveContentCursor(command.motion, command.count, command.explicitCount); return;
      case 'repeat': this.repeatContentChange(); return;
      case 'undo': for (let n = 0; n < Math.min(command.count, this.history.length); n++) this.undo(); return;
      case 'redo': for (let n = 0; n < Math.min(command.count, this.history.length); n++) this.redo(); return;
      case 'visual':
        if (this.state.visual.active && this.state.visual.kind === command.visualKind) this.endVisual();
        else this.startVisual(command.visualKind);
        return;
      case 'operator': {
        const selection = resolveOperatorRange(task.content, this.contentPosition(), command.motion, command.count, command.operator, command.explicitCount);
        this.setContentClipboard(selection.kind === 'line' ? selection.text.replace(/\n$/, '') : selection.text, selection.kind !== 'char');
        if (command.operator === 'y') return;
        this.beginContentChange(command);
        const result = deleteRange(task.content, selection);
        if (command.operator === 'c' && selection.kind === 'line') {
          // A line change keeps one empty line for the insertion session.
          const lines = task.content.split('\n');
          lines.splice(selection.startLine, selection.endLine - selection.startLine + 1, '');
          result.text = lines.join('\n');
          result.position = { line: selection.startLine, column: 0 };
        }
        this.applyContentResult(result, command.operator === 'c');
        if (command.operator === 'c') { this.prepareContentInsertion(); this.transition('i'); }
        else this.finishContentChange();
        return;
      }
      case 'simple':
      case 'replace': {
        this.beginContentChange(command);
        const key = command.kind === 'replace' ? 'r' : command.key;
        this.applyContentResult(applySimpleEdit(task.content, this.contentPosition(), key, command.count, command.kind === 'replace' ? command.text : undefined));
        this.finishContentChange();
        return;
      }
      case 'insert': {
        this.beginContentChange(command);
        let text = task.content;
        let pos = this.contentPosition();
        const lines = text.split('\n');
        const line = lines[pos.line] ?? '';
        if (command.entry === 'a') pos.column = Math.min(line.length, nextGraphemeOffset(line, pos.column));
        if (command.entry === 'A') pos.column = line.length;
        if (command.entry === 'I') pos.column = line.search(/\S/) < 0 ? 0 : line.search(/\S/);
        if (command.entry === 'o' || command.entry === 'O') {
          const target = pos.line + (command.entry === 'o' ? 1 : 0);
          lines.splice(target, 0, '');
          text = lines.join('\n');
          pos = { line: target, column: 0 };
        }
        this.applyContentResult({ text, position: pos }, true);
        this.prepareContentInsertion();
        this.transition('i');
        return;
      }
    }
  }

  /** A clipboard read must not apply to a later task, cursor or buffer revision. */
  captureContentContext(): string {
    const task = this.manager.list.selected;
    return JSON.stringify([task?.id, task?.content, task?.cursorLine, task?.cursorColumn,
      this.contentRevision, this.state.editorMode, this.state.visual]);
  }

  pasteContent(text: string, before: boolean, linewise = false): void {
    const task = this.manager.list.selected;
    if (!task) return;
    if (this.state.visual.active) { this.replaceVisual(text); return; }
    if (!text && !linewise) return;
    this.beginContentChange();
    let offset = positionToOffset(task.content, this.contentPosition());
    const value = text;
    if (linewise) {
      const lines = task.content.split('\n');
      const line = task.cursorLine + (before ? 0 : 1);
      lines.splice(line, 0, ...text.split('\n'));
      this.applyContentResult({ text: lines.join('\n'), position: { line, column: 0 } });
    } else {
      if (!before) {
        const line = task.content.split('\n')[task.cursorLine] ?? '';
        offset += Math.min(line.length, nextGraphemeOffset(line, task.cursorColumn)) - task.cursorColumn;
      }
      const content = task.content.slice(0, offset) + value + task.content.slice(offset);
      const target = before ? offset : previousGraphemeOffset(content, offset + value.length);
      this.applyContentResult({ text: content, position: offsetToPosition(content, target) });
    }
    this.finishContentChange();
  }

  // ============ 子任务缩进（tab / Shift+Tab） ============

  indentSelectedTask(): void {
    const id = this.manager.list.selected?.id;
    if (id === undefined) return;
    const before = this.manager.list.selected?.indent ?? 0;
    this.mutate(() => this.manager.indentTask(id));
    const after = this.manager.list.selected?.indent ?? 0;
    if (after !== before) logger.info('Store', 'indent task', { taskId: id, indent: after });
  }

  unindentSelectedTask(): void {
    const id = this.manager.list.selected?.id;
    if (id === undefined) return;
    const before = this.manager.list.selected?.indent ?? 0;
    this.mutate(() => this.manager.unindentTask(id));
    const after = this.manager.list.selected?.indent ?? 0;
    if (after !== before) logger.info('Store', 'unindent task', { taskId: id, indent: after });
  }
  moveCursorUp(): void { this.manager.moveCursorUp(); this.changed(); }
  moveCursorDown(): void { this.manager.moveCursorDown(); this.changed(); }
  moveCursorLeft(): void { this.manager.moveCursorLeft(); this.changed(); }
  moveCursorRight(): void { this.manager.moveCursorRight(); this.changed(); }
  moveCursorToLineStart(): void { this.manager.moveCursorToLineStart(); this.changed(); }
  moveCursorToLineEnd(): void { this.manager.moveCursorToLineEnd(); this.changed(); }
  moveCursorToFirstLine(): void { this.manager.moveCursorToFirstLine(); this.changed(); }
  moveCursorToLastLine(): void { this.manager.moveCursorToLastLine(); this.changed(); }
  moveCursorWordForward(): void { this.manager.moveCursorWordForward(); this.changed(); }
  moveCursorWordBackward(): void { this.manager.moveCursorWordBackward(); this.changed(); }
  moveCursorWordEnd(): void { this.manager.moveCursorWordEnd(); this.changed(); }
  sortTasks(type: string): void {
    this.mutate(() => this.manager.sortTasks(type));
    this.syncSelection();
    logger.info('Store', 'sort tasks', { type, count: this.manager.list.items.length });
  }
  copySelectedTask(): void { this.manager.copySelectedTask(); }
  /** p / P：粘贴 yy 复制的任务到选中任务之后 / 之前；剪贴板为空时只提示，不记数据变更。返回是否粘贴 */
  pasteTask(before = false): boolean {
    if (!this.manager.clipboard) {
      this.setFlashMessage(t('flash.nothingToPaste'));
      return false;
    }
    const fromId = this.manager.clipboard.sourceId;
    this.mutate(() => this.manager.pasteTask(before));
    this.syncSelection();
    // 搜索过滤下粘出来的副本若不匹配，会成为看不见的选中项：退出过滤让用户看到它
    if (this.isSearchActive() && !this.visibleTasks().some((t) => t.selected)) this.clearSearch();
    const selected = this.manager.list.selected;
    logger.info('Store', 'paste task', { newId: selected?.id, fromId, before });
    return true;
  }
  exitContentNavigation(): void {
    if (this.state.editorMode === EditorMode.CONTENT_EDIT) this.transition('Escape');
    if (this.state.editorMode === EditorMode.CONTENT_NAVIGATION) this.transition('Escape');
  }
  transition(trigger: string, ctx?: any): any { const r = this._transition(trigger, ctx); this.changed(); return r; }
  _transition(trigger: string, _ctx?: any): any {
    const result = this.sm.transition(trigger);
    if (!result.success) return result;
    this.contentRevision++;
    const newMode = result.transition!.to;
    const oldMode = result.transition!.from;
    if (newMode === EditorMode.CONTENT_EDIT && !this.contentChange) {
      this.beginContentChange({ kind: 'insert', entry: 'i' });
      this.prepareContentInsertion();
    }
    const hasSelected = this.manager.list.selected !== null;
    this.state.editorMode = newMode;
    this.state.taskState = deriveTaskState(newMode, hasSelected);
    // 让选中任务的 status 与 editorMode 同步，驱动 UI 渲染正确的编辑器形态
    if (hasSelected) {
      this.setTaskStatus(deriveTaskState(newMode, hasSelected));
    }
    if (newMode === EditorMode.CONTENT_NAVIGATION) {
      const task = this.manager.list.selected;
      if (task) {
        let pos = this.contentPosition();
        if (oldMode === EditorMode.CONTENT_EDIT) {
          const line = task.content.split('\n')[pos.line] ?? '';
          pos.column = previousGraphemeOffset(line, pos.column);
        }
        pos = clampPosition(task.content, pos);
        this.manager.updateTaskCursor(task.id, pos.line, pos.column);
        this.syncCursor();
      }
      if (oldMode === EditorMode.CONTENT_EDIT) this.finishContentChange();
    }
    if (newMode !== EditorMode.CONTENT_NAVIGATION) this.state.contentCommand = '';
    if (oldMode === EditorMode.CONTENT_NAVIGATION && newMode === EditorMode.COMMAND) this.contentPreferredColumn = undefined;
    if (trigger === ':' || trigger === '/') {
      this.state.lastlineVisible = true;
      // 触发符写入 lastlineContent：LastLine 输入框据此剥离前缀显示、
      // 并在执行时还原成 :cmd / /term，否则搜索与命令都会因缺前缀而失效
      this.state.lastlineContent = trigger;
    }
    if (trigger === 'Enter' && this.state.lastlineVisible) this.state.lastlineVisible = false;
    if (trigger === 'Escape') {
      if (this.state.lastlineVisible) this.state.lastlineVisible = false;
      if (this.state.lastlineContent?.startsWith('/')) {
        this.state.lastlineContent = '';
        this.keepSelectionVisible();
      }
      // 退出导航/编辑时清理可视选区（changed 由 transition 统一触发）
      if (this.state.visual.active) this.state.visual.active = false;
    }
    return { success: true };
  }
  /** 打开/关闭 help 面板；打开时按调用场景设置范围（配置/内容/日历/命令/常规/全部） */
  toggleHelp(scope: 'normal' | 'all' | 'config-schedule' | 'config-priority' | 'config-tags' | 'content' | 'calendar' | 'command' = 'normal'): void {
    if (this.state.isHelpVisible) {
      this.state.isHelpVisible = false;
    } else {
      this.state.isHelpVisible = true;
      this.state.helpScope = scope;
    }
    this.changed();
  }
  async saveTasks(): Promise<void> {
    try {
      await this.manager.save();
      this.state.dirty = false;
      this.changed();
    } catch (e) {
      logger.error('Store', 'save failed', { error: e });
      this.setFlashMessage(t('flash.saveFailed'));
    }
  }
  updateLastlineContent(content: string): void { this.state.lastlineContent = content; this.changed(); }
  updateCursorPosition(line: number, col: number): void { this.state.cursorPosition = { line, column: col }; this.changed(); }
}

export const store = new Store();
