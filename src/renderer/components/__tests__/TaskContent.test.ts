import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import TaskContent from '../TaskContent.vue';
import { Task, TaskState } from '../../domain/task';
import { store } from '../../domain/state/store';
import * as contentBuffer from '../../domain/operations/content-buffer';

function makeTask(overrides: Partial<Task> = {}): Task {
  const task = new Task(1);
  Object.assign(task, { title: 'T', content: 'line1\nline2\nline3', selected: true,
    status: TaskState.CONTENT_NAVIGATION, cursorLine: 0, cursorColumn: 0 }, overrides);
  return task;
}
const wrappers: VueWrapper[] = [];
function mountContent(task: Task) {
  const wrapper = mount(TaskContent, { props: { task } });
  wrappers.push(wrapper);
  return wrapper;
}
const settle = async () => { await nextTick(); await nextTick(); };
beforeEach(() => { vi.spyOn(store, 'getContentSelection').mockReturnValue(null); });
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()); vi.restoreAllMocks(); });

describe('TaskContent source buffer', () => {
  it.each([
    ['Markdown source with blank lines', '# heading\n\n- **source**\n'],
    ['empty source', ''],
    ['blank lines only', '\n\n'],
  ])('keeps one numbered source view through list → NORMAL → INSERT → list: %s', async (_label, content) => {
    const task = makeTask({ content, status: TaskState.SELECTED });
    const wrapper = mountContent(task);
    await settle();
    const textarea = wrapper.get('textarea');
    const ta = textarea.element as HTMLTextAreaElement;
    const mirror = wrapper.get('.source-mirror').element;
    const numbers = content.split('\n').map((_line, index) => String(index + 1));
    const source = mirror.textContent;
    expect(ta.readOnly).toBe(true);
    expect(ta.value).toBe(content);
    expect(wrapper.findAll('.content-gutter span').map(line => line.text())).toEqual(numbers);
    expect(wrapper.find('.block-caret').exists()).toBe(false);
    expect(wrapper.emitted('content-geometry')).toBeUndefined();

    // A stale/native input or select event in task mode cannot enter the editor path.
    ta.value = 'unexpected edit';
    await textarea.trigger('input');
    await textarea.trigger('select');
    expect(ta.value).toBe(content);
    expect(wrapper.emitted('content-input')).toBeUndefined();
    expect(wrapper.emitted('cursor-update')).toBeUndefined();

    for (const status of [TaskState.CONTENT_NAVIGATION, TaskState.CONTENT_EDITING, TaskState.SELECTED]) {
      const geometryBefore = wrapper.emitted('content-geometry')?.length || 0;
      await wrapper.setProps({ task: { ...task, status } });
      await settle();
      expect(wrapper.get('textarea').element).toBe(ta);
      expect(wrapper.get('.source-mirror').element).toBe(mirror);
      expect(mirror.textContent).toBe(source);
      expect(wrapper.findAll('.content-gutter span').map(line => line.text())).toEqual(numbers);
      expect(ta.readOnly).toBe(status !== TaskState.CONTENT_EDITING);
      if (status === TaskState.SELECTED) {
        expect(wrapper.emitted('content-geometry')?.length || 0).toBe(geometryBefore);
        expect(wrapper.find('.block-caret').exists()).toBe(false);
      }
    }
  });

  it('NORMAL is readonly with a block caret; INSERT retains the same source mirror and native caret', async () => {
    const task = makeTask();
    const wrapper = mountContent(task);
    const ta = wrapper.get('textarea').element as HTMLTextAreaElement;
    expect(ta.readOnly).toBe(true);
    expect(wrapper.get('.block-caret').text()).toBe('l');
    const source = wrapper.get('.source-mirror').element.textContent;
    await wrapper.setProps({ task: { ...task, status: TaskState.CONTENT_EDITING } });
    expect(ta.readOnly).toBe(false);
    expect(wrapper.find('.block-caret').exists()).toBe(false);
    expect(wrapper.get('.source-mirror').element.textContent).toBe(source);
  });

  it('mirrors the complete source including text after the caret for identical soft wrap', () => {
    const wrapper = mountContent(makeTask({ cursorLine: 1, cursorColumn: 3 }));
    expect(wrapper.get('.source-mirror').element.textContent).toBe('line1\nline2\nline3');
    expect(wrapper.get('.block-caret').text()).toBe('e');
  });

  it('preserves trailing-space wrapping and creates a line box only for an empty final line', async () => {
    const wrapper = mountContent(makeTask({ content: 'abc   ' }));
    expect(wrapper.get('.source-mirror').element.textContent).toBe('abc   ');
    await wrapper.setProps({ task: makeTask({ content: '', cursorLine: 0 }) });
    await settle();
    expect(wrapper.get('.source-mirror').element.textContent).toBe('\u200b');
    expect(wrapper.get('.block-caret').element.textContent).toBe(' ');
    expect(wrapper.emitted('content-geometry')?.at(-1)?.[0]).toMatchObject({ top: 0, bottom: 22 });
    await wrapper.setProps({ task: makeTask({ content: 'abc\n', cursorLine: 1 }) });
    await settle();
    expect(wrapper.get('.source-mirror').element.textContent).toBe('abc\n\u200b');
    expect(wrapper.emitted('content-geometry')?.at(-1)?.[0]).toMatchObject({ top: 22, bottom: 44 });
  });

  it('renders a whole grapheme at the caret and a visible space on an empty line', async () => {
    const task = makeTask({ content: 'a👩‍💻e\u0301\n', cursorColumn: 1 });
    const wrapper = mountContent(task);
    expect(wrapper.get('.block-caret').text()).toBe('👩‍💻');
    await wrapper.setProps({ task: { ...task, cursorLine: 1, cursorColumn: 0 } });
    expect(wrapper.get('.block-caret').element.textContent).toBe(' ');
  });

  it('shows logical line numbers and follows domain selection including an empty line', async () => {
    vi.mocked(store.getContentSelection).mockReturnValue({ kind: 'line', start: 0, end: 2, text: 'a\n', startLine: 0, endLine: 1,
      spans: [{ start: 0, end: 1, line: 0, startColumn: 0, endColumn: 1 }, { start: 2, end: 2, line: 1, startColumn: 0, endColumn: 0 }] });
    const wrapper = mountContent(makeTask({ content: 'a\n', cursorLine: 1 }));
    await settle();
    expect(wrapper.findAll('.content-gutter span').map(item => item.text())).toEqual(['1', '2']);
    expect(wrapper.get('.content-gutter .current').text()).toBe('2');
    expect(wrapper.findAll('.bm-sel')).toHaveLength(2);
  });

  it('emits source and native insertion offset together; readonly input cannot mutate source', async () => {
    const wrapper = mountContent(makeTask({ status: TaskState.CONTENT_EDITING }));
    const ta = wrapper.get('textarea').element as HTMLTextAreaElement;
    ta.value = 'a中b'; ta.setSelectionRange(2, 2);
    await wrapper.get('textarea').trigger('input');
    expect(wrapper.emitted('content-input')?.[0]).toEqual(['a中b', 2]);
    await wrapper.setProps({ task: makeTask() });
    ta.value = 'unexpected';
    await wrapper.get('textarea').trigger('input');
    expect(ta.value).toBe('line1\nline2\nline3');
    expect(wrapper.emitted('content-input')).toHaveLength(1);
  });

  it('composition owns Escape, commits the final text, then permits normal routing', async () => {
    const compose = vi.spyOn(store, 'setContentComposing');
    const wrapper = mountContent(makeTask({ status: TaskState.CONTENT_EDITING }));
    const element = wrapper.get('textarea');
    await element.trigger('compositionstart');
    await element.trigger('keydown', { key: 'Escape', isComposing: true });
    expect(wrapper.emitted('content-keydown')).toBeUndefined();
    expect(compose).toHaveBeenLastCalledWith(true);
    const ta = element.element as HTMLTextAreaElement;
    ta.value = '中文'; ta.setSelectionRange(2, 2);
    await element.trigger('compositionend');
    expect(wrapper.emitted('content-input')?.[0]).toEqual(['中文', 2]);
    expect(compose).toHaveBeenLastCalledWith(false);
    await element.trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('content-keydown')).toHaveLength(1);
  });

  it('recalculates height for command edits without a native input event', async () => {
    const task = makeTask();
    const wrapper = mountContent(task);
    await settle();
    const ta = wrapper.get('textarea').element as HTMLTextAreaElement;
    Object.defineProperty(ta, 'scrollHeight', { value: 88, configurable: true });
    await wrapper.setProps({ task: { ...task, content: 'a\nb\nc\nd' } });
    await settle();
    expect(ta.style.height).toBe('88px');
    expect(wrapper.emitted('content-geometry')?.at(-1)?.[0]).toMatchObject({ taskId: 1, lineHeight: 22 });
  });

  it('segments a buffer revision once across line measurement and caret motion', async () => {
    const segment = vi.spyOn(contentBuffer, 'graphemeSegments');
    const task = makeTask({ content: Array.from({ length: 100 }, () => 'a👩‍💻e\u0301').join('\n') });
    const wrapper = mountContent(task);
    await settle();
    expect(segment).toHaveBeenCalledTimes(1);
    await wrapper.setProps({ task: { ...task, cursorLine: 50, cursorColumn: 1 } });
    await settle();
    expect(wrapper.get('.block-caret').text()).toBe('👩‍💻');
    expect(segment).toHaveBeenCalledTimes(1);
    await wrapper.setProps({ task: { ...task, content: task.content + '\nx' } });
    await settle();
    expect(segment).toHaveBeenCalledTimes(2);
  });

  it('uses measured wrapped-row positions for caret and logical line numbers', async () => {
    vi.spyOn(document, 'createRange').mockImplementation(() => {
      let start = 0;
      return { setStart: (_node: Node, offset: number) => { start = offset; }, setEnd: () => {},
        getClientRects: () => [{ top: start >= 6 ? 47 : 3, left: 8, width: 8, height: 16 }] } as unknown as Range;
    });
    const wrapper = mountContent(makeTask({ content: 'abcde\nf', cursorLine: 1 }));
    await settle();
    expect(wrapper.get('.block-caret').attributes('style')).toContain('top: 44px');
    expect(wrapper.findAll('.content-gutter span')[1].attributes('style')).toContain('top: 44px');
    expect(wrapper.emitted('content-geometry')?.at(-1)?.[0]).toMatchObject({ top: 44, bottom: 66 });
  });
});
