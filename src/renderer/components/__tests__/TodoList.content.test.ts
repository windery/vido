import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, defineComponent, nextTick, onMounted, reactive, ref } from 'vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import TodoList from '../TodoList.vue';
import { Task, TaskState } from '../../domain/task';
import { store } from '../../domain/state/store';
import { CommandModeHandler } from '../../domain/keyboard/command-mode-handler';

const shared = vi.hoisted(() => ({ task: null as Task | null, scroll: null as null | ((mode: string) => void), page: null as null | ((dir: 1 | -1) => void) }));
vi.mock('../../composables/use-task-state', () => ({ useTaskState: () => ({
  selectedTask: computed(() => shared.task), filteredTasks: computed(() => shared.task ? [shared.task] : []),
  isSearching: ref(false), lastlineContent: ref(''), taskDataManager: store,
}) }));
vi.mock('../../domain/keyboard/keyboard-manager', () => ({ getKeyboardManager: () => ({
  setScrollCallback: vi.fn(), setPageScrollCallback: vi.fn(),
  setContentScrollCallback: (cb: (mode: string) => void) => { shared.scroll = cb; },
  setContentPageCallback: (cb: (dir: 1 | -1) => void) => { shared.page = cb; },
}) }));
const TaskStub = defineComponent({
  props: ['task'], emits: ['textarea-ref', 'content-geometry', 'content-input', 'cursor-update'],
  setup(props, { emit }) {
    const textarea = ref<HTMLTextAreaElement>();
    onMounted(() => emit('textarea-ref', props.task.id, textarea.value));
    return { textarea };
  },
  template: '<div :data-task-id="task.id"><div class="task-line"></div><textarea ref="textarea" :value="task.content"></textarea></div>',
});
let wrapper: VueWrapper;
const settle = async () => { await nextTick(); await nextTick(); await nextTick(); };
beforeEach(() => {
  const task = new Task(1);
  Object.assign(task, { selected: true, content: 'first\nsecond', cursorLine: 1, cursorColumn: 2, status: TaskState.CONTENT_NAVIGATION });
  shared.task = reactive(task) as Task;
  vi.spyOn(store, 'updateContentCursor').mockImplementation(() => {});
  vi.spyOn(store, 'updateContentInput').mockImplementation(() => {});
  vi.spyOn(store, 'moveContentCursor').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { wrapper?.unmount(); vi.restoreAllMocks(); });
function render() {
  wrapper = mount(TodoList, { attachTo: document.body, global: { stubs: { TaskItem: TaskStub, VimHeader: true, CalendarView: true, EmptyBuffer: true } } });
  return wrapper;
}

describe('TodoList content integration', () => {
  it('restores the task caret with preventScroll focus once; motion/input do not refocus the task', async () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus');
    render(); await settle();
    const ta = wrapper.get('textarea').element as HTMLTextAreaElement;
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(ta.selectionStart).toBe(8);
    expect(document.activeElement).toBe(ta);
    const calls = focus.mock.calls.length;
    shared.task!.cursorColumn = 3;
    await settle();
    expect(ta.selectionStart).toBe(9);
    expect(focus).toHaveBeenCalledTimes(calls);
    shared.task!.status = TaskState.CONTENT_EDITING;
    shared.task!.cursorColumn = 4;
    await settle();
    expect(ta.selectionStart).toBe(10);
    expect(focus).toHaveBeenCalledTimes(calls);
    shared.task!.status = TaskState.SELECTED;
    await settle();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'nearest' });
    expect(document.activeElement).not.toBe(ta);
    const nextTask = vi.spyOn(store, 'selectNext').mockImplementation(() => {});
    const command = new CommandModeHandler();
    const active = document.activeElement;
    command.handleKey(new KeyboardEvent('keydown', { key: 'j', cancelable: true }), 'j', store,
      active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement);
    expect(nextTask).toHaveBeenCalledOnce();
    command.dispose();
  });

  it('ignores editor geometry and stale input events while the task list owns focus', async () => {
    shared.task!.status = TaskState.SELECTED;
    render(); await settle();
    const container = wrapper.get('.vim-content').element as HTMLElement;
    Object.defineProperties(container, { clientHeight: { value: 400 }, scrollHeight: { value: 2400 } });
    container.scrollTop = 100;
    const task = wrapper.findComponent(TaskStub);
    task.vm.$emit('content-geometry', { taskId: 1, top: 1000, bottom: 1022, lineHeight: 22 });
    task.vm.$emit('content-input', 'unexpected', shared.task, 1);
    task.vm.$emit('cursor-update', { target: { selectionStart: 1 } }, shared.task);
    await settle();
    expect(container.scrollTop).toBe(100);
    expect(store.updateContentInput).not.toHaveBeenCalled();
    expect(store.updateContentCursor).not.toHaveBeenCalled();
  });

  it('keeps explicit z alignment through duplicate measurement until the cursor moves', async () => {
    render(); await settle();
    const container = wrapper.get('.vim-content').element as HTMLElement;
    Object.defineProperties(container, { clientHeight: { value: 400 }, scrollHeight: { value: 2400 } });
    const measured = () => wrapper.findComponent(TaskStub).vm.$emit('content-geometry', {
      taskId: 1, top: 1000 - container.scrollTop, bottom: 1022 - container.scrollTop, lineHeight: 22,
    });
    measured();
    shared.scroll?.('top'); expect(container.scrollTop).toBe(1000);
    measured(); expect(container.scrollTop).toBe(1000);
    shared.scroll?.('bottom'); expect(container.scrollTop).toBe(622);
    measured(); expect(container.scrollTop).toBe(622);
    shared.task!.cursorColumn += 1;
    await settle(); measured();
    expect(container.scrollTop).toBe(688);
  });

  it('forwards the insertion offset and uses content geometry for scroll and page commands', async () => {
    render(); await settle();
    const container = wrapper.get('.vim-content').element as HTMLElement;
    Object.defineProperties(container, { clientHeight: { value: 400 }, scrollHeight: { value: 2400 } });
    wrapper.findComponent(TaskStub).vm.$emit('content-geometry', { taskId: 1, top: 1000, bottom: 1022, lineHeight: 22 });
    expect(container.scrollTop).toBe(688);
    shared.scroll?.('center'); expect(container.scrollTop).toBe(811);
    shared.scroll?.('top'); expect(container.scrollTop).toBe(1000);
    shared.page?.(1); expect(store.moveContentCursor).toHaveBeenCalledWith('j', 9);
    shared.task!.status = TaskState.CONTENT_EDITING;
    await settle();
    wrapper.findComponent(TaskStub).vm.$emit('content-input', 'a中b', shared.task, 2);
    expect(store.updateContentInput).toHaveBeenCalledWith(1, 'a中b', 2);
  });
});
