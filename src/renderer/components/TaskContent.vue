<template>
    <div v-if="task.selected" class="task-content-area">
        <div class="content-editing" :inert="!isEditing">
            <div class="content-gutter" aria-hidden="true">
                <span v-for="(top, index) in lineTops" :key="index" :class="{ current: isEditing && index === task.cursorLine }"
                    :style="{ top: `${top}px` }">{{ index + 1 }}</span>
            </div>
            <div ref="shell" class="editor-shell">
                <span ref="cellProbe" class="cell-probe" aria-hidden="true"> </span>
                <div v-if="isEditing" class="current-content-line" aria-hidden="true" :style="{ top: `${caret.top}px` }"></div>
                <textarea :ref="setTextarea" rows="1" :value="task.content" :readonly="!isInsert" :tabindex="isEditing ? 0 : -1"
                    @input="handleInput" @keyup="handleCursorUpdate" @select="handleCursorUpdate"
                    @keydown="handleContentKeydown" @compositionstart="handleCompositionStart"
                    @compositionend="handleCompositionEnd" spellcheck="false"
                    :class="['content-editor', { 'content-nav': isNav }]" :placeholder="t('content.placeholder')"></textarea>
                <!-- One complete source mirror determines wrap, Tab, selection and caret geometry. -->
                <div ref="mirror" class="source-mirror" aria-hidden="true">{{ mirrorSource }}</div>
                <div v-if="selection" class="block-mirror" aria-hidden="true">
                    <span v-for="(rect, index) in selectionRects" :key="index" class="bm-sel" :style="rectStyle(rect)"></span>
                </div>
                <div v-if="isNav" class="caret-mirror" aria-hidden="true">
                    <span class="block-caret" :style="rectStyle(caret)">{{ caretChar }}</span>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, nextTick, onMounted, onBeforeUnmount, computed, watch } from 'vue';
import { Task, TaskState } from '../domain/task';
import { store } from '../domain/state/store';
import { graphemeSegments, displayColumn } from '../domain/operations/content-buffer';
import type { ContentGeometry } from '../utils/content-geometry';
import { t } from '../i18n';

const props = defineProps<{ task: Task }>();
const emit = defineEmits<{
    (e: 'cursor-update', event: Event): void;
    (e: 'content-keydown', event: KeyboardEvent): void;
    (e: 'content-input', value: string, offset: number): void;
    (e: 'textarea-ref', taskId: number, textarea: HTMLTextAreaElement | null): void;
    (e: 'content-geometry', geometry: ContentGeometry): void;
}>();
const isEditing = computed(() => props.task.status === TaskState.CONTENT_EDITING || props.task.status === TaskState.CONTENT_NAVIGATION);
const isInsert = computed(() => props.task.status === TaskState.CONTENT_EDITING);
const isNav = computed(() => props.task.status === TaskState.CONTENT_NAVIGATION);
const textarea = ref<HTMLTextAreaElement | null>(null);
const shell = ref<HTMLElement | null>(null);
const mirror = ref<HTMLElement | null>(null);
const cellProbe = ref<HTMLElement | null>(null);
const composing = ref(false);
// A final empty source line needs a zero-width glyph to have a DOM line box.
// Do not append one after ordinary text: that can change trailing-space wrapping.
const mirrorSource = computed(() => props.task.content + (!props.task.content || props.task.content.endsWith('\n') ? '\u200b' : ''));
const lineHeight = 22;
interface Rect { top: number; left: number; width: number; height: number }
const caret = ref<Rect>({ top: 0, left: 0, width: 7.8, height: lineHeight });
const lineTops = ref<number[]>([0]);
const selectionRects = ref<Rect[]>([]);
const selection = computed(() => {
    // Read reactive coordinates as Store's TaskList is not itself Vue-reactive.
    void props.task.content; void props.task.cursorLine; void props.task.cursorColumn;
    void store.state.visual.active; void store.state.visual.kind;
    return isNav.value ? store.getContentSelection() : null;
});
const cursorOffset = computed(() => {
    const lines = props.task.content.split('\n');
    const line = Math.min(Math.max(0, props.task.cursorLine || 0), lines.length - 1);
    return lines.slice(0, line).reduce((n, text) => n + text.length + 1, 0) + Math.min(props.task.cursorColumn || 0, lines[line].length);
});
// Segment a buffer revision once. Caret motion and each logical-line measurement
// share the offset lookup rather than segmenting progressively shorter suffixes.
const contentText = computed(() => props.task.content);
const graphemes = computed(() => new Map(graphemeSegments(contentText.value).map(part => [part.index, part])));
const caretChar = computed(() => {
    const segment = graphemes.value.get(cursorOffset.value)?.segment;
    return segment && segment !== '\n' ? segment : ' ';
});
const rectStyle = (rect: Rect) => ({ top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, height: `${rect.height}px` });
let observer: ResizeObserver | undefined;
let lastWidth = -1;
let disposed = false;

