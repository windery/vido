/** Pure content coordinates and edits. Offsets are UTF-16; commands use graphemes. */
export interface Position { line: number; column: number }
export type VisualKind = 'char' | 'line' | 'block';
export type ContentMotion = 'h' | 'j' | 'k' | 'l' | 'w' | 'b' | 'e' | '0' | '$' | 'gg' | 'G' | 'iw' | 'aw' | 'line';
export interface Grapheme { segment: string; index: number; end: number }
export interface ContentSpan {
  start: number;
  end: number;
  line: number;
  startColumn: number;
  endColumn: number;
  /** Text retained on deletion when a block intersects only part of a wide cell. */
  replacement?: string;
}
export interface ContentSelection {
  kind: VisualKind;
  start: number;
  end: number;
  text: string;
  spans: ContentSpan[];
  startLine: number;
  endLine: number;
  displayStart?: number;
  displayEnd?: number;
}
export interface ContentEdit { text: string; position: Position }
export const CONTENT_TAB_SIZE = 4;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const graphemeSegments = (text: string): Grapheme[] => Array.from(segmenter.segment(text), ({ segment, index }) => ({ segment, index, end: index + segment.length }));
const boundedCount = (count: number, limit: number): number => Math.max(1, Math.min(Math.floor(count) || 1, Math.max(1, limit)));

export function nextGraphemeOffset(text: string, offset: number): number {
  return graphemeSegments(text).find((part) => part.end > offset)?.end ?? text.length;
}
export function previousGraphemeOffset(text: string, offset: number): number {
  return graphemeSegments(text).filter((part) => part.index < offset).at(-1)?.index ?? 0;
}
function floorBoundary(text: string, offset: number): number {
  if (offset >= text.length) return text.length;
  return graphemeSegments(text).find((part) => part.end > Math.max(0, offset))?.index ?? 0;
}
function lineData(text: string): { lines: string[]; offsets: number[] } {
  const lines = text.split('\n');
  let offset = 0;
  const offsets = lines.map((line) => { const start = offset; offset += line.length + 1; return start; });
  return { lines, offsets };
}
export function clampPosition(text: string, position: Position, insert = false): Position {
  const lines = text.split('\n');
  const line = Math.max(0, Math.min(Math.floor(position.line) || 0, lines.length - 1));
  const value = lines[line];
  const end = insert ? value.length : previousGraphemeOffset(value, value.length);
  return { line, column: floorBoundary(value, Math.max(0, Math.min(position.column || 0, end))) };
}
export function positionToOffset(text: string, position: Position): number {
  const pos = clampPosition(text, position, true);
  return lineData(text).offsets[pos.line] + pos.column;
}
export function offsetToPosition(text: string, offset: number): Position {
  const end = floorBoundary(text, Math.max(0, Math.min(offset, text.length)));
  const before = text.slice(0, end).split('\n');
  return { line: before.length - 1, column: before.at(-1)!.length };
}

/** Terminal cells: CJK/emoji are wide, combining sequences stay one grapheme. */
export function graphemeWidth(segment: string, column = 0): number {
  if (segment === '\t') return CONTENT_TAB_SIZE - column % CONTENT_TAB_SIZE;
  if (/^(?:\p{Mark}|\u200d|\ufe0f)+$/u.test(segment)) return 0;
  if (/\p{Emoji_Presentation}|\p{Regional_Indicator}|\u20e3|\ufe0f/u.test(segment)) return 2;
  const cp = segment.codePointAt(0) || 0;
  return cp >= 0x1100 && (cp <= 0x115f || cp === 0x2329 || cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x20000 && cp <= 0x3fffd)) ? 2 : 1;
}
export function displayColumn(line: string, offset: number): number {
  offset = floorBoundary(line, offset);
  let column = 0;
  for (const part of graphemeSegments(line)) {
    if (part.index >= offset) break;
    column += graphemeWidth(part.segment, column);
  }
  return column;
}
export function columnToOffset(line: string, column: number): number {
  let current = 0;
  for (const part of graphemeSegments(line)) {
    const end = current + graphemeWidth(part.segment, current);
    if (end > column) return part.index;
    current = end;
  }
  return line.length;
}

