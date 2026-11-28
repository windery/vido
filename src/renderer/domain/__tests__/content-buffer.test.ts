import { describe, expect, it } from 'vitest';
import { applySimpleEdit, clampPosition, columnToOffset, deleteRange, displayColumn, graphemeSegments,
  nextGraphemeOffset, offsetToPosition, positionToOffset, previousGraphemeOffset, resolveMotion,
  resolveOperatorRange, resolveVisualRange, replaceRange, type ContentMotion, type Position } from '../operations/content-buffer';

const p = (line = 0, column = 0): Position => ({ line, column });
const move = (text: string, column: number, motion: ContentMotion, count = 1) => resolveMotion(text, p(0, column), motion, count).position;
const range = (text: string, column: number, motion: ContentMotion, count = 1, operator: 'd' | 'c' | 'y' = 'd') => resolveOperatorRange(text, p(0, column), motion, count, operator);

describe('content coordinates', () => {
  it('keeps emoji and combining sequences intact', () => {
    const text = 'a👨‍👩‍👧e\u0301中';
    expect(graphemeSegments(text).map((g) => g.segment)).toEqual(['a', '👨‍👩‍👧', 'e\u0301', '中']);
    expect(nextGraphemeOffset(text, 1)).toBe(9);
    expect(previousGraphemeOffset(text, 9)).toBe(1);
    expect(clampPosition(text, p(0, 4))).toEqual(p(0, 1));
  });
  it('separates NORMAL character positions from INSERT end positions', () => {
    expect(clampPosition('中文', p(0, 2))).toEqual(p(0, 1));
    expect(clampPosition('中文', p(0, 2), true)).toEqual(p(0, 2));
    expect(clampPosition('', p(5, 9))).toEqual(p());
    expect(offsetToPosition('a\n中🙂', 3)).toEqual(p(1, 1));
    expect(positionToOffset('a\n中🙂', p(1, 1))).toBe(3);
  });
  it('maps tab stops, CJK and emoji to screen columns', () => {
    const line = 'a\t中🙂b';
    expect(displayColumn(line, 2)).toBe(4);
    expect(displayColumn(line, 5)).toBe(8);
    expect(columnToOffset(line, 5)).toBe(2);
    expect(columnToOffset(line, 7)).toBe(3);
    expect(displayColumn('©❤️', 1)).toBe(1);
    expect(displayColumn('©❤️', 3)).toBe(3);
  });
});

