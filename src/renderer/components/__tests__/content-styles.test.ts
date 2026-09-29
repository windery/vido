/**
 * The textarea and its measuring mirror must use the same text geometry.
 * jsdom does not lay out glyphs, so these checks protect the CSS inputs to that
 * geometry; component and native tests cover mode reuse and actual positioning.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, '../TaskContent.vue'), 'utf-8');
const style = source.split('<style scoped>')[1].split('</style>')[0];

function rule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = style.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`样式规则未找到: ${selector}`);
  return Object.fromEntries(match[1].replace(/\/\*[\s\S]*?\*\//g, '').split(';')
    .filter(declaration => declaration.includes(':'))
    .map(declaration => { const index = declaration.indexOf(':'); return [declaration.slice(0, index).trim(), declaration.slice(index + 1).trim()]; }));
}

const shell = rule('.editor-shell');
const editor = rule('.content-editor');
const mirror = rule('.source-mirror');

describe('content source geometry contract', () => {
  it('native input and measuring text share the 13px / 22px monospace grid with Tab 4', () => {
    expect(shell['font-family']).toContain('monospace');
    expect(shell['font-size']).toBe('13px');
    expect(shell['line-height']).toBe('22px');
    expect(shell['tab-size']).toBe('4');
    for (const property of ['font-family', 'font-size', 'line-height', 'tab-size']) {
      // Textarea UA fonts require an explicit override; a div naturally inherits.
      expect(['inherit', shell[property]]).toContain(editor[property]);
      expect([undefined, 'inherit', shell[property]]).toContain(mirror[property]);
    }
  });

  it('the full-width mirror and textarea wrap whitespace and long words identically', () => {
    expect(editor['white-space']).toBe('pre-wrap');
    for (const property of ['width', 'white-space', 'overflow-wrap', 'word-break']) {
      expect(mirror[property]).toBe(editor[property]);
    }
    expect(editor.width).toBe('100%');
    expect(editor.padding).toBe('0');
    expect(editor.border).toBe('none');
    expect(mirror.padding ?? '0').toBe('0');
    expect(mirror.border ?? 'none').toBe('none');
  });

  it('keeps the full source available to the outer viewport without a height cap', () => {
    for (const selector of ['.task-content-area', '.editor-shell', '.content-editor', '.source-mirror']) {
      expect([undefined, 'none']).toContain(rule(selector)['max-height']);
    }
    expect(editor.height).toBe('auto');
    expect(editor['overflow-y']).toBe('hidden');
  });

  it('allows an empty buffer to occupy one source row in every mode', () => {
    expect(source).toContain('rows="1"');
    expect(editor['min-height']).toBeUndefined();
  });
});
