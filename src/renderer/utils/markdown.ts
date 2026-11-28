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
    return sanitizeHtml(html.replace(/>\s+</g, '><').trim());
}

// ---------------------------------------------------------------------------
// 输出净化：marked 的 link/image/autolink/表格等渲染不经过上面的 html() 钩子，
// 所以对最终 HTML 再做一遍允许列表净化（标签、属性、链接协议都按白名单）。

const ALLOWED_TAGS = new Set([
    'P', 'BR', 'STRONG', 'EM', 'DEL', 'S', 'CODE', 'PRE', 'UL', 'OL', 'LI', 'BLOCKQUOTE',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'A', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'INPUT', 'SPAN',
]);
/** 各标签允许保留的属性（其余属性全部移除，含所有 on* 事件、style、src 等） */
const ALLOWED_ATTRS: Record<string, string[]> = {
    A: ['href', 'title'], // rel/target 由净化器统一设置，不保留输入值
    INPUT: ['type', 'checked', 'disabled'],
    TH: ['align'],
    TD: ['align'],
    CODE: ['class'],
};
const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/** 按浏览器解析后的结果判定协议：编码/大小写/空白变体（&#106;avascript:、JaVaScRiPt:）都归一后再比对；
 *  相对地址与锚点一律不保留（主窗口不允许导航，留着只会是死链或被利用） */
export function isSafeHref(href: string): boolean {
    try {
        return SAFE_PROTOCOLS.has(new URL(href.trim()).protocol);
    } catch {
        return false;
    }
}

/** 允许列表净化。template 内容是惰性文档：解析时不加载图片、不执行脚本 */
export function sanitizeHtml(html: string): string {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    sanitizeChildren(tpl.content);
    return tpl.innerHTML;
}

function sanitizeChildren(parent: ParentNode): void {
    for (const node of Array.from(parent.childNodes)) {
        if (node.nodeType === Node.COMMENT_NODE) {
            node.remove();
            continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const el = node as Element;
        const tag = el.tagName;
        if (tag === 'IMG') {
            // 图片不自动加载（远程图片会在打开任务时泄露 IP 与时间）：显示为文字占位
            const alt = el.getAttribute('alt') || '';
            el.replaceWith(document.createTextNode(`[image${alt ? `: ${alt}` : ''}]`));
            continue;
        }
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE') {
            el.remove();
            continue;
        }
        if (!ALLOWED_TAGS.has(tag)) {
            // 未知标签：保留文字内容，去掉标签本身
            sanitizeChildren(el);
            el.replaceWith(...Array.from(el.childNodes));
            continue;
        }
        const keep = ALLOWED_ATTRS[tag] ?? [];
        for (const attr of Array.from(el.attributes)) {
            if (!keep.includes(attr.name)) el.removeAttribute(attr.name);
        }
        if (tag === 'A') {
            const href = el.getAttribute('href');
            if (href !== null && !isSafeHref(href)) el.removeAttribute('href');
            if (el.hasAttribute('href')) {
                el.setAttribute('rel', 'noopener noreferrer');
                // 走新窗口事件：主进程把 https 交给系统浏览器（主窗口自身的导航一律被拦截）
                if (/^https?:/i.test(el.getAttribute('href') || '')) el.setAttribute('target', '_blank');
            }
        }
        if (tag === 'INPUT') {
            if (el.getAttribute('type') !== 'checkbox') {
                el.remove();
                continue;
            }
            el.setAttribute('disabled', '');
        }
        if (tag === 'CODE' && !/^language-[\w-]+$/.test(el.getAttribute('class') || '')) {
            el.removeAttribute('class');
        }
        sanitizeChildren(el);
    }
}