describe('content motions and operator ranges', () => {
  it('moves h/l by grapheme without crossing lines', () => {
    expect(move('a🙂b\nx', 1, 'l')).toEqual(p(0, 3));
    expect(move('a🙂b\nx', 3, 'l', 10)).toEqual(p(0, 3));
    expect(resolveMotion('a\nb', p(1, 0), 'h').position).toEqual(p(1, 0));
  });
  it('retains the desired display column through short lines', () => {
    const text = '12345\nx\nabcde';
    const down = resolveMotion(text, p(0, 4), 'j');
    expect(down).toEqual({ position: p(1, 0), preferredColumn: 4 });
    expect(resolveMotion(text, down.position, 'j', 1, down.preferredColumn).position).toEqual(p(2, 4));
  });
  it('uses explicit counts as gg/G addresses and clamps large counts', () => {
    const text = 'a\nb\nc';
    expect(resolveMotion(text, p(), 'G').position).toEqual(p(2, 0));
    expect(resolveMotion(text, p(), 'G', 2, undefined, true).position).toEqual(p(1, 0));
    expect(resolveMotion(text, p(), 'j', Number.MAX_SAFE_INTEGER).position).toEqual(p(2, 0));
  });
  it('distinguishes keyword runs, punctuation and whitespace', () => {
    const text = 'foo.bar 中文_2!';
    expect(move(text, 0, 'w')).toEqual(p(0, 3));
    expect(move(text, 3, 'w')).toEqual(p(0, 4));
    expect(move(text, 4, 'b')).toEqual(p(0, 3));
    expect(move(text, 0, 'e')).toEqual(p(0, 2));
    expect(move(text, 2, 'e')).toEqual(p(0, 3));
    expect(move(text, 8, 'e')).toEqual(p(0, 11));
  });
  it('w and b stop at empty lines while e skips them', () => {
    const text = 'one\n\ntwo';
    expect(resolveMotion(text, p(), 'w').position).toEqual(p(1, 0));
    expect(resolveMotion(text, p(2), 'b').position).toEqual(p(1, 0));
    expect(resolveMotion(text, p(0, 2), 'e').position).toEqual(p(2, 2));
  });
  it('cw preserves whitespace while dw includes it', () => {
    expect(range('one two three', 0, 'w', 1, 'c').text).toBe('one');
    expect(range('one two three', 0, 'w').text).toBe('one ');
    expect(range('one two three', 0, 'w', 2).text).toBe('one two ');
    expect(range('one two three', 0, 'w', 2, 'c').text).toBe('one two');
    expect(range('one', 2, 'w', 1, 'c').text).toBe('e');
  });
  it('dw at line end does not delete the newline or omit the final character', () => {
    expect(range('one\ntwo', 0, 'w').text).toBe('one');
    expect(range('one', 0, 'w').text).toBe('one');
    expect(range('one two', 4, 'w').text).toBe('two');
    expect(range('one two\nthree four', 0, 'w', 3).text).toBe('one two\nthree ');
  });
  it('operator-l includes the last character even though NORMAL l cannot move past it', () => {
    expect(range('a\nb', 0, 'l').text).toBe('a');
    expect(range('🙂\nb', 0, 'l').text).toBe('🙂');
    expect(range('a🙂\nb', 0, 'l', 8).text).toBe('a🙂');
  });
  it('dollar on an empty line does not delete its newline', () => {
    const text = '\ntwo';
    expect(range(text, 0, '$').text).toBe('');
    expect(deleteRange(text, range(text, 0, '$')).text).toBe(text);
    expect(resolveOperatorRange('one\n\nlast', p(), '$', 2).text).toBe('one\n');
  });
  it('operator-w consumes empty line words and applies the exclusive-linewise rule', () => {
    expect(deleteRange('\ntwo', range('\ntwo', 0, 'w')).text).toBe('two');
    expect(range('\n  two', 0, 'w').kind).toBe('line');
    expect(deleteRange('\n  two', range('\n  two', 0, 'w')).text).toBe('  two');
    expect(deleteRange('one\n\ntwo', range('one\n\ntwo', 0, 'w', 2)).text).toBe('two');
    expect(deleteRange('one\n\ntwo', range('one\n\ntwo', 1, 'w', 2)).text).toBe('o\ntwo');
  });
  it('operator-e crosses lines while including the destination word end', () => {
    expect(deleteRange('one\ntwo', range('one\ntwo', 2, 'e')).text).toBe('on');
  });
  it.each(['d', 'c', 'y'] as const)('%s uses the same inclusive/exclusive bounds', (operator) => {
    expect(range('one two', 0, 'e', 1, operator).text).toBe('one');
    expect(range('one two', 4, 'b', 1, operator).text).toBe('one ');
    expect(range('one two', 4, '0', 1, operator).text).toBe('one ');
    expect(range('one two', 4, '$', 1, operator).text).toBe('two');
  });
  it('inner word counts whitespace runs; around word prefers trailing whitespace', () => {
    expect(range('one  two', 1, 'iw').text).toBe('one');
    expect(range('one  two', 1, 'iw', 2).text).toBe('one  ');
    expect(range('one  two', 3, 'iw').text).toBe('  ');
    expect(range('one  two', 1, 'aw').text).toBe('one  ');
    expect(range('one  two', 6, 'aw').text).toBe('  two');
    expect(range('one  two three', 1, 'aw', 2).text).toBe('one  two ');
    expect(range('one  two three', 4, 'aw').text).toBe('  two');
    expect(range('one  ', 3, 'aw').text).toBe('');
  });
  it('change ranges retain a valid insertion point at the end of remaining text', () => {
    const selected = range('new next', 4, 'iw', 1, 'c');
    expect(deleteRange('new next', selected)).toEqual({ text: 'new ', position: p(0, 4) });
  });
  it('line deletion removes the correct newline including trailing empty lines', () => {
    const last = resolveOperatorRange('a\nb', p(1), 'line');
    expect(deleteRange('a\nb', last)).toEqual({ text: 'a', position: p() });
    expect(deleteRange('a\nb\n', resolveOperatorRange('a\nb\n', p(1), 'line')).text).toBe('a\n');
    expect(deleteRange('a\nb', resolveOperatorRange('a\nb', p(), 'line', 9)).text).toBe('');
  });
});

