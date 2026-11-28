import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { ContentNavigationModeHandler } from '../keyboard/content-navigation-mode-handler';
import { ContentEditModeHandler } from '../keyboard/content-edit-mode-handler';
import { Store } from '../state/store';
import { Task } from '../task';
import { TaskList } from '../entities/task-list';
import { EditorMode } from '../editor';
import { positionToOffset } from '../operations/content-buffer';
import { readSystemClipboard, writeSystemClipboard } from '../../utils/clipboard';

vi.mock('../../utils/clipboard', () => ({ readSystemClipboard: vi.fn(() => null), writeSystemClipboard: vi.fn() }));
vi.mock('../../utils/logger', () => ({ logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

let store: Store;
let nav: ContentNavigationModeHandler;
let edit: ContentEditModeHandler;
const current = () => store.manager.list.selected!;
function setup(text: string) {
  const task = new Task(1);
  task.selected = true;
  task.content = text;
  store.manager.list = new TaskList([task]);
  store.transition('i');
}
function key(value: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key: value, cancelable: true, ...options });
  const handler = store.state.editorMode === EditorMode.CONTENT_EDIT ? edit : nav;
  handler.handleKey(event, value, store, false);
  return event;
}
function keys(sequence: string) { for (const value of sequence) key(value); }
function insert(value: string) {
  const task = current();
  const offset = positionToOffset(task.content, { line: task.cursorLine, column: task.cursorColumn });
  store.updateContentInput(task.id, task.content.slice(0, offset) + value + task.content.slice(offset), offset + value.length);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(readSystemClipboard).mockReset().mockReturnValue(null);
  store = new Store();
  nav = new ContentNavigationModeHandler();
  edit = new ContentEditModeHandler();
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); nav.dispose(); });

