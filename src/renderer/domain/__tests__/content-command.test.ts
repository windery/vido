import { describe, expect, it } from 'vitest';
import { ContentCommandParser, type ContentParseResult } from '../keyboard/content-command';

function parse(sequence: string): ContentParseResult {
  const parser = new ContentCommandParser();
  let result: ContentParseResult = { kind: 'ignored' };
  for (const key of sequence) result = parser.feed(key);
  return result;
}
describe('content command grammar', () => {
  it.each(['3j', '10j', '120G'])('collects the entire numeric prefix: %s', (keys) => {
    const motion = keys.at(-1)!;
    expect(parse(keys)).toEqual({ kind: 'command', command: { kind: 'move', motion, count: Number(keys.slice(0, -1)), explicitCount: true } });
  });
  it.each([['0', 'move', '0', 1], ['d0', 'operator', '0', 1], ['d10w', 'operator', 'w', 10], ['2d3w', 'operator', 'w', 6], ['3dd', 'operator', 'line', 3], ['2y3y', 'operator', 'line', 6], ['ciw', 'operator', 'iw', 1], ['daw', 'operator', 'aw', 1]])('resolves %s', (keys, kind, motion, count) => {
    expect(parse(String(keys))).toMatchObject({ kind: 'command', command: { kind, motion, count } });
  });
  it('keeps the complete pending command visible until completion', () => {
    const parser = new ContentCommandParser();
    for (const key of '2d3g') parser.feed(key);
    expect(parser.showcmd).toBe('2d3g');
    expect(parser.feed('g')).toMatchObject({ kind: 'command', command: { motion: 'gg', count: 6 } });
    expect(parser.showcmd).toBe('');
  });
  it.each(['d', 'd2', 'g', 'r', '10'])('Esc cancels %s before exiting', (sequence) => {
    const parser = new ContentCommandParser();
    for (const key of sequence) parser.feed(key);
    expect(parser.feed('Escape')).toEqual({ kind: 'cancelled' });
    expect(parser.feed('Escape')).toEqual({ kind: 'command', command: { kind: 'exit' } });
  });
  it('invalid continuation is consumed, never a second edit', () => {
    const parser = new ContentCommandParser();
    parser.feed('d');
    expect(parser.feed('x')).toEqual({ kind: 'unsupported', sequence: 'dx' });
    expect(parser.showcmd).toBe('');
  });
  it.each(['2.', '3p', '2i', '3zz'])('unsupported counted command stays explicit: %s', (sequence) => {
    const parser = new ContentCommandParser();
    const results = [...sequence].map((key) => parser.feed(key));
    expect(results.some((result) => result.kind === 'unsupported')).toBe(true);
  });
  it('replacement accepts one complete grapheme and numeric characters', () => {
    const parser = new ContentCommandParser();
    parser.feed('2'); parser.feed('r');
    expect(parser.feed('👨‍👩‍👧')).toEqual({ kind: 'command', command: { kind: 'replace', count: 2, text: '👨‍👩‍👧' } });
    expect(parse('r0')).toMatchObject({ kind: 'command', command: { kind: 'replace', text: '0' } });
  });
  it('ignores composition and modifier-only events without cancelling a prefix', () => {
    const parser = new ContentCommandParser();
    parser.feed('g');
    expect(parser.feed('Shift')).toEqual({ kind: 'ignored' });
    expect(parser.feed('Process', { isComposing: true })).toEqual({ kind: 'ignored' });
    expect(parser.showcmd).toBe('g');
  });
  it('parses scoped control, visual and viewport commands', () => {
    const parser = new ContentCommandParser();
    expect(parser.feed('v', { ctrlKey: true })).toMatchObject({ command: { kind: 'visual', visualKind: 'block' } });
    expect(parser.feed('r', { ctrlKey: true })).toMatchObject({ command: { kind: 'redo', count: 1 } });
    expect(parser.feed('u', { ctrlKey: true })).toMatchObject({ command: { kind: 'page', direction: -1 } });
    expect(parse('zz')).toMatchObject({ command: { kind: 'scroll', align: 'center' } });
    expect(parse('p')).toMatchObject({ command: { kind: 'paste', before: false } });
    expect(parse('P')).toMatchObject({ command: { kind: 'paste', before: true } });
  });
});
