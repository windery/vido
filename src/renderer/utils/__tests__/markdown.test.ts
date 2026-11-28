/**
 * markdown 渲染高度一致性单元测试。
 *
 * 背景：textarea（content-nav/edit）逐行显示（空行占一行），marked 默认折叠
 * 空行 → normal 模式切换时高度跳动。renderMarkdown 预处理空行为 <br> 占位，
 * 与编辑态逐行对齐；块级语法（列表/引用/标题）前后的空行保留段落语义。
 */
import { describe, it, expect } from 'vitest';
import { isBlockLine, renderMarkdown } from '../markdown';

describe('isBlockLine — 块级语法行判定', () => {
  it('列表项 / 引用 / 标题 / 代码块 / 分割线', () => {
    expect(isBlockLine('- item')).toBe(true);
    expect(isBlockLine('1. item')).toBe(true);
    expect(isBlockLine('> quote')).toBe(true);
    expect(isBlockLine('# heading')).toBe(true);
    expect(isBlockLine('```js')).toBe(true);
    expect(isBlockLine('---')).toBe(true);
  });

  it('普通文本不是块级行', () => {
    expect(isBlockLine('hello world')).toBe(false);
    expect(isBlockLine('普通文本')).toBe(false);
    expect(isBlockLine('2 * 3')).toBe(false);
  });
});

describe('renderMarkdown — 空行保留（与 textarea 逐行对齐）', () => {
  it('普通文本单段：无 <br> 注入，段落内换行保留', () => {
    const html = renderMarkdown('line one\nline two');
    expect(html).toContain('line one');
    expect(html).toContain('line two');
    expect(html).toContain('\n'); // 段落内换行保留（pre-wrap 下占行）
    expect(html).not.toContain('<br>');
  });

  it('普通文本空行 → 等量 <br> 占位（N 个 \\n = N 个 <br>）', () => {
    expect(renderMarkdown('para one\n\npara two')).toContain('<br><br>');
    expect(renderMarkdown('a\n\n\nb')).toContain('<br><br><br>');
  });

  it('块级语法（列表）前后的空行保留段落边界（不注入 <br>）', () => {
    const html = renderMarkdown('- a\n\n- b');
    expect(html).toContain('<ul>'); // 列表仍被渲染
    expect(html).not.toContain('<br>');
  });

  it('普通文本段与列表之间的空行：普通侧注入 <br>，列表侧保留', () => {
    const html = renderMarkdown('intro\n\n- a');
    expect(html).toContain('<ul>');
  });

  it('清理块级标签间空白（pre-wrap 下多余空行）', () => {
    const html = renderMarkdown('para one\n\npara two');
    expect(html).not.toMatch(/>\s+</); // 标签间无空白
  });

  it('输出为单个段落（空行已由 <br> 承载，无段落折叠）', () => {
    const html = renderMarkdown('para one\n\npara two');
    expect((html.match(/<p>/g) || []).length).toBe(1);
  });
});

describe('renderMarkdown — 原始 HTML 不执行', () => {
  it('<img onerror> / <script> / <iframe> 按文本显示，不生成元素', () => {
    const html = renderMarkdown('hi <img src=x onerror=alert(1)> **b**\n\n<script>alert(1)</script>\n\n<iframe src="https://x"></iframe>');
    const div = document.createElement('div');
    div.innerHTML = html;
    expect(div.querySelector('img, script, iframe')).toBeNull();
    expect(div.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(div.querySelector('strong')?.textContent).toBe('b'); // markdown 语法照常
  });

  it('空行占位 <br> 仍然生效（高度一致性不受影响）', () => {
    const html = renderMarkdown('a\n\nb');
    expect(html).toContain('<br>');
    expect(html).not.toContain('&lt;br');
  });
});

describe('renderMarkdown — 输出允许列表净化（深审第 1 轮回归）', () => {
  const dom = (md: string) => {
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(md);
    return div;
  };
  const hrefs = (md: string) => Array.from(dom(md).querySelectorAll('a')).map((a) => a.getAttribute('href'));

  it('脚本协议链接（含大小写、实体编码、data:、vbscript:）不保留 href', () => {
    for (const md of [
      '[x](javascript:alert(1))',
      '[x](JaVaScRiPt:alert(1))',
      '[x](&#106;avascript:alert(1))',
      '[x]( javascript:alert(1))',
      '[x](data:text/html,<script>alert(1)</script>)',
      '[x](vbscript:msgbox)',
      '<javascript:alert(1)>',
      '[x][r]\n\n[r]: javascript:alert(1)',
      '| a |\n|---|\n| [x](javascript:alert(1)) |',
    ]) {
      expect(hrefs(md).filter(Boolean), md).toEqual([]);
    }
  });

  it('相对地址/锚点不保留（主窗口不导航）；http/https/mailto 保留并加 rel', () => {
    expect(hrefs('[a](./x) [b](#top)').filter(Boolean)).toEqual([]);
    const a = dom('[ok](https://example.com/p) <https://vido.dev> [m](mailto:a@b.c)').querySelectorAll('a');
    expect(Array.from(a).map((x) => x.getAttribute('href'))).toEqual(['https://example.com/p', 'https://vido.dev', 'mailto:a@b.c']);
    expect(a[0].getAttribute('rel')).toBe('noopener noreferrer');
    expect(a[0].getAttribute('target')).toBe('_blank'); // 走新窗口事件 → 系统浏览器
    expect(a[2].hasAttribute('target')).toBe(false); // mailto 不开窗
  });

  it('图片不生成 <img>（远程图片不自动加载），显示为文字占位', () => {
    const d = dom('![logo](https://tracker.example/p.png)\n\n| x |\n|---|\n| ![t](https://t.example/a.gif) |');
    expect(d.querySelector('img')).toBeNull();
    expect(d.textContent).toContain('[image: logo]');
  });

  it('只留白名单属性：事件、style、id 全部去掉；代码块、表格、任务列表照常', () => {
    const d = dom('# T\n\n- [x] done\n\n```js\nconst a = "<b>";\n```\n\n| a | b |\n|:-|-:|\n| 1 | 2 |');
    expect(d.querySelector('h1')?.textContent).toBe('T');
    expect(d.querySelector('code.language-js')?.textContent).toContain('const a = "<b>";');
    expect(d.querySelectorAll('td')).toHaveLength(2);
    const box = d.querySelector('input');
    expect(box?.getAttribute('type')).toBe('checkbox');
    expect(box?.hasAttribute('disabled')).toBe(true);
    for (const el of Array.from(d.querySelectorAll('*'))) {
      for (const attr of Array.from(el.attributes)) expect(attr.name, el.tagName).not.toMatch(/^on|^style$|^src$|^id$/);
    }
  });
});