describe('content buffer keyboard sequences through real Store', () => {
  it('enters NORMAL, then INSERT, then returns one scope at a time', () => {
    setup('hello');
    expect(store.state.editorMode).toBe(EditorMode.CONTENT_NAVIGATION);
    keys('i'); insert('A'); key('Escape');
    expect(current().content).toBe('Ahello');
    expect(store.state.editorMode).toBe(EditorMode.CONTENT_NAVIGATION);
    key('Escape'); expect(store.state.editorMode).toBe(EditorMode.COMMAND);
  });
  it('handles multi-digit counts and explicit line addresses', () => {
    setup(Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'));
    keys('10j'); expect(current().cursorLine).toBe(10);
    keys('12G'); expect(current().cursorLine).toBe(11);
    keys('3gg'); expect(current().cursorLine).toBe(2);
    keys('G'); expect(current().cursorLine).toBe(29);
  });
  it('deletes counted ranges as one change, then redoes the same change', () => {
    setup('one two three four'); keys('d2w');
    expect(current().content).toBe('three four');
    keys('u'); expect(current().content).toBe('one two three four');
    key('r', { ctrlKey: true }); expect(current().content).toBe('three four');
  });
  it('multiplies operator and motion counts', () => {
    setup('a b c d e f g h'); keys('2d3w'); expect(current().content).toBe('g h');
  });
  it('copies the same backward/end/line ranges that delete accepts', () => {
    setup('one two\nthree'); keys('wyb');
    expect(store.getContentClipboard()?.text).toBe('one ');
    keys('yG'); expect(store.getContentClipboard()?.isLine).toBe(true);
    expect(writeSystemClipboard).toHaveBeenCalled();
  });
  it('groups cw deletion and replacement into one undo', () => {
    setup('old value'); keys('cw'); insert('new'); key('Escape');
    expect(current().content).toBe('new value');
    keys('u'); expect(current().content).toBe('old value');
    expect(store.state.editorMode).toBe(EditorMode.CONTENT_NAVIGATION);
    key('r', { ctrlKey: true }); expect(current().content).toBe('new value');
  });
  it('groups opening a line with its input', () => {
    setup('first\nlast'); keys('o'); insert('middle'); key('Escape');
    expect(current().content).toBe('first\nmiddle\nlast');
    keys('u'); expect(current().content).toBe('first\nlast');
  });
  it('changes a whole line without joining its neighbours', () => {
    setup('first\nsecond\nthird'); keys('jcc'); insert('new'); key('Escape');
    expect(current().content).toBe('first\nnew\nthird');
    keys('u'); expect(current().content).toBe('first\nsecond\nthird');
  });
  it('replays semantic changes at the new cursor location', () => {
    setup('old next'); keys('ciw'); insert('new'); key('Escape'); keys('w.');
    expect(current().content).toBe('new new');
    keys('u'); expect(current().content).toBe('new next');
  });
  it('repeats ordinary insertion without replaying raw key events', () => {
    setup('a b'); keys('i'); insert('中文'); key('Escape'); keys('w.');
    expect(current().content).toBe('中文a 中文b');
  });
  it('does not replace the last change when only navigating or yanking', () => {
    setup('abc def'); keys('xwyiw.'); expect(current().content).toBe('bc ef');
  });
  it('does not replay stale changes after a visual edit', () => {
    setup('abc def'); keys('xvdy.');
    expect(current().content).toBe('c def');
    expect(store.state.flashMessage).toBeTruthy();
  });
  it('rejects counted dot without accidentally editing', () => {
    setup('abcd'); keys('x2.'); expect(current().content).toBe('bcd');
    expect(store.state.contentCommand).toBe('');
  });
  it('discards repeat for non-contiguous editing across original text', () => {
    setup('abc def'); keys('xi');
    store.updateContentInput(1, 'bX def!', 7); key('Escape');
    const result = current().content; keys('.'); expect(current().content).toBe(result);
  });
  it('truncates redo when a new edit follows undo', () => {
    setup('abc'); keys('xxu'); keys('i'); insert('Z'); key('Escape');
    key('r', { ctrlKey: true }); expect(current().content).toBe('Zbc');
    keys('u'); expect(current().content).toBe('bc');
  });
  it.each(['d2', 'r', 'g'])('Esc cancels pending %s without exiting', pending => {
    setup('abc'); keys(pending); expect(store.state.contentCommand).toBe(pending);
    key('Escape'); expect(store.state.contentCommand).toBe('');
    expect(store.state.editorMode).toBe(EditorMode.CONTENT_NAVIGATION);
    expect(current().content).toBe('abc');
  });
  it('does not time out a partial command or reinterpret its invalid final key', () => {
    setup('abc'); keys('g'); vi.advanceTimersByTime(2000); keys('x');
    expect(current().content).toBe('abc');
    expect(store.state.contentCommand).toBe('');
  });
  it('selects the current character immediately and includes both endpoints', () => {
    setup('abc'); keys('v'); expect(store.getContentSelection()?.text).toBe('a');
    keys('ly'); expect(store.getContentClipboard()?.text).toBe('ab');
  });
  it('changes a visual range as one transaction', () => {
    setup('abc def'); keys('vlc'); insert('Z'); key('Escape');
    expect(current().content).toBe('Zc def'); keys('u'); expect(current().content).toBe('abc def');
  });
  it('changes selected lines without merging the following line', () => {
    setup('a\nb\nc'); keys('jVc'); insert('X'); key('Escape');
    expect(current().content).toBe('a\nX\nc');
    keys('u'); expect(current().content).toBe('a\nb\nc');
  });
  it('deletes whole lines in line visual mode', () => {
    setup('a\n\nc'); keys('Vjd'); expect(current().content).toBe('c');
    keys('u'); expect(current().content).toBe('a\n\nc');
  });
  it('deletes rectangular display columns across a wide character', () => {
    setup('abc\na中d\nxyz'); keys('l'); key('v', { ctrlKey: true }); keys('jjd');
    expect(current().content).toBe('ac\na d\nxz');
  });
  it('keeps graphemes intact and NORMAL h/l within a line', () => {
    setup('👩🏽‍💻e\u0301\nz'); keys('x'); expect(current().content).toBe('e\u0301\nz');
    keys('ll'); expect(current().cursorLine).toBe(0); expect(current().cursorColumn).toBe(0);
    keys('rx'); expect(current().content).toBe('x\nz');
  });
  it('preserves desired column through short lines', () => {
    setup('abcdef\nx\nabcdef'); keys('4ljj'); expect(current().cursorColumn).toBe(4);
  });
  it('IME cancellation does not leave INSERT', () => {
    setup(''); keys('i'); store.setContentComposing(true);
    const event = key('Escape', { isComposing: true });
    expect(event.defaultPrevented).toBe(false);
    expect(store.state.editorMode).toBe(EditorMode.CONTENT_EDIT);
    store.setContentComposing(false); key('Escape');
    expect(store.state.editorMode).toBe(EditorMode.CONTENT_NAVIGATION);
  });
  it('clamps after shortening content and remembers each task cursor', () => {
    setup('abc\ndef'); const other = new Task(2); other.content = '123';
    store.manager.list = new TaskList([...store.manager.list.items, other]);
    keys('jl'); key('Escape'); store.selectTask(2); store.transition('i');
    keys('l'); key('Escape'); store.selectTask(1); store.transition('i');
    expect(current().cursorLine).toBe(1); expect(current().cursorColumn).toBe(1);
    key('Escape'); store.updateTaskProperty(1, 'content', 'a'); store.transition('i');
    expect(current().cursorLine).toBe(0); expect(current().cursorColumn).toBe(0);
  });
  it('unsupported insert in visual mode does not leave an active selection in INSERT', () => {
    setup('abc'); keys('vi');
    expect(store.state.editorMode).toBe(EditorMode.CONTENT_NAVIGATION);
    expect(store.state.visual.active).toBe(true);
  });
  it('cancels delayed paste after leaving and re-entering the same scope', async () => {
    setup('abc'); let finish!: (text: string) => void;
    vi.mocked(readSystemClipboard).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    keys('p'); key('Escape'); store.transition('i'); finish('X'); await Promise.resolve();
    expect(current().content).toBe('abc');
    expect(store.state.flashMessage).toContain('Paste cancelled');
  });
  it('cancels delayed paste if the cursor moves', async () => {
    setup('abc'); let finish!: (text: string) => void;
    vi.mocked(readSystemClipboard).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    keys('pl'); finish('PASTE'); await Promise.resolve();
    expect(current().content).toBe('abc'); expect(store.state.flashMessage).toContain('Paste cancelled');
  });
  it('replaces a selection and undoes deletion plus paste together', () => {
    setup('abc'); store.copyLine(); keys('vlp');
    const changed = current().content; expect(changed).not.toBe('abc');
    keys('u'); expect(current().content).toBe('abc');
  });
  it('preserves linewise yank when the system clipboard returns that same text', async () => {
    setup('a\nb'); keys('yy');
    vi.mocked(readSystemClipboard).mockReturnValue(Promise.resolve('a\n'));
    keys('p'); await Promise.resolve();
    expect(current().content).toBe('a\na\nb');
  });
  it('preserves empty lines in linewise copy and paste', () => {
    setup('a\n\nb'); keys('2yyp'); expect(current().content).toBe('a\na\n\n\nb');
  });
  it('can copy and paste an entirely empty line', () => {
    setup(''); keys('yyp'); expect(current().content).toBe('\n');
  });
  it('routes viewport commands exclusively to the content adapters', () => {
    setup('abc'); const scroll = vi.fn(); const page = vi.fn();
    nav.setScrollCallback(scroll); nav.setPageScrollCallback(page);
    keys('zzztzb'); key('d', { ctrlKey: true }); key('u', { ctrlKey: true });
    expect(scroll.mock.calls).toEqual([['center'], ['top'], ['bottom']]);
    expect(page.mock.calls).toEqual([[1], [-1]]); expect(current().id).toBe(1);
  });
});
