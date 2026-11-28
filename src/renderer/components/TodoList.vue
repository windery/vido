<template>
    <div class="vim-editor">
        <div class="vim-container">
            <!-- Vim Header -->
            <VimHeader :filtered-tasks-count="filteredTasks.length" :completed-tasks-count="completedTasksCount" />

            <!-- Main editing area -->
            <div class="vim-content" ref="contentRef">
                <!-- 当前定位组（主任务 + 其子任务）的超细绿线框 -->
                <div v-if="boxStyle && !calendarVisible" class="group-box"
                    :style="{ top: boxStyle.top + 'px', height: boxStyle.height + 'px', left: boxStyle.left + 'px', width: boxStyle.width + 'px' }"></div>
                <!-- 日期视图（g c 进入） -->
                <CalendarView v-if="calendarVisible" :tasks="filteredTasks"
                    :granularity="calendarGranularity" :anchor="calendarAnchor"
                    :selected-date="calendarSelectedDate" :selected-task-id="calendarSelectedTaskId"
                    :day-detail="store.state.calendarView.dayDetail" />

                <!-- Empty Buffer -->
                <EmptyBuffer v-else-if="filteredTasks.length === 0" :is-searching="isSearching" :search-term="searchTerm" />

                <!-- Task List -->
                <div v-else class="buffer-content">
                    <TaskItem v-for="(task, index) in filteredTasks" :key="task.id" :task="task" :index="index"
                        :is-group-leader="groupBox?.startId === task.id"
                        :search-term="searchTerm"
                        @title-input="handleTitleInput" @cursor-update="handleCursorUpdate"
                        @content-keydown="handleContentKeydown" @content-input="handleContentInput"
                        @textarea-ref="registerTextareaRef" @content-geometry="handleContentGeometry" />
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, onBeforeUnmount, computed, watchEffect, ref, watch } from 'vue';
import { Task, TaskState } from '../domain/task';
import { useTaskState } from '../composables/use-task-state';
import { getKeyboardManager } from '../domain/keyboard/keyboard-manager';
import { computeGroupBox } from '../utils/group-box';
import { logger } from '../utils/logger';
import { store } from '../domain/state/store';
import { positionToOffset } from '../domain/operations/content-buffer';
import { contentScrollTop, type ContentGeometry, type ContentScrollMode } from '../utils/content-geometry';

// Components
import VimHeader from './VimHeader.vue';
import EmptyBuffer from './EmptyBuffer.vue';
import CalendarView from './CalendarView.vue';
import TaskItem from './TaskItem.vue';

// 使用统一状态管理架构
const {
    selectedTask,
    filteredTasks,
    isSearching,
    lastlineContent
} = useTaskState();

const completedTasksCount = computed(() => {
    return filteredTasks.value.filter((task: Task) => task.completed).length;
});

// 日期视图状态（store.state.calendarView）
const calendarVisible = computed(() => store.state.calendarView.visible);
const calendarGranularity = computed(() => store.state.calendarView.granularity);
const calendarAnchor = computed(() => store.state.calendarView.anchor);
const calendarSelectedDate = computed(() => store.state.calendarView.selectedDate);
const calendarSelectedTaskId = computed(() => store.state.calendarView.selectedTaskId);

// ============ 当前定位组框（主任务 + 其子任务） ============
// 组 = 选中任务所在的主任务及其连续子任务（indent>0 直到下一个顶级）。
// 仅当组 ≥ 2 行（确有子任务）时显示框，且只在选中组展示。
const contentRef = ref<HTMLElement | null>(null);
const boxStyle = ref<{ top: number; height: number; left: number; width: number } | null>(null);

const groupBox = computed<{ startId: number; endId: number } | null>(() =>
    computeGroupBox(filteredTasks.value, selectedTask.value)
);

function measureGroup(): void {
    const g = groupBox.value;
    const content = contentRef.value;
    if (!g || !content) { boxStyle.value = null; return; }
    const startEl = content.querySelector(`[data-task-id="${g.startId}"]`);
    const endEl = content.querySelector(`[data-task-id="${g.endId}"]`);
    if (!startEl || !endEl) { boxStyle.value = null; return; }
    const contentRect = content.getBoundingClientRect();
    // 高度：首行容器到末行容器（含展开的内容区）
    const sr = startEl.getBoundingClientRect();
    const er = endEl.getBoundingClientRect();
    // 左右：对齐行内容（.task-line）的左右缘——不贴容器边，
    // 行号/标题与框之间自然留白（line 自带 padding）
    const lineEl = startEl.querySelector('.task-line');
    const lr = lineEl ? lineEl.getBoundingClientRect() : sr;
    boxStyle.value = {
        top: sr.top - contentRect.top,
        height: er.bottom - sr.top,
        left: lr.left - contentRect.left,
        width: lr.width,
    };
}

