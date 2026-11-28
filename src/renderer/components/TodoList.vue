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
                        @textarea-ref="registerTextareaRef" />
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, computed, watchEffect, ref, watch } from 'vue';
import { Task, TaskState } from '../domain/task';
import { useTaskState } from '../composables/use-task-state';
import { getKeyboardManager } from '../domain/keyboard/keyboard-manager';
import { computeGroupBox } from '../utils/group-box';
import { logger } from '../utils/logger';
import { store } from '../domain/state/store';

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
    lastlineContent,
    updateCursorPosition,
    updateContentWithCursor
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

// Force reactivity for cursor position changes
const cursorTracker = computed(() => {
    const task = selectedTask.value;
    if (task && task.status === TaskState.CONTENT_NAVIGATION) {
        const line = task.cursorLine ?? 0;
        const column = task.cursorColumn ?? 0;
        return `${task.id}-${line}-${column}`;
    }
    return '';
});

// Watch for cursor changes to update cursor display
watchEffect(() => {
    void cursorTracker.value;

    const task = selectedTask.value;
    // 只在有选中任务时才记录日志，避免初始化时的undefined日志
    if (task && task.status === TaskState.CONTENT_NAVIGATION) {
        if (task.cursorLine !== undefined && task.cursorColumn !== undefined) {
            // 找到对应的textarea并更新光标
            nextTick(() => {
                const textarea = contentEditRefs.value.get(task.id);
                if (textarea) {
                    updateContentWithCursorLocal(textarea, task);
                    logger.debug('TodoListRefactored', `Updated cursor for task ${task.id} at line ${task.cursorLine}, column ${task.cursorColumn}`);
                } else {
                    logger.warn('TodoListRefactored', `No textarea found for task ${task.id}`);
                }
            });
        } else {
            logger.warn('TodoListRefactored', `Task ${task.id} has undefined cursor position`);
        }
    }
});

const handleTitleInput = (value: string, task: Task) => {
    // 通过状态管理器正确更新任务标题
    const taskState = useTaskState();
    taskState.taskDataManager.updateTaskProperty(task.id, 'title', value);
};

const handleContentInput = (value: string, task: Task) => {
    // 导航态禁止内容修改：若 DOM 被意外改动（IME/粘贴等绕过 keydown 的路径），回滚为原始内容
    if (task.status === TaskState.CONTENT_NAVIGATION) {
        const ta = contentEditRefs.value.get(task.id);
        if (ta && ta.value !== task.content) {
            ta.value = task.content;
        }
        return;
    }
    const taskState = useTaskState();
    taskState.taskDataManager.updateTaskProperty(task.id, 'content', value);
};

const handleCursorUpdate = (event: Event, task: Task) => {
    // 只在编辑模式下更新光标位置
    if (task.status === TaskState.CONTENT_EDITING) {
        const textarea = event.target as HTMLTextAreaElement;
        const cursorPosition = textarea.selectionStart;
        const content = textarea.value;
        const lines = content.split('\n');

        let line = 0;
        let column = 0;
        let charCount = 0;

        for (let i = 0; i < lines.length; i++) {
            const lineLength = lines[i].length + 1; // +1 for newline
            if (charCount + lineLength > cursorPosition) {
                line = i;
                column = cursorPosition - charCount;
                break;
            }
            charCount += lineLength;
        }

        // 更新光标位置到状态管理器
        updateCursorPosition(line, column);
    }
};

const handleContentKeydown = (event: KeyboardEvent, task: Task) => {
    // 在内容导航模式下，阻止所有文本输入
    if (task.status === TaskState.CONTENT_NAVIGATION) {
        // 允许的导航键
        const allowedKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'];

        // 非导航键一律阻止默认行为（含 meta/ctrl 组合，堵住 Cmd+V 粘贴、Cmd+A 全选等绕过输入的路径）
        if (!allowedKeys.includes(event.key)) {
            event.preventDefault();
        }
    }
};

