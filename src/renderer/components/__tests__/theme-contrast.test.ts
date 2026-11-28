/**
 * 主题对比度契约：信息类文字令牌在深/浅两套主题下对背景的对比度 ≥ 4.5:1（CLAUDE.md「4.5:1 contrast ratio minimum」）。
 * jsdom 不算样式，直接解析 style.css 的 :root 与 [data-theme='light'] 令牌。
 * 浅色主题曾把日程「Today」写死成深色主题的柔绿（约 2:1，几乎看不清）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(__dirname, '../../style.css'), 'utf-8');

function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`主题块未找到: ${selector}`);
  const body = css.slice(start, css.indexOf('\n}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const dark = tokens(':root');
const light = { ...dark, ...tokens("[data-theme='light']") };

function hex(theme: Record<string, string>, name: string): string {
  let v = theme[name];
  for (let i = 0; v?.startsWith('var(') && i < 5; i++) v = theme[v.slice(4, -1).trim()];
  if (!v || !/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`${name} 不是 6 位 hex：${v}（请改成 hex 或从本测试排除）`);
  return v;
}

function luminance(h: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_TOKENS = ['--text', '--text-muted', '--text-dim', '--accent-text', '--p1', '--p2', '--p3', '--tag', '--flag', '--schedule', '--sch-today', '--sch-overdue', '--sch-upcoming'];
const BACKGROUNDS = ['--bg', '--bg-content'];

describe('主题对比度 ≥ 4.5:1', () => {
  for (const [name, theme] of [['dark', dark], ['light', light]] as const) {
    it(`${name} 主题信息文字令牌`, () => {
      const failures: string[] = [];
      for (const fg of TEXT_TOKENS) {
        for (const bg of BACKGROUNDS) {
          const ratio = contrast(hex(theme, fg), hex(theme, bg));
          if (ratio < 4.5) failures.push(`${fg} on ${bg} = ${ratio.toFixed(2)}`);
        }
      }
      expect(failures, '调深/调亮对应主题令牌直到 ≥ 4.5').toEqual([]);
    });
  }
});