describe('shared visual ranges and edits', () => {
  it('a character selection includes both complete endpoint graphemes', () => {
    const text = 'a👨‍👩‍👧b';
    const selection = resolveVisualRange(text, p(0, 1), p(0, 1), 'char');
    expect(selection.text).toBe('👨‍👩‍👧');
    expect(deleteRange(text, selection).text).toBe('ab');
    expect(resolveVisualRange(text, p(0, 9), p(0, 1), 'char').text).toBe('👨‍👩‍👧b');
  });
  it('selecting an empty line newline does not highlight the next line', () => {
    const text = '\nabc';
    const selection = resolveVisualRange(text, p(), p(), 'char');
    expect(selection.text).toBe('\n');
    expect(selection.spans).toEqual([{ start: 0, end: 0, line: 0, startColumn: 0, endColumn: 0 }]);
    expect(deleteRange(text, selection).text).toBe('abc');
    expect(resolveVisualRange('', p(), p(), 'char').spans).toHaveLength(1);
  });
  it('line selections include empty lines and provide a renderable empty span', () => {
    const selection = resolveVisualRange('a\n\nb', p(1), p(1), 'line');
    expect(selection.text).toBe('\n');
    expect(selection.spans).toMatchObject([{ line: 1, startColumn: 0, endColumn: 0 }]);
    expect(deleteRange('a\n\nb', selection).text).toBe('a\nb');
  });
  it.each([['X', 'a\nX\nc'], ['X\n', 'a\nX\nc'], ['X\nY\n', 'a\nX\nY\nc'], ['', 'a\nc'], ['\n', 'a\n\nc']])('line replacement preserves adjacent line boundaries: %j', (replacement, expected) => {
    const text = 'a\nb\nc';
    expect(replaceRange(text, resolveVisualRange(text, p(1), p(1), 'line'), replacement).text).toBe(expected);
  });
  it.each([['abc\na中d\nxyz', 'ac\na d\nxz'], ['abc\na\td\nxyz', 'ac\na  d\nxz']])('partial block cells retain unselected width: %s', (text, expected) => {
    const selection = resolveVisualRange(text, p(0, 1), p(2, 1), 'block');
    expect(selection.displayStart).toBe(1);
    expect(selection.displayEnd).toBe(2);
    expect(deleteRange(text, selection).text).toBe(expected);
  });
  it('block selections do not pad or delete short rows', () => {
    const text = 'abc\n\nxyz';
    const selection = resolveVisualRange(text, p(0, 1), p(2, 2), 'block');
    expect(selection.spans[1]).toMatchObject({ startColumn: 0, endColumn: 0 });
    expect(deleteRange(text, selection).text).toBe('a\n\nx');
  });
  it('simple edits never split characters or delete line breaks', () => {
    expect(applySimpleEdit('a🙂b\nc', p(0, 1), 'x').text).toBe('ab\nc');
    expect(applySimpleEdit('ab\nc', p(0, 1), 'x', 8).text).toBe('a\nc');
    expect(applySimpleEdit('a🙂b', p(0, 3), 'X').text).toBe('ab');
    expect(applySimpleEdit('abc', p(), 'r', 2, '🙂').text).toBe('🙂🙂c');
    expect(applySimpleEdit('abc', p(0, 2), 'r', 2, 'x').text).toBe('abc');
  });
  it('joins counted logical lines and leaves a valid cursor', () => {
    expect(applySimpleEdit('a\n  b\nc', p(), 'J', 3)).toEqual({ text: 'a b c', position: p(0, 1) });
    expect(applySimpleEdit('a', p(), 'J')).toEqual({ text: 'a', position: p() });
  });
});