const updateContentWithCursorLocal = (textarea: HTMLTextAreaElement, task: Task) => {
    if (task.cursorLine === undefined || task.cursorColumn === undefined) {
        logger.warn('TodoListRefactored', `updateContentWithCursor: missing cursor position for task ${task.id}`);
        return;
    }

    const lines = (task.content || '').split('\n');
    // 确保光标行存在
    while (lines.length <= task.cursorLine) {
        lines.push('');
    }

    // 计算光标行的行首偏移（字符位置）
    let offset = 0;
    for (let i = 0; i < task.cursorLine; i++) {
        offset += lines[i].length + 1; // +1 for newline
    }
    const lineText = lines[task.cursorLine] || '';
    const col = Math.min(task.cursorColumn, lineText.length);

    // 导航/编辑统一用折叠光标：导航模式下 caret-shape: block 显示原生闪烁块光标
    textarea.setSelectionRange(offset + col, offset + col);
};

const scrollToTask = (taskId: number, mode?: string) => {
    nextTick(() => {
        const taskElement = document.querySelector(`[data-task-id="${taskId}"]`);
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

// 监听selectedTask变化，处理状态转换
watch(selectedTask, (newTask, oldTask) => {
    // 如果选中的任务发生变化，滚动到新任务
    if (newTask && newTask.id !== oldTask?.id && newTask.id) {
        scrollToTask(newTask.id);
    }

    // 处理不同状态的转换
    if (newTask && newTask.status === TaskState.CONTENT_NAVIGATION) {
        nextTick(() => {
            logger.debug('TodoListRefactored', 'focus on task, start content navigation', { taskId: newTask.id });

            // 使用更长的延迟确保DOM完全渲染
            setTimeout(() => {
                // 先尝试从refs获取textarea
                let contentTextarea = contentEditRefs.value.get(newTask.id);

                // 如果refs中没有，尝试从DOM查找
                if (!contentTextarea) {
                    const textareaElement = document.querySelector(`[data-task-id="${newTask.id}"] .content-editor`);
                    if (textareaElement instanceof HTMLTextAreaElement) {
                        contentTextarea = textareaElement;
                        // 更新refs
                        contentEditRefs.value.set(newTask.id, contentTextarea);
                    }
                }

                if (contentTextarea) {
                    // 确保textarea可见
                    contentTextarea.style.display = 'block';
                    contentTextarea.style.visibility = 'visible';

                    // 先调整高度
                    contentTextarea.style.height = 'auto';
                    contentTextarea.style.height = `${contentTextarea.scrollHeight}px`;

                    // 设置焦点
                    contentTextarea.focus();

                    // 在内容导航模式下显示光标
                    if (newTask.cursorLine !== undefined && newTask.cursorColumn !== undefined) {
                        updateContentWithCursor(newTask.id);
                    } else {
                        // 设置默认光标位置
                        newTask.cursorLine = 0;
                        newTask.cursorColumn = 0;
                        updateContentWithCursor(newTask.id);
                    }
                } else {
                    logger.error('TodoListRefactored', 'Could not find textarea for task', newTask.id);
                }

                // 确保内容区域也在可见范围内
                scrollToTask(newTask.id);
            }, 10); // 减少延迟到10ms，提高响应速度
        });
    }
}, { deep: true });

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

    // 监听保存光标位置事件
    document.addEventListener('save-cursor-position', (event: any) => {
        const taskId = event.detail.taskId;
        const task = filteredTasks.value.find((t: Task) => t.id === taskId);
        const textarea = contentEditRefs.value.get(taskId);
        if (task && textarea) {
            // 计算行列
            const cursorPosition = textarea.selectionStart;
            const content = textarea.value;
            const lines = content.split('\n');
            let line = 0, column = 0, charCount = 0;
            for (let i = 0; i < lines.length; i++) {
                const lineLength = lines[i].length + 1;
                if (charCount + lineLength > cursorPosition) {
                    line = i;
                    column = cursorPosition - charCount;
                    break;
                }
                charCount += lineLength;
            }
            task.cursorLine = line;
            task.cursorColumn = column;
            logger.debug('TodoListRefactored', `Saved cursor position for task ${taskId}`, { line, column });
        }
    });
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
