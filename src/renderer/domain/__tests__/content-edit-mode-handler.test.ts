import { describe, it, expect, vi, afterEach } from 'vitest';
import { ContentEditModeHandler } from '../keyboard/content-edit-mode-handler';

function setup(value: string, caret: number) {
  const ta = document.createElement('textarea');
  ta.value = value;
  document.body.appendChild(ta);
  ta.focus();
  ta.setSelectionRange(caret, caret);
  const tdm = { transition: vi.fn() } as any;
  const ev = new KeyboardEvent('keydown', { key: 'Escape' });
  new ContentEditModeHandler().handleKey(ev, 'Escape', tdm, true);
  return { ta, tdm };
}

describe('ContentEditModeHandler — Esc 回到导航（vim 光标语义）', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('行尾 Esc：光标左移一格落在最后输入的字符上', () => {
    const { ta, tdm } = setup('abc', 3);
    expect(ta.selectionStart).toBe(2);
    expect(tdm.transition).toHaveBeenCalledWith('Escape');
  });

  it('行首 Esc：不动（不跨到上一行）', () => {
    expect(setup('ab\ncd', 3).ta.selectionStart).toBe(3);
    expect(setup('abc', 0).ta.selectionStart).toBe(0);
  });

  it('emoji（代理对）整体回退，不劈开字符', () => {
    const v = 'a😀';
    expect(setup(v, v.length).ta.selectionStart).toBe(1);
  });
});
