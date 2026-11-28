import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import ModeDebug from '../ModeDebug.vue';
import HelpPanel from '../HelpPanel.vue';
import { store } from '../../domain/state/store';
import { EditorMode } from '../../domain/editor';
import { Task } from '../../domain/task';
import { TaskList } from '../../domain/entities/task-list';
import { getTaskDataManager } from '../../composables/task-state-manager';

describe('ModeDebug — 日历状态栏', () => {
  it('打开日历：徽标 CALENDAR、中央显示主要按键（? help 收尾）；年月由日历头部展示，状态栏不重复提示日期', async () => {
    store.closeCalendarView();
    store.openCalendarView();
    const wrapper = mount(ModeDebug);
    await nextTick();

    expect(wrapper.find('.mode-indicator').text()).toBe('CALENDAR');
    // 中央：主要按键提示（与 schedule config 同风格），以 ? help 收尾
    expect(wrapper.find('.status-center').text()).toContain('jkhl move');
    expect(wrapper.find('.status-center').text()).toContain('? help');
    // 右侧：日历视图不显示日期（年月在日历头部正中）
    expect(wrapper.find('.pos').exists()).toBe(false);

    store.closeCalendarView();
    await nextTick();
    expect(wrapper.find('.mode-indicator').text()).toBe('NORMAL');
    wrapper.unmount();
  });
});