function setTextarea(el: unknown) {
    const next = el as HTMLTextAreaElement | null;
    if (textarea.value === next) return;
    textarea.value = next;
    emit('textarea-ref', props.task.id, next);
    if (next) nextTick(measure);
}

function textRects(start: number, end: number): DOMRect[] {
    const node = mirror.value?.firstChild;
    if (!node) return [];
    const range = document.createRange();
    const length = node.textContent?.length || 0;
    range.setStart(node, Math.min(Math.max(0, start), length));
    range.setEnd(node, Math.min(Math.max(start, end), length));
    return typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : [];
}

function measure() {
    const ta = textarea.value;
    const host = shell.value;
    if (disposed || !ta || !host) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(lineHeight, ta.scrollHeight)}px`;
    // Full-height textarea has no separate viewport, including after native INSERT scrolling.
    ta.scrollTop = 0;
    const bounds = host.getBoundingClientRect();
    const lines = props.task.content.split('\n');
    const cellWidth = cellProbe.value?.getBoundingClientRect().width || 7.8;
    const local = (rect: DOMRect, fallbackWidth = cellWidth): Rect => ({
        top: rect.top - bounds.top - Math.max(0, (lineHeight - rect.height) / 2),
        left: rect.left - bounds.left,
        width: rect.width || fallbackWidth,
        height: lineHeight,
    });
    const atOffset = (offset: number): Rect => {
        // Include the newline (or final sentinel): a collapsed range at a line
        // boundary can resolve to the previous row in Chromium.
        const end = graphemes.value.get(offset)?.end ?? offset + 1;
        const rect = textRects(offset, end)[0] || textRects(offset, offset + 1)[0];
        if (rect) return local(rect);
        // jsdom has no layout. This also keeps an empty editor visible before first measurement.
        const prefix = props.task.content.slice(0, offset).split('\n');
        return { top: (prefix.length - 1) * lineHeight, left: 0, width: cellWidth, height: lineHeight };
    };
    caret.value = atOffset(cursorOffset.value);
    let offset = 0;
    lineTops.value = lines.map(line => { const top = atOffset(offset).top; offset += line.length + 1; return top; });
    selectionRects.value = selection.value?.spans.flatMap(span => {
        if (span.start === span.end) return [atOffset(span.start)];
        const rects = textRects(span.start, span.end).filter(rect => rect.width > 0).map(rect => local(rect));
        // A block may cover only part of a Tab cell. Preserve the same virtual
        // columns as the buffer's deletion range without changing source layout.
        if (selection.value?.kind === 'block' && rects.length) {
            const first = rects[0];
            const last = rects[rects.length - 1];
            const line = lines[span.line] || '';
            const startInset = Math.max(0, (selection.value.displayStart ?? 0) - displayColumn(line, span.startColumn)) * cellWidth;
            const endInset = Math.max(0, displayColumn(line, span.endColumn) - (selection.value.displayEnd ?? Infinity)) * cellWidth;
            first.left += startInset;
            first.width = Math.max(0, first.width - startInset);
            last.width = Math.max(0, last.width - endInset);
        }
        return rects.length ? rects : [atOffset(span.start)];
    }) || [];
    if (isEditing.value) emit('content-geometry', { taskId: props.task.id, top: bounds.top + caret.value.top, bottom: bounds.top + caret.value.top + lineHeight, lineHeight });
}

function handleInput(event: Event) {
    const ta = event.target as HTMLTextAreaElement;
    if (!isInsert.value) { ta.value = props.task.content; return; }
    emit('content-input', ta.value, ta.selectionStart);
    nextTick(measure);
}
function handleCursorUpdate(event: Event) {
    if (isInsert.value && !composing.value) emit('cursor-update', event);
}
function handleContentKeydown(event: KeyboardEvent) {
    if (!isEditing.value) return;
    if (composing.value || event.isComposing || event.keyCode === 229) {
        event.stopPropagation();
        return;
    }
    emit('content-keydown', event);
}
function handleCompositionStart() {
    if (!isInsert.value) return;
    composing.value = true;
    store.setContentComposing(true);
}
function handleCompositionEnd(event: CompositionEvent) {
    if (!composing.value) return;
    handleInput(event);
    // Chromium can deliver a trailing input/key event in the same task.
    queueMicrotask(() => { composing.value = false; store.setContentComposing(false); });
}
function selectionChanged() {
    if (document.activeElement === textarea.value && isInsert.value && !composing.value) {
        const ta = textarea.value!;
        store.updateContentCursor(props.task.id, ta.selectionStart);
        nextTick(measure);
    }
}
watch(() => [props.task.content, props.task.status, props.task.cursorLine, props.task.cursorColumn, selection.value], () => nextTick(measure), { deep: true });
watch(shell, node => {
    observer?.disconnect();
    if (node && typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(entries => {
            const width = entries[0]?.contentRect.width;
            if (width !== lastWidth) { lastWidth = width; measure(); }
        });
        observer.observe(node);
    }
});
onMounted(() => {
    document.addEventListener('selectionchange', selectionChanged);
    document.fonts?.ready.then(() => { if (!disposed) measure(); });
    nextTick(measure);
});
onBeforeUnmount(() => {
    disposed = true;
    observer?.disconnect();
    document.removeEventListener('selectionchange', selectionChanged);
    if (composing.value) store.setContentComposing(false);
});
</script>

<style scoped>
.task-content-area {
    margin: 2px 8px 4px 58px;
    padding: 10px 12px;
    background: var(--bg-content);
    border-left: 1px solid var(--accent-dim);
    box-sizing: border-box;
}
.content-editing { position: relative; padding-left: 4ch; }
.content-gutter { position: absolute; top: 0; left: 0; width: 3ch; font: 13px/22px var(--mono); color: var(--text-3); text-align: right; user-select: none; }
.content-gutter span { position: absolute; left: 0; right: 0; }
.content-gutter .current { color: var(--accent-bright); }
.editor-shell {
    position: relative;
    font-family: 'SF Mono', 'Monaco', 'Inconsolata', 'Roboto Mono', monospace;
    font-size: 13px;
    line-height: 22px;
    tab-size: 4;
}
.content-editor {
    position: relative;
    background: transparent;
    border: none;
    color: var(--text);
    padding: 0;
    margin: 0;
    font-family: inherit;
    font-size: inherit;
    line-height: inherit;
    letter-spacing: inherit;
    tab-size: inherit;
    white-space: pre-wrap;
    overflow-wrap: break-word;
    word-break: normal;
    resize: none;
    width: 100%;
    box-sizing: border-box;
    overflow-x: hidden;
    overflow-y: hidden;
    scrollbar-width: none;
    height: auto;
    display: block;
    caret-color: var(--accent-bright);
}
.content-editor::-webkit-scrollbar { display: none; }
.content-editor:focus { outline: none; }
.content-editor::placeholder { color: var(--text-3); }
.content-editor.content-nav { caret-color: transparent; }
.cell-probe { position: absolute; visibility: hidden; width: 1ch; white-space: pre; pointer-events: none; }
.source-mirror {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    white-space: pre-wrap;
    overflow-wrap: break-word;
    word-break: normal;
    color: transparent;
    pointer-events: none;
    user-select: none;
}
.current-content-line { position: absolute; left: 0; right: 0; height: 22px; background: var(--accent-soft); opacity: 0.3; pointer-events: none; }
.block-mirror, .caret-mirror { position: absolute; inset: 0; pointer-events: none; user-select: none; }
.bm-sel { position: absolute; background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent-dim); }
.block-caret { position: absolute; background: var(--accent-bright); color: var(--accent-contrast); white-space: pre; overflow: hidden; }
@media (max-width: 600px) { .task-content-area { margin-left: 32px; margin-right: 0; padding: 8px; } }

</style>
