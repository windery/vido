/**
 * Markdown 渲染（内容区 normal 模式）。
 *
 * 高度一致性关键：textarea（nav/edit 态）逐行显示（空行占一行高），
 * marked 默认把空行折叠为段落边界 → 切换模式时内容区高度跳动。
 * 预处理：普通文本间的空行替换为等量 <br>（N 个 \n = N 个 <br>）占位，
 * 与编辑态逐行对齐；块级语法（列表/引用/标题）前后的空行保留段落语义。
 */
import { Marked } from 'marked';

const escapeHtml = (s: string): string =>
    s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/**
 * 内容里的原始 HTML 一律按文本显示（只放行空行占位用的 <br>）：
 * 外部复制来的片段若带 <img onerror=…> 之类，原样渲染就会在应用里执行脚本。
 */
const marked = new Marked({
    renderer: {
        html({ text }) {
            return /^\s*(<br\s*\/?>\s*)+$/i.test(text) ? text : escapeHtml(text);
        },
    },
});

/** 块级语法行判定（列表/引用/标题/代码块/分割线等） */
export function isBlockLine(line: string): boolean {
    return (
        /^\s*[-#>|`*~]/.test(line) ||
        /^\s*\d+[.)]\s/.test(line) ||
        /^\s*#{1,6}\s/.test(line) ||
        /^\s*([-*_])\1{2,}\s*$/.test(line)
    );
}

/** 渲染 markdown：空行保留 + 块级标签间空白清理（pre-wrap 下多余空行） */
export function renderMarkdown(content: string): string {
    const preserved = content.replace(/\n\n+/g, (m, offset) => {
        const before = content.slice(0, offset);
        const after = content.slice(offset + m.length);
        const prevLine = before.split('\n').filter(Boolean).pop() ?? '';
        const nextLine = after.split('\n').find((l) => l.trim() !== '') ?? '';
        return isBlockLine(prevLine) || isBlockLine(nextLine) ? m : '<br>'.repeat(m.length);
    });
    const result = marked.parse(preserved);
    const html = typeof result === 'string' ? result : result.toString();
    return html.replace(/>\s+</g, '><').trim();
}