interface WordToken { start: number; end: number; last: number; blank: boolean }
function wordTokens(text: string): WordToken[] {
  const tokens: WordToken[] = [];
  const { lines, offsets } = lineData(text);
  for (let n = 0; n < lines.length; n++) {
    const parts = graphemeSegments(lines[n]);
    if (!parts.length) { tokens.push({ start: offsets[n], end: offsets[n], last: offsets[n], blank: true }); continue; }
    let category = '';
    for (const part of parts) {
      const kind = /^\s+$/u.test(part.segment) ? 'space' : /^[\p{L}\p{N}_]/u.test(part.segment) ? 'keyword' : 'punctuation';
      if (kind === 'space') { category = ''; continue; }
      const start = offsets[n] + part.index;
      const end = offsets[n] + part.end;
      if (kind === category) { tokens[tokens.length - 1].end = end; tokens[tokens.length - 1].last = start; }
      else tokens.push({ start, end, last: start, blank: false });
      category = kind;
    }
  }
  return tokens;
}
function wordMotion(text: string, offset: number, motion: 'w' | 'b' | 'e', count: number): number {
  const tokens = wordTokens(text);
  const amount = boundedCount(count, tokens.length + 1);
  if (motion === 'b') {
    const before = tokens.filter((token) => token.start < offset);
    return before[Math.max(0, before.length - amount)]?.start ?? 0;
  }
  const remaining = tokens.filter((token) => motion === 'w' ? token.start > offset : !token.blank && token.last > offset);
  const target = remaining[amount - 1];
  return target ? motion === 'w' ? target.start : target.last : previousGraphemeOffset(text, text.length);
}
export function resolveMotion(text: string, position: Position, motion: ContentMotion, count = 1, preferredColumn?: number, explicitCount = false): { position: Position; preferredColumn: number } {
  const pos = clampPosition(text, position);
  const { lines, offsets } = lineData(text);
  const parts = graphemeSegments(lines[pos.line]);
  const index = Math.max(0, parts.findIndex((part) => part.index === pos.column));
  const goal = preferredColumn ?? displayColumn(lines[pos.line], pos.column);
  let target = { ...pos };
  if (motion === 'j' || motion === 'k') {
    target.line = Math.max(0, Math.min(pos.line + (motion === 'j' ? 1 : -1) * boundedCount(count, lines.length), lines.length - 1));
    target.column = columnToOffset(lines[target.line], goal);
  } else if (motion === 'h' || motion === 'l') {
    target.column = parts[Math.max(0, Math.min(index + (motion === 'l' ? 1 : -1) * boundedCount(count, parts.length), parts.length - 1))]?.index ?? 0;
  } else if (motion === '0') target.column = 0;
  else if (motion === '$') {
    target.line = Math.min(pos.line + boundedCount(count, lines.length) - 1, lines.length - 1);
    target.column = previousGraphemeOffset(lines[target.line], lines[target.line].length);
  } else if (motion === 'gg' || motion === 'G') {
    target.line = explicitCount ? Math.min(boundedCount(count, lines.length) - 1, lines.length - 1) : motion === 'gg' ? 0 : lines.length - 1;
    target.column = lines[target.line].search(/\S/u);
    if (target.column < 0) target.column = 0;
  } else if (motion === 'w' || motion === 'b' || motion === 'e') {
    target = offsetToPosition(text, wordMotion(text, offsets[pos.line] + pos.column, motion, count));
  }
  target = clampPosition(text, target);
  return { position: target, preferredColumn: motion === 'j' || motion === 'k' ? goal : displayColumn(lines[target.line], target.column) };
}