describe('ModeDebug — 正文模式与命令回显', () => {
  let wrapper: VueWrapper | undefined;

  beforeEach(async () => {
    getTaskDataManager();
    await flushPromises();
    const first = Object.assign(new Task(17), { title: 'First task' });
    const second = Object.assign(new Task(90), { title: 'Second task', content: 'First line\nA😀e\u0301👩‍💻中' });
    store.manager.list = new TaskList([first, second]);
    Object.assign(store.state, {
      editorMode: EditorMode.COMMAND,
      flashMessage: null,
      contentCommand: '',
      contentComposing: false,
      lastlineContent: '',
      isHelpVisible: false,
      dirty: false,
    });
    store.state.calendarView.visible = false;
    store.selectTask(second.id);
    store.state.editorMode = EditorMode.CONTENT_NAVIGATION;
    store.startContentNavigation();
    store.updateCursorPosition(0, 0);
    wrapper = mount(ModeDebug);
    await nextTick();
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = undefined;
    store.state.editorMode = EditorMode.COMMAND;
    store.state.visual.active = false;
    store.state.flashMessage = null;
    store.setContentCommand('');
    store.setContentComposing(false);
  });

  it('分别显示 NORMAL / INSERT / 三种 VISUAL，并始终指明正文所属的可见任务序号', async () => {
    const modes = [
      { mode: EditorMode.CONTENT_NAVIGATION, active: false, kind: 'char' as const, label: 'NORMAL' },
      { mode: EditorMode.CONTENT_EDIT, active: false, kind: 'char' as const, label: 'INSERT' },
      { mode: EditorMode.CONTENT_NAVIGATION, active: true, kind: 'char' as const, label: 'VISUAL' },
      { mode: EditorMode.CONTENT_NAVIGATION, active: true, kind: 'line' as const, label: 'VISUAL LINE' },
      { mode: EditorMode.CONTENT_NAVIGATION, active: true, kind: 'block' as const, label: 'VISUAL BLOCK' },
    ];
    for (const value of modes) {
      store.state.editorMode = value.mode;
      Object.assign(store.state.visual, { active: value.active, kind: value.kind });
      store.updateCursorPosition(0, 0);
      await nextTick();
      expect(wrapper!.get('.mode-indicator').text()).toBe(value.label);
      expect(wrapper!.get('.content-context').text()).toBe('CONTENT · TASK 2');
    }
  });

  it('筛选后的任务编号与可见列表一致，不暴露内部 ID', async () => {
    store.updateLastlineContent('/Second task');
    await nextTick();
    expect(wrapper!.get('.content-context').text()).toBe('CONTENT · TASK 1');
  });

  it('待完成命令独立显示，错误或保存提示不会覆盖命令', async () => {
    store.setContentCommand('2d3');
    store.state.flashMessage = 'Saved';
    store.updateCursorPosition(0, 0);
    await nextTick();
    expect(wrapper!.get('.show-command').text()).toBe('2d3');
    expect(wrapper!.get('.flash-message').text()).toBe('Saved');
    expect(wrapper!.get('.show-command').attributes('aria-label')).toBe('Pending content command');

    store.setContentCommand('');
    await nextTick();
    expect(wrapper!.get('.show-command').text()).toBe('');
    expect(wrapper!.get('.flash-message').text()).toBe('Saved');
  });

  it('窄窗可单独收起正文提示，关键区域保持独立，错误反馈与日历提示不受影响', async () => {
    store.setContentCommand('d2');
    await nextTick();
    const bar = wrapper!.get('.vim-status-line');
    const center = wrapper!.get('.status-center');
    expect(bar.classes()).toContain('content-status');
    expect(center.classes()).not.toContain('status-feedback');
    // 窄窗只收起 center；模式、作用域、命令和行列都在它之外。
    for (const selector of ['.mode-indicator', '.content-context', '.show-command', '.pos']) {
      expect(center.element.contains(wrapper!.get(selector).element)).toBe(false);
    }

    store.state.flashMessage = 'Unsupported content command';
    store.updateCursorPosition(0, 0);
    await nextTick();
    expect(center.classes()).toContain('status-feedback');
    expect(center.text()).toBe('Unsupported content command');
    expect(wrapper!.get('.show-command').text()).toBe('d2');

    store.state.editorMode = EditorMode.COMMAND;
    store.state.flashMessage = null;
    store.openCalendarView();
    await nextTick();
    expect(bar.classes()).not.toContain('content-status');
    expect(center.text()).toContain('jkhl move');
    store.closeCalendarView();
  });

  it('行列从 1 开始，并把 emoji、组合音标和 ZWJ emoji 各算一个字素', async () => {
    expect(wrapper!.get('.pos').text()).toBe('Ln 1, Col 1');
    store.updateCursorPosition(1, 'A😀e\u0301👩‍💻'.length);
    await nextTick();
    expect(wrapper!.get('.pos').text()).toBe('Ln 2, Col 5');
  });

  it('组合输入指示随状态同步，退出正文后不残留命令区域', async () => {
    store.state.editorMode = EditorMode.CONTENT_EDIT;
    store.setContentComposing(true);
    await nextTick();
    expect(wrapper!.get('.composition-indicator').text()).toBe('IME');
    expect(wrapper!.get('.mode-indicator').text()).toBe('INSERT');

    store.state.editorMode = EditorMode.COMMAND;
    store.setContentComposing(false);
    await nextTick();
    expect(wrapper!.find('.composition-indicator').exists()).toBe(false);
    expect(wrapper!.find('.show-command').exists()).toBe(false);
    expect(wrapper!.find('.content-context').exists()).toBe(false);
  });

  it('正文帮助只展示正文语法，并说明 dot 的支持边界', async () => {
    store.toggleHelp('content');
    const help = mount(HelpPanel, { props: { visible: true } });
    await nextTick();
    const text = help.text();
    for (const expected of ['2d3w', 'iw / aw', 'zz / zt / zb', 'Ctrl-D / Ctrl-U', 'no count prefix', 'visual edits, paste and interrupted insertion']) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('Configure task inline');
    help.unmount();
  });

  it('网格内 Enter 打开当日详情：底栏换成详情键位（j k task · ⏎ open），不再显示网格的 jkhl/1-31/[ ]', async () => {
    store.state.editorMode = EditorMode.COMMAND; // 本组 beforeEach 会把模式设为正文导航
    store.closeCalendarView();
    store.openCalendarView();
    store.openCalendarDayDetail();
    const wrapper = mount(ModeDebug);
    await nextTick();
    const center = wrapper.find('.status-center').text();
    expect(center).toContain('j k task');
    expect(center).toContain('? help');
    expect(center).not.toContain('1-31');
    store.closeCalendarView();
  });
});