// 选中/列表变化、从日历回到列表 → 重测；滚动、窗口缩放时行位置变化 → 重测
// （日历打开时列表不在 DOM 中，旧坐标的框必须隐藏，否则会透到日历上）
watchEffect(() => {
    void groupBox.value;
    void selectedTask.value?.id;
    void calendarVisible.value;
    nextTick(measureGroup);
});
onMounted(() => {
    contentRef.value?.addEventListener('scroll', measureGroup, { passive: true });
    window.addEventListener('resize', measureGroup);
});
onUnmounted(() => {
    window.removeEventListener('resize', measureGroup);
});

// 搜索关键词：提取 /xxx 中的 xxx，用于任务标题高亮
const searchTerm = computed(() => {
    const f = lastlineContent.value;
    return f && f.startsWith('/') && f.length > 1 ? f.slice(1) : '';
});

// 用于存储多个内容编辑textarea的refs
const contentEditRefs = ref<Map<number, HTMLTextAreaElement>>(new Map());

// Only synchronize the DOM caret for command movement; native INSERT owns its selection.
watch(() => [selectedTask.value?.id, selectedTask.value?.status, selectedTask.value?.cursorLine, selectedTask.value?.cursorColumn], () => {
    const task = selectedTask.value;
    if (task?.status === TaskState.CONTENT_NAVIGATION) nextTick(() => {
        const ta = contentEditRefs.value.get(task.id);
        if (ta) updateContentWithCursorLocal(ta, task);
    });
});

const handleTitleInput = (value: string, task: Task) => {
    // 通过状态管理器正确更新任务标题
    const taskState = useTaskState();
    taskState.taskDataManager.updateTaskProperty(task.id, 'title', value);
};

const handleContentInput = (value: string, task: Task, offset: number) => {
    if (task.status !== TaskState.CONTENT_EDITING) return;
    store.updateContentInput(task.id, value, offset);
};

const handleCursorUpdate = (event: Event, task: Task) => {
    if (task.status === TaskState.CONTENT_EDITING && !store.state.contentComposing) {
        store.updateContentCursor(task.id, (event.target as HTMLTextAreaElement).selectionStart);
    }
};

const handleContentKeydown = (event: KeyboardEvent, task: Task) => {
    if (task.status === TaskState.CONTENT_NAVIGATION) event.preventDefault();
};

const updateContentWithCursorLocal = (textarea: HTMLTextAreaElement, task: Task) => {
    const offset = positionToOffset(task.content, { line: task.cursorLine, column: task.cursorColumn });
    textarea.setSelectionRange(offset, offset);
};

// Store coordinates within the sole scroll container, so explicit z commands remain
// correct after previous scrolling without requiring a second DOM measurement.
let currentContentGeometry: ContentGeometry | null = null;
let contentAlignment: { anchor: string; mode: ContentScrollMode } | null = null;
function contentAnchor(): string {
    const task = selectedTask.value;
    return JSON.stringify([task?.id, task?.cursorLine, task?.cursorColumn, task?.content]);
}
function handleContentGeometry(geometry: ContentGeometry) {
    const container = contentRef.value;
    if (!container || selectedTask.value?.id !== geometry.taskId
        || ![TaskState.CONTENT_NAVIGATION, TaskState.CONTENT_EDITING].includes(selectedTask.value.status)) return;
    const top = container.getBoundingClientRect().top + container.clientTop;
    currentContentGeometry = { ...geometry, top: geometry.top - top + container.scrollTop, bottom: geometry.bottom - top + container.scrollTop };
    applyContentScroll(contentAlignment?.anchor === contentAnchor() ? contentAlignment.mode : 'nearest');
    measureGroup();
}
function scrollContent(mode: ContentScrollMode = 'nearest') {
    contentAlignment = { anchor: contentAnchor(), mode };
    applyContentScroll(mode);
}
function applyContentScroll(mode: ContentScrollMode) {
    const container = contentRef.value;
    const geometry = currentContentGeometry;
    if (!container || !geometry || geometry.taskId !== selectedTask.value?.id) return;
    container.scrollTop = contentScrollTop(container.scrollTop, container.clientHeight, container.scrollHeight,
        geometry.top, geometry.bottom, geometry.lineHeight, mode);
}

const scrollToTask = (taskId: number, mode?: string) => {
    nextTick(() => {
        const taskElement = contentRef.value?.querySelector(`[data-task-id="${taskId}"] .task-line`);
        if (taskElement) {
            // 内容区零动画瞬时展开/收起；用 block 模式控制定位：
            // nearest 只做最小滚动（行不可见时才滚）、center/top/bottom 供 zz/zt/zb
            const block = mode === 'center' ? 'center' : mode === 'top' ? 'start' : mode === 'bottom' ? 'end' : 'nearest';
            taskElement.scrollIntoView({ behavior: 'auto', block });
        }
    });
};

