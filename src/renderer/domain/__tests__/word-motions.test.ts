import { describe, it, expect } from 'vitest';
import {
  charClass, wordForwardPos, wordBackwardPos, wordEndPos, copyTextAtCursor,
  moveCursorWordEnd, moveCursorLeft, moveCursorRight, deleteCharAtCursor, deleteCharBeforeCursor,
  replaceCharAtCursor, swapCaseAtCursor,
} from '../operations/task-crud';
import { TaskList } from '../entities/task-list';
import { Task, TaskState } from '../task';

/** 在单行文本上从 col 连续执行 motion，收集落点列 */
function walk(text: string, motion: typeof wordForwardPos, col = 0, max = 20): number[] {
  const out: number[] = [];
  let pos: { line: number; col: number } | null = { line: 0, col };
  for (let i = 0; i < max; i++) {
    pos = motion([text], pos!.line, pos!.col);
    if (!pos) break;
    out.push(pos.col);
  }
  return out;
}

describe('vim 词字符类', () => {
  it('字母数字下划线 / 标点 / 汉字 / 中文标点 / 空白各自成类', () => {
    expect(charClass('a')).toBe(charClass('_'));
    expect(charClass('9')).toBe(charClass('z'));
    expect(charClass('.')).not.toBe(charClass('a'));
    expect(charClass('中')).not.toBe(charClass('a'));
    expect(charClass('，')).not.toBe(charClass('中'));
    expect(charClass(' ')).toBe(0);
  });
});

describe('w / b / e 落点（vim 语义）', () => {
  it('w：foo.bar(baz) 按标点切词', () => {
    //           0123456789012
    expect(walk('foo.bar(baz) x', wordForwardPos)).toEqual([3, 4, 7, 8, 11, 13]);
  });

  it('w：中文句子按标点切词', () => {
    //           0 1 2 3 4 5
    expect(walk('中文句子，下一句', wordForwardPos)).toEqual([4, 5]);
  });

  it('e：停在词的最后一个字符（不是词后空白）；已在词尾则跳到下一个词尾', () => {
    expect(walk('hello world', wordEndPos)).toEqual([4, 10]);
    expect(wordEndPos(['hello world'], 0, 4)).toEqual({ line: 0, col: 10 });
  });

  it('b：回到当前/上一个词首', () => {
    expect(walk('foo.bar baz', wordBackwardPos, 11)).toEqual([8, 4, 3, 0]);
  });

  it('w 跨行：落在下一行第一个词，而不是跳过它', () => {
    expect(wordForwardPos(['ab', 'cd ef'], 0, 0)).toEqual({ line: 1, col: 0 });
  });

  it('w / b 跨行时空行算一个词', () => {
    expect(wordForwardPos(['ab', '', 'cd'], 0, 0)).toEqual({ line: 1, col: 0 });
    expect(wordBackwardPos(['ab', '', 'cd'], 2, 0)).toEqual({ line: 1, col: 0 });
  });
});

describe('y + motion 复制范围', () => {
  const list = (content: string, line: number, col: number) => {
    const t = new Task(1);
    t.content = content;
    t.selected = true;
    t.status = TaskState.CONTENT_NAVIGATION;
    t.cursorLine = line;
    t.cursorColumn = col;
    return new TaskList([t]);
  };

  it('yb / ye / y0 / ygg / yG 都有内容（曾静默无操作）', () => {
    const l = list('first\nfoo.bar baz\nlast', 1, 8);
    expect(copyTextAtCursor(l, 'wordBack')).toBe('foo.bar '.slice(4)); // 'bar '
    expect(copyTextAtCursor(l, 'wordEnd')).toBe('baz');
    expect(copyTextAtCursor(l, 'toStart')).toBe('foo.bar ');
    expect(copyTextAtCursor(l, 'toFirstLine')).toBe('first\nfoo.bar baz');
    expect(copyTextAtCursor(l, 'toLastLine')).toBe('foo.bar baz\nlast');
  });
});

describe('代理对字符（emoji、扩展区汉字）：移动与删除不劈开字符（审查第 1 轮回归）', () => {
  const nav = (content: string, col: number) => {
    const t = new Task(1);
    t.content = content;
    t.selected = true;
    t.status = TaskState.CONTENT_NAVIGATION;
    t.cursorColumn = col;
    return new TaskList([t]);
  };
  const isWellFormed = (s: string) => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);

  it('a😀 b：i → e → x 删掉完整的 😀，保存文本仍是合法 UTF-16', () => {
    let l = nav('a😀 b', 0);
    l = moveCursorWordEnd(l);
    expect(l.selected!.cursorColumn).toBe(1); // 落在 😀 的起点，不是低代理项
    l = deleteCharAtCursor(l);
    expect(l.selected!.content).toBe('a b');
    expect(isWellFormed(l.selected!.content)).toBe(true);
  });

  it('扩展区汉字 𠀀𠀁 是一个词；h/l/X 按整字移动删除', () => {
    expect(wordEndPos(['𠀀𠀁 x'], 0, 0)).toEqual({ line: 0, col: 2 });
    expect(wordForwardPos(['𠀀𠀁 x'], 0, 0)).toEqual({ line: 0, col: 5 });
    let l = nav('a𠀀b', 1);
    l = moveCursorRight(l);
    expect(l.selected!.cursorColumn).toBe(3);
    l = deleteCharBeforeCursor(l);
    expect(l.selected!.content).toBe('ab');
    l = nav('a𠀀b', 3);
    l = moveCursorLeft(l);
    expect(l.selected!.cursorColumn).toBe(1);
  });

  it('光标若停在代理对中间（旧数据）也先归一到字符起点再操作', () => {
    const l = deleteCharAtCursor(nav('a😀b', 2));
    expect(l.selected!.content).toBe('ab');
    expect(isWellFormed(replaceCharAtCursor(nav('a😀b', 2), 'x').selected!.content)).toBe(true);
    expect(isWellFormed(swapCaseAtCursor(nav('😀', 1)).selected!.content)).toBe(true);
  });
});
