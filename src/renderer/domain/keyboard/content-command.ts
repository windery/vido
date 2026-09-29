import type { ContentMotion, VisualKind } from '../operations/content-buffer';

export type ContentCommand =
  | { kind: 'move'; motion: ContentMotion; count: number; explicitCount: boolean }
  | { kind: 'operator'; operator: 'd' | 'c' | 'y'; motion: ContentMotion; count: number; explicitCount: boolean }
  | { kind: 'insert'; entry: 'i' | 'a' | 'I' | 'A' | 'o' | 'O' }
  | { kind: 'simple'; key: 'x' | 'X' | '~' | 'J'; count: number }
  | { kind: 'replace'; text: string; count: number }
  | { kind: 'visual'; visualKind: VisualKind }
  | { kind: 'paste'; before: boolean }
  | { kind: 'repeat' }
  | { kind: 'undo' | 'redo'; count: number }
  | { kind: 'scroll'; align: 'top' | 'center' | 'bottom' }
  | { kind: 'page'; direction: 1 | -1; count: number }
  | { kind: 'help' | 'exit' };

export type ContentParseResult =
  | { kind: 'pending'; showcmd: string }
  | { kind: 'command'; command: ContentCommand }
  | { kind: 'cancelled' }
  | { kind: 'unsupported'; sequence: string }
  | { kind: 'ignored' };

type Modifiers = { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; isComposing?: boolean };
const motionKeys = new Set(['h', 'j', 'k', 'l', 'w', 'b', 'e', '0', '$', 'gg', 'G']);
const countOf = (digits: string | undefined): number => Math.min(Number(digits || 1), Number.MAX_SAFE_INTEGER);

/** A command lives until completion or explicit cancellation, never a timer. */
export class ContentCommandParser {
  private sequence = '';

  get showcmd(): string { return this.sequence; }
  reset(): void { this.sequence = ''; }

  private command(command: ContentCommand): ContentParseResult {
    this.reset();
    return { kind: 'command', command };
  }

  private unsupported(sequence: string): ContentParseResult {
    this.reset();
    return { kind: 'unsupported', sequence };
  }

  feed(key: string, modifiers: Modifiers = {}): ContentParseResult {
    if (modifiers.isComposing || ['Shift', 'Control', 'Alt', 'Meta'].includes(key)) return { kind: 'ignored' };
    if (key === 'Escape') {
      if (this.sequence) { this.reset(); return { kind: 'cancelled' }; }
      return this.command({ kind: 'exit' });
    }
    if (modifiers.metaKey || modifiers.altKey) {
      return this.sequence ? this.unsupported(this.sequence + key) : { kind: 'ignored' };
    }
    if (modifiers.ctrlKey) {
      const digits = /^[1-9]\d*$/.test(this.sequence) ? this.sequence : '';
      if (this.sequence && !digits) return this.unsupported(this.sequence + `<C-${key}>`);
      const count = countOf(digits);
      if (key.toLowerCase() === 'r') return this.command({ kind: 'redo', count });
      if (key.toLowerCase() === 'd' || key.toLowerCase() === 'u') {
        return this.command({ kind: 'page', direction: key.toLowerCase() === 'd' ? 1 : -1, count });
      }
      if (key.toLowerCase() === 'v' && !digits) return this.command({ kind: 'visual', visualKind: 'block' });
      return this.sequence ? this.unsupported(this.sequence + `<C-${key}>`) : { kind: 'ignored' };
    }

    const replacement = this.sequence.match(/^([1-9]\d*)?r$/);
    if (replacement) {
      if ([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(key)].length === 1 && !/\p{Control}/u.test(key)) {
        return this.command({ kind: 'replace', text: key, count: countOf(replacement[1]) });
      }
      return this.unsupported(this.sequence + key);
    }

    const aliases: Record<string, string> = { ArrowLeft: 'h', ArrowDown: 'j', ArrowUp: 'k', ArrowRight: 'l', Enter: 'j', Home: '0', End: '$' };
    this.sequence += aliases[key] || key;
    const seq = this.sequence;
    if (/^[1-9]\d*$/.test(seq)) return { kind: 'pending', showcmd: seq };

    const op = seq.match(/^([1-9]\d*)?([dcy])([1-9]\d*)?(.*)$/);
    if (op) {
      const [, before, operator, after, suffix] = op;
      if (suffix === '' || suffix === 'g' || suffix === 'i' || suffix === 'a') return { kind: 'pending', showcmd: seq };
      const motion = suffix === operator ? 'line' : suffix;
      if (motionKeys.has(motion) || ['line', 'iw', 'aw'].includes(motion)) {
        return this.command({ kind: 'operator', operator: operator as 'd' | 'c' | 'y', motion: motion as ContentMotion,
          count: Math.min(countOf(before) * countOf(after), Number.MAX_SAFE_INTEGER), explicitCount: !!(before || after) });
      }
      return this.unsupported(seq);
    }

    const match = seq.match(/^([1-9]\d*)?(.*)$/)!;
    const [, digits, suffix] = match;
    const count = countOf(digits);
    if (suffix === 'g' || suffix === 'r' || (!digits && suffix === 'z')) return { kind: 'pending', showcmd: seq };
    if (motionKeys.has(suffix)) return this.command({ kind: 'move', motion: suffix as ContentMotion, count, explicitCount: !!digits });
    if (['x', 'X', '~', 'J'].includes(suffix)) return this.command({ kind: 'simple', key: suffix as 'x' | 'X' | '~' | 'J', count });
    if (suffix === 'u') return this.command({ kind: 'undo', count });
    if (!digits) {
      if (['i', 'a', 'I', 'A', 'o', 'O'].includes(suffix)) return this.command({ kind: 'insert', entry: suffix as 'i' | 'a' | 'I' | 'A' | 'o' | 'O' });
      if (suffix === 'v' || suffix === 'V') return this.command({ kind: 'visual', visualKind: suffix === 'v' ? 'char' : 'line' });
      if (suffix === 'p' || suffix === 'P') return this.command({ kind: 'paste', before: suffix === 'P' });
      if (suffix === '.') return this.command({ kind: 'repeat' });
      if (suffix === '?') return this.command({ kind: 'help' });
      if (['zz', 'zt', 'zb'].includes(suffix)) return this.command({ kind: 'scroll', align: suffix === 'zz' ? 'center' : suffix === 'zt' ? 'top' : 'bottom' });
    }
    return this.unsupported(seq);
  }
}