function charSelection(text: string, start: number, end: number): ContentSelection {
  start = floorBoundary(text, Math.min(start, text.length));
  end = Math.max(start, Math.min(end, text.length));
  if (floorBoundary(text, end) !== end) end = nextGraphemeOffset(text, end);
  const { lines, offsets } = lineData(text);
  const startPos = offsetToPosition(text, start), endPos = offsetToPosition(text, end);
  const spans: ContentSpan[] = [];
  for (let line = startPos.line; line <= endPos.line; line++) {
    const from = Math.max(start, offsets[line]), to = Math.min(end, offsets[line] + lines[line].length);
    if (to >= from && (from < end || start === end)) spans.push({ start: from, end: to, line, startColumn: from - offsets[line], endColumn: to - offsets[line] });
  }
  return { kind: 'char', start, end, text: text.slice(start, end), spans, startLine: startPos.line, endLine: endPos.line };
}
function lineSelection(text: string, first: number, last: number): ContentSelection {
  const { lines, offsets } = lineData(text);
  first = Math.max(0, Math.min(first, lines.length - 1));
  last = Math.max(first, Math.min(last, lines.length - 1));
  return { kind: 'line', start: offsets[first], end: last + 1 < lines.length ? offsets[last + 1] : text.length,
    text: lines.slice(first, last + 1).join('\n') + '\n', startLine: first, endLine: last,
    spans: lines.slice(first, last + 1).map((line, n) => ({ start: offsets[first + n], end: offsets[first + n] + line.length, line: first + n, startColumn: 0, endColumn: line.length })) };
}
function objectRange(text: string, offset: number, motion: 'iw' | 'aw', count: number): ContentSelection {
  if (motion === 'iw') {
    const runs: { start: number; end: number; kind: string }[] = [];
    for (const part of graphemeSegments(text)) {
      const kind = /^\s+$/u.test(part.segment) ? 'space' : /^[\p{L}\p{N}_]/u.test(part.segment) ? 'keyword' : 'punctuation';
      if (runs.at(-1)?.kind === kind) runs[runs.length - 1].end = part.end;
      else runs.push({ start: part.index, end: part.end, kind });
    }
    const index = runs.findIndex((run) => run.end > offset);
    if (index < 0) return charSelection(text, offset, offset);
    return charSelection(text, runs[index].start, runs[Math.min(index + boundedCount(count, runs.length) - 1, runs.length - 1)].end);
  }
  const tokens = wordTokens(text).filter((token) => !token.blank);
  const tokenIndex = tokens.findIndex((token) => token.end > offset);
  if (tokenIndex < 0) return charSelection(text, offset, offset);
  const token = tokens[tokenIndex];
  let start = token.start, end = tokens[Math.min(tokenIndex + boundedCount(count, tokens.length) - 1, tokens.length - 1)].end;
  if (offset < token.start) {
    start = offset;
    while (start > 0 && /[ \t]/u.test(text[start - 1])) start--;
  }
  if (motion === 'aw' && offset >= token.start) {
    const before = end;
    while (end < text.length && /[ \t]/u.test(text[end])) end++;
    if (end === before) while (start > 0 && /[ \t]/u.test(text[start - 1])) start--;
  }
  return charSelection(text, start, end);
}
export function resolveOperatorRange(text: string, position: Position, motion: ContentMotion, count = 1, operator: 'd' | 'c' | 'y' = 'd', explicitCount = false): ContentSelection {
  const pos = clampPosition(text, position), start = positionToOffset(text, pos);
  const { lines, offsets } = lineData(text);
  if (motion === 'iw' || motion === 'aw') return objectRange(text, start, motion, count);
  if (motion === 'line') return lineSelection(text, pos.line, pos.line + boundedCount(count, lines.length) - 1);
  if (['j', 'k', 'gg', 'G'].includes(motion)) {
    const end = resolveMotion(text, pos, motion, count, undefined, explicitCount).position;
    return lineSelection(text, Math.min(pos.line, end.line), Math.max(pos.line, end.line));
  }
  if (motion === 'l') {
    const parts = graphemeSegments(lines[pos.line]).filter((part) => part.index >= pos.column);
    const last = parts[Math.min(boundedCount(count, parts.length) - 1, parts.length - 1)];
    return charSelection(text, start, last ? offsets[pos.line] + last.end : start);
  }
  if (operator === 'c' && motion === 'w' && /\S/u.test(lines[pos.line].slice(pos.column, nextGraphemeOffset(lines[pos.line], pos.column)))) {
    const tokens = wordTokens(text).filter((token) => !token.blank);
    const n = tokens.findIndex((token) => token.end > start);
    const token = tokens[Math.min(n + boundedCount(count, tokens.length) - 1, tokens.length - 1)];
    return charSelection(text, start, token?.end ?? start);
  }
  let destination = resolveMotion(text, pos, motion, count, undefined, explicitCount).position;
  let end = positionToOffset(text, destination);
  if (motion === '$') end = offsets[destination.line] + lines[destination.line].length;
  if (motion === 'e') end = nextGraphemeOffset(text, end);
  if (motion === 'w') {
    const tokens = wordTokens(text).filter((token) => token.start > start);
    const target = tokens[Math.min(boundedCount(count, tokens.length + 1) - 1, tokens.length)];
    end = target?.start ?? text.length;
    destination = offsetToPosition(text, end);
    // Operator-w at the final word of a line stops before that newline.
    if (target && destination.line > pos.line && !lines[destination.line].slice(0, destination.column).trim()) {
      const prior = destination.line - 1;
      if (!lines[prior].length && pos.column <= Math.max(0, lines[pos.line].search(/\S/u))) {
        return lineSelection(text, pos.line, prior);
      }
      end = offsets[prior] + lines[prior].length;
    } else if (end <= start) end = text.length;
  }
  return charSelection(text, Math.min(start, end), Math.max(start, end));
}
export function resolveVisualRange(text: string, anchor: Position, cursor: Position, kind: VisualKind): ContentSelection {
  const a = clampPosition(text, anchor), b = clampPosition(text, cursor);
  if (kind === 'line') return lineSelection(text, Math.min(a.line, b.line), Math.max(a.line, b.line));
  const first = Math.min(positionToOffset(text, a), positionToOffset(text, b));
  const last = Math.max(positionToOffset(text, a), positionToOffset(text, b));
  if (kind === 'char') return charSelection(text, first, nextGraphemeOffset(text, last));
  const { lines, offsets } = lineData(text);
  const aCol = displayColumn(lines[a.line], a.column), bCol = displayColumn(lines[b.line], b.column);
  const widthAt = (p: Position): number => graphemeWidth(graphemeSegments(lines[p.line]).find((g) => g.index === p.column)?.segment || ' ', displayColumn(lines[p.line], p.column));
  const left = Math.min(aCol, bCol), right = Math.max(aCol + widthAt(a), bCol + widthAt(b));
  const startLine = Math.min(a.line, b.line), endLine = Math.max(a.line, b.line);
  const spans: ContentSpan[] = [], selected: string[] = [];
  for (let line = startLine; line <= endLine; line++) {
    let column = 0, from = lines[line].length, to = from, prefix = '', suffix = '', value = '';
    for (const part of graphemeSegments(lines[line])) {
      const width = graphemeWidth(part.segment, column), edge = column + width;
      if (edge > left && column < right) {
        from = Math.min(from, part.index); to = part.end;
        const keptBefore = Math.max(0, left - column), keptAfter = Math.max(0, edge - right);
        prefix += ' '.repeat(keptBefore); suffix += ' '.repeat(keptAfter);
        value += keptBefore || keptAfter || part.segment === '\t' ? ' '.repeat(width - keptBefore - keptAfter) : part.segment;
      }
      column = edge;
    }
    spans.push({ start: offsets[line] + from, end: offsets[line] + to, line, startColumn: from, endColumn: to, replacement: prefix + suffix });
    selected.push(value);
  }
  return { kind: 'block', start: spans[0].start, end: spans.at(-1)!.end, text: selected.join('\n'), spans, startLine, endLine, displayStart: left, displayEnd: right };
}
export function deleteRange(text: string, selection: ContentSelection): ContentEdit {
  let result = text;
  if (selection.kind === 'block') {
    for (const span of [...selection.spans].reverse()) result = result.slice(0, span.start) + (span.replacement || '') + result.slice(span.end);
    return { text: result, position: clampPosition(result, { line: selection.startLine, column: columnToOffset(result.split('\n')[selection.startLine] || '', selection.displayStart || 0) }, true) };
  }
  let start = selection.start;
  if (selection.kind === 'line' && selection.endLine === text.split('\n').length - 1 && start > 0) start--;
  result = text.slice(0, start) + text.slice(selection.end);
  return { text: result, position: selection.kind === 'line'
    ? clampPosition(result, { line: selection.startLine, column: 0 }, true)
    : clampPosition(result, offsetToPosition(result, Math.min(start, result.length)), true) };
}
export function replaceRange(text: string, selection: ContentSelection, replacement: string): ContentEdit {
  if (selection.kind === 'line') {
    const lines = text.split('\n');
    const inserted = replacement ? replacement.replace(/\n$/, '').split('\n') : [];
    lines.splice(selection.startLine, selection.endLine - selection.startLine + 1, ...inserted);
    const result = lines.join('\n');
    const line = selection.startLine + Math.max(0, inserted.length - 1);
    return { text: result, position: clampPosition(result, { line, column: inserted.at(-1)?.length ?? 0 }, true) };
  }
  if (selection.kind === 'block') {
    const deleted = deleteRange(text, selection);
    const offset = positionToOffset(deleted.text, deleted.position);
    const result = deleted.text.slice(0, offset) + replacement + deleted.text.slice(offset);
    return { text: result, position: clampPosition(result, offsetToPosition(result, offset + replacement.length), true) };
  }
  const result = text.slice(0, selection.start) + replacement + text.slice(selection.end);
  return { text: result, position: clampPosition(result, offsetToPosition(result, selection.start + replacement.length), true) };
}
export function applySimpleEdit(text: string, position: Position, key: 'x' | 'X' | '~' | 'J' | 'r', count = 1, replacement = ''): ContentEdit {
  const pos = clampPosition(text, position), { lines, offsets } = lineData(text);
  const parts = graphemeSegments(lines[pos.line]);
  const index = Math.max(0, parts.findIndex((part) => part.index === pos.column));
  const amount = boundedCount(count, Math.max(parts.length, lines.length));
  if (key === 'J') {
    const last = Math.min(pos.line + Math.max(2, amount) - 1, lines.length - 1);
    if (last === pos.line) return { text, position: pos };
    const joinColumn = lines[pos.line].length;
    const combined = lines.slice(pos.line, last + 1).reduce((left, right, n) => n === 0 ? right : left + (left && !/\s$/u.test(left) && right.trim() && !/^\s*\)/u.test(right) ? ' ' : '') + right.trimStart(), '');
    lines.splice(pos.line, last - pos.line + 1, combined);
    const result = lines.join('\n');
    return { text: result, position: clampPosition(result, { line: pos.line, column: joinColumn }) };
  }
  if (!parts.length) return { text, position: pos };
  if (key === 'X') {
    const start = parts[Math.max(0, index - amount)].index + offsets[pos.line];
    const result = deleteRange(text, charSelection(text, start, offsets[pos.line] + pos.column));
    return { ...result, position: clampPosition(result.text, result.position) };
  }
  const selected = parts.slice(index, index + amount);
  const start = offsets[pos.line] + pos.column, end = offsets[pos.line] + selected.at(-1)!.end;
  if (key === 'x') {
    const result = deleteRange(text, charSelection(text, start, end));
    return { ...result, position: clampPosition(result.text, result.position) };
  }
  if (key === 'r' && (count > parts.length - index || !replacement)) return { text, position: pos };
  const inserted = key === 'r' ? replacement.repeat(selected.length) : selected.map((p) => p.segment === p.segment.toUpperCase() ? p.segment.toLowerCase() : p.segment.toUpperCase()).join('');
  const result = text.slice(0, start) + inserted + text.slice(end);
  const cursor = key === 'r' ? previousGraphemeOffset(result, start + inserted.length) : start + inserted.length;
  return { text: result, position: clampPosition(result, offsetToPosition(result, cursor)) };
}