/** Ctrl-D/U 半页、Ctrl-F/B 整页：滚动后选中滚入视口顶部的任务（vim Ctrl-D 语义） */
const pageScroll = (dir: number, factor: number) => {
    const container = contentRef.value;
    if (!container) return;
    const rows = Array.from(container.querySelectorAll('.task-line')) as HTMLElement[];
    if (rows.length === 0) return;
    const vh = container.clientHeight;
    container.scrollTop = Math.max(
        0,
        Math.min(container.scrollHeight - vh, container.scrollTop + dir * vh * factor)
    );
    nextTick(() => {
        const containerRect = container.getBoundingClientRect();
        const target = rows.find((r) => {
            const rect = r.getBoundingClientRect();
            return rect.top >= containerRect.top + 4 && rect.bottom <= containerRect.bottom - 4;
        });
        const row = target ?? rows[dir > 0 ? rows.length - 1 : 0];
        const idAttr = row.closest('[data-task-id]')?.getAttribute('data-task-id');
        const id = idAttr ? Number(idAttr) : NaN;
        if (Number.isFinite(id)) store.selectTask(id);
    });
};

// 将滚动函数添加到全局，以便键盘导航也能使用
(window as any).scrollToSelectedTask = (mode?: string) => {
    const selected = selectedTask.value;
    if (selected?.id) {
        scrollToTask(selected.id, mode);
    }
};

// Focus only at an entry boundary; content mutations must not refocus or scroll a task.
watch(() => [selectedTask.value?.id, selectedTask.value?.status] as const, ([id, status], oldValue) => {
    const [oldId, oldStatus] = oldValue || [undefined, undefined];
    const inContent = status === TaskState.CONTENT_NAVIGATION || status === TaskState.CONTENT_EDITING;
    const wasContent = oldStatus === TaskState.CONTENT_NAVIGATION || oldStatus === TaskState.CONTENT_EDITING;
    if (id === undefined) return;
    if (inContent && (id !== oldId || status !== oldStatus)) nextTick(() => {
        const task = selectedTask.value;
        const ta = contentEditRefs.value.get(id);
        if (task && ta) {
            store.updateContentCursor(id, positionToOffset(task.content, { line: task.cursorLine, column: task.cursorColumn }));
            updateContentWithCursorLocal(ta, task);
            if (id !== oldId || !wasContent) ta.focus({ preventScroll: true });
        }
    });
    else if (!inContent && (id !== oldId || wasContent)) {
        if (oldId !== undefined) contentEditRefs.value.get(oldId)?.blur();
        currentContentGeometry = null;
        contentAlignment = null;
        scrollToTask(id);
    }
}, { immediate: true });

// 注册 textarea 引用的方法
const registerTextareaRef = (taskId: number, textarea: HTMLTextAreaElement | null) => {
    if (textarea) {
        contentEditRefs.value.set(taskId, textarea);
    } else {
        contentEditRefs.value.delete(taskId);
    }
};

onMounted(() => {
    logger.debug('TodoListRefactored', 'Component mounted');

    // 注入滚动回调到键盘管理器，HMR 重渲染时重新注册
    const km = getKeyboardManager();
    km.setScrollCallback((mode) => {
        (window as any).scrollToSelectedTask?.(mode);
    });
    km.setPageScrollCallback((dir, factor) => {
        pageScroll(dir, factor);
    });

    km.setContentScrollCallback(scrollContent);
    km.setContentPageCallback(dir => {
        const height = contentRef.value?.clientHeight || 22;
        store.moveContentCursor(dir > 0 ? 'j' : 'k', Math.max(1, Math.floor(height / 22 / 2)));
    });
});
onBeforeUnmount(() => {
    contentRef.value?.removeEventListener('scroll', measureGroup);
    const km = getKeyboardManager();
    km.setContentScrollCallback(() => {});
    km.setContentPageCallback(() => {});
});
</script>

<style scoped>
.vim-editor {
    height: calc(100vh - 60px);
    /* Leave space for status line and padding */
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--text);
    font-family: 'SF Mono', 'Monaco', 'Inconsolata', 'Roboto Mono', monospace;
    font-size: 14px;
    line-height: 1.4;
    width: 100vw;
    max-width: 100vw;
    overflow-x: hidden;
    box-sizing: border-box;
}

.vim-container {
    width: 100%;
    max-width: calc(100vw - 32px);
    margin: 0 auto;
    padding: 0 12px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    height: 100%;
    gap: 2px;
}

/* Main content area */
.group-box {
    position: absolute;
    border: 1px solid rgba(89, 217, 138, 0.35);
    border-radius: 4px;
    opacity: 0.3; /* 超细淡线：指示归属但不过度突出，不抢内容 */
    pointer-events: none;
    z-index: 1;
}

.vim-content {
    position: relative; /* group-box 定位基准 */
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    background: var(--bg);
    border-radius: 0 0 4px 4px;
    border: 1px solid var(--border);
    border-top: none;
}

/* Buffer content */
.buffer-content {
    padding: 16px 12px 16px 8px;
}
</style>
