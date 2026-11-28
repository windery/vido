import { describe, expect, it } from 'vitest';
import { contentScrollTop } from '../content-geometry';

describe('content viewport', () => {
  it('keeps an already visible caret in place and scrolls only the missing context', () => {
    expect(contentScrollTop(100, 400, 2000, 200, 222, 22)).toBe(100);
    expect(contentScrollTop(100, 400, 2000, 480, 502, 22)).toBe(168);
    expect(contentScrollTop(100, 400, 2000, 110, 132, 22)).toBe(44);
  });
  it('positions the caret for zz/zt/zb without selecting another task', () => {
    expect(contentScrollTop(100, 400, 2000, 600, 622, 22, 'center')).toBe(411);
    expect(contentScrollTop(100, 400, 2000, 600, 622, 22, 'top')).toBe(600);
    expect(contentScrollTop(100, 400, 2000, 600, 622, 22, 'bottom')).toBe(222);
  });
  it('clamps at the document edges and limits context in a short viewport', () => {
    expect(contentScrollTop(100, 400, 2000, 0, 22, 22)).toBe(0);
    expect(contentScrollTop(100, 400, 2000, 1980, 2002, 22)).toBe(1600);
    expect(contentScrollTop(0, 80, 500, 75, 97, 22)).toBe(37);
  });
});
