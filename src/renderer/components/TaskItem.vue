<template>
    <div class="task-container" :data-task-id="task.id"
        :style="{ marginLeft: (task.indent || 0) * 24 + 'px' }">
        <!-- Task line（整体右移，选中高亮不覆盖缩进轨道） -->
        <div :class="['task-line', {
            'selected': task.selected,
            'content-active': task.status === TaskState.CONTENT_NAVIGATION || task.status === TaskState.CONTENT_EDITING,
            'completed': task.completed,
            'editing': task.status === TaskState.CONTENT_EDITING || task.status === TaskState.TITLE_EDITING,
            'subtask': (task.indent || 0) > 0,
            'group-leader': isGroupLeader
        }]">
            <span class="line-number">{{ index + 1 }}</span>

            <!-- Task content in vim style -->
            <div class="line-content">
                <!-- 完成状态圈：✓ 绿（已完成）/ ○ 灰（未完成），固定列对齐 -->
                <span class="status-indicator" :class="{ 'done': task.completed }">{{ task.completed ? '✓' : '○' }}</span>

                <!-- 优先级紧凑前置标识：未设置时不占位（标题紧跟编号），设置后显示 !!!/!!/! -->
                <span v-if="task.priority" :class="['priority-indicator', getPriorityClass(task.priority)]">{{ getPriorityMark(task.priority) }}</span>

                <span v-if="task.status === TaskState.TITLE_EDITING && task.selected" class="editing-inline">
                    <input ref="titleEditRef" :value="task.title" class="title-editor" spellcheck="false" @input="handleTitleInput"
                        @keydown="handleTitleKeydown" @blur="stopTitleEditing" @keydown.enter="stopTitleEditing"
                        @keydown.esc="stopTitleEditing" @compositionstart="handleCompositionStart"
                        @compositionend="handleCompositionEnd" />
                </span>
                <span v-else class="task-title" v-html="highlightTitle(task.title)"></span>

                <span v-if="task.flagged" class="flag-indicator">⚑</span>
            </div>
        </div>

        <!-- Task Content Component：常驻挂载，仅当选中有内容时才展示（vim-instant，无动画） -->
        <TaskContent :task="task" @cursor-update="handleCursorUpdate"
            @content-keydown="handleContentKeydown" @content-input="handleContentInput"
            @textarea-ref="handleTextareaRef" @content-geometry="emit('content-geometry', $event)" />

        <!-- 元信息行（内容区之后常驻显示）：标签 #tag + 日程 @date，长内容/多标签也不挤标题行 -->
        <div v-if="(task.tags && task.tags.length) || task.schedule" class="task-meta">
            <span v-if="task.tags && task.tags.length" class="meta-tags">
                <span v-for="tag in task.tags" :key="tag" class="meta-tag">#{{ tag }}</span>
            </span>
            <span v-if="task.schedule && scheduleView" class="meta-schedule" :class="'sch-' + scheduleView.status">
                <span class="meta-sch-icon">◷</span>{{ scheduleView.text }}
                <span v-if="task.schedule.repeat" class="meta-repeat">·{{ REPEAT_LABEL[task.schedule.repeat] }}</span>
                <span v-if="scheduleView.expired" class="expired-indicator">{{ t('task.expired') }}</span>
            </span>
        </div>

        <!-- Config panel -->
        <div v-if="task.configState" class="config-panel">
          <!-- 面板标题：明确当前正在配置什么（◷ 日程 / ! 优先级 / # 标签） -->
          <div class="config-header">
            <span class="config-header-icon" :class="configHeaderInfo.cls">{{ configHeaderInfo.icon }}</span>
            <span class="config-header-title">{{ configHeaderInfo.title }}</span>
            <!-- 三段位置指示：J 下一段 / K 上一段，当前段点亮（面板一次只展开一段，看得出还有另外两段） -->
            <span class="config-sections">
              <span class="config-sections-keys">J/K</span>
              <span v-for="sec in CONFIG_SECTIONS" :key="sec.key" class="config-section"
                :class="{ on: task.configState?.startsWith(sec.key) }">{{ sec.icon }}</span>
            </span>
            <span v-if="configHeaderInfo.phase" class="config-header-phase">{{ configHeaderInfo.phase }}</span>
          </div>
          <!-- Schedule -->
          <template v-if="task.configState === 'schedule-select' || task.configState === 'schedule-edit'">
            <div v-if="task.configState === 'schedule-edit'">
              <div class="config-input-row">
                <span class="config-input-icon">◷</span>
                <input ref="scheduleInputRef" v-model="scheduleInputValue" class="config-input" spellcheck="false"
                  :placeholder="t('config.schedulePlaceholder')"
                  @compositionstart="configComposing = true" @compositionend="configComposing = false"
                  @keydown.tab.prevent="completeScheduleInput"
                  @keydown.enter.stop="saveScheduleInput" @keydown.escape.stop="cancelScheduleInput" />
              </div>
              <!-- 格式展示：可接受的写法（程序员友好的文档式提示） -->
              <div class="config-input-hint" v-html="t('config.scheduleFormats')"></div>
              <!-- 实时预览：解析成功即显示最终日程（所见即所得）；含关键字/非法输入红色提示 -->
              <div v-if="schedulePreview" class="config-input-preview" :class="{ 'is-error': schedulePreviewError }">{{ schedulePreviewError ? '✗ ' : '→ ' }}{{ schedulePreview }}</div>
            </div>
            <div v-else class="config-pills">
              <span class="config-pill" :class="{ 'nav-active': navOn('schedule-select', 1) }"><kbd>1</kbd> {{ t('config.today') }}</span>
              <span class="config-pill" :class="{ 'nav-active': navOn('schedule-select', 2) }"><kbd>2</kbd> {{ t('config.tomorrow') }}</span>
              <span class="config-pill" :class="{ 'nav-active': navOn('schedule-select', 3) }"><kbd>3</kbd> {{ t('config.nextWeek') }}</span>
              <span class="config-pill config-pill-enter" :class="{ 'nav-active': navOn('schedule-select', 4) }"><kbd>⏎</kbd> {{ t('config.custom') }}</span>
            </div>
          </template>
          <!-- Priority -->
          <template v-else-if="task.configState === 'priority-select'">
            <div class="config-pills">
              <span class="config-pill priority-p1" :class="{ 'nav-active': navOn('priority-select', 1) }"><kbd>1</kbd> !!! {{ t('config.high') }}</span>
              <span class="config-pill priority-p2" :class="{ 'nav-active': navOn('priority-select', 2) }"><kbd>2</kbd> !! {{ t('config.medium') }}</span>
              <span class="config-pill priority-p3" :class="{ 'nav-active': navOn('priority-select', 3) }"><kbd>3</kbd> ! {{ t('config.low') }}</span>
            </div>
          </template>
          <!-- Tags -->
          <template v-else-if="task.configState === 'tags-select' || task.configState === 'tags-edit'">
            <div v-if="task.tags?.length" class="config-tags-display">
              <span v-for="(tag, i) in task.tags" :key="tag" class="config-tag"
                  :class="{ 'nav-active': navOn('tags-select', i + 1) }">
                <span class="config-tag-idx">{{ i + 1 }}</span>
                <span class="config-tag-name">#{{ tag }}</span>
              </span>
            </div>
            <span v-else class="config-empty-hint">{{ t('config.noTags') }}</span>
            <div v-if="task.configState === 'tags-edit'" class="config-input-row">
              <span class="config-input-icon">#</span>
              <input ref="tagInputRef" v-model="tagInputValue" class="config-input" spellcheck="false"
                :placeholder="t('config.tagPlaceholder')"
                @compositionstart="configComposing = true" @compositionend="configComposing = false"
                @keydown.enter.stop="saveTagInput" @keydown.escape.stop="cancelTagInput" />
            </div>
            <div v-else class="config-pills" style="margin-top:6px">
              <span class="config-pill config-pill-enter" :class="{ 'nav-active': navOn('tags-select', (task.tags?.length || 0) + 1) }"><kbd>⏎</kbd> {{ t('config.add') }}</span>
            </div>
          </template>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, nextTick, watchEffect, computed } from 'vue';
import { Task, TaskState, TaskPriority, normalizeTag } from '../domain/task';
import { REPEAT_LABEL } from '../domain/schedule';
import { getScheduleDisplay, getScheduleDisplayText, isScheduleExpired, parseScheduleFromString } from '../utils/schedule-helper';
import { getCurrentDate } from '../utils/date-formatter';
import TaskContent from './TaskContent.vue';
import type { ContentGeometry } from '../utils/content-geometry';
import { useTaskState } from '../composables/use-task-state';
import { t } from '../i18n';
import { useNow } from '../composables/use-now';

interface Props {
    task: Task;
    index: number;

    searchTerm?: string;
    /** 是否为当前定位组的主任务（组首）——行背景淡绿强调主次 */
    isGroupLeader?: boolean;
}

interface Emits {
    (e: 'title-input', value: string, task: Task): void;
    (e: 'cursor-update', event: Event, task: Task): void;
    (e: 'content-keydown', event: KeyboardEvent, task: Task): void;
    (e: 'content-input', value: string, task: Task, offset: number): void;
    (e: 'content-geometry', geometry: ContentGeometry): void;
    (e: 'textarea-ref', taskId: number, textarea: HTMLTextAreaElement | null): void;
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
// 分钟时钟：Today/过期标记跨午夜、过点后自动刷新
const now = useNow();

/** meta 行日程：已完成的任务不算过期（不标红、不挂 expired） */
const scheduleView = computed(() => {
    const s = props.task.schedule;
    if (!s) return null;
    const d = getScheduleDisplay(s, now.value);
    const done = props.task.completed;
    return {
        text: d.text,
        status: done && d.status === 'overdue' ? 'normal' : d.status,
        expired: !done && isScheduleExpired(s, now.value),
    };
});

// 配置面板 nav 高亮序号（0 = 未进入 nav）：j/k/数字导航、Enter 选中、x 删除高亮标签
const { configNavIndex } = useTaskState();

/** 配置面板 nav 态高亮：section 匹配且序号命中（j/k 导航、Enter 选中） */
const navOn = (section: string, index: number) =>
    props.task.configState === section && configNavIndex.value === index;

const titleEditRef = ref<HTMLInputElement | null>(null);

// 输入法组合状态追踪
const isComposing = ref(false);
/** 配置输入框（schedule/tags）的 IME 组合态：组合期间 Enter 是选字确认，不得触发保存 */
const configComposing = ref(false);

const handleTitleInput = (event: Event) => {
    const target = event.target as HTMLInputElement;
    emit('title-input', target.value, props.task);
};

const handleTitleKeydown = (event: KeyboardEvent) => {
    // 程序化测试事件的字符输入由 TestClient 统一模拟（value 更新 + input 事件），
    // 这里不再重复插入字符（双重插入是旧测试路径字符翻倍的根源）；
    // 只阻止程序化事件的默认行为，真实输入走浏览器原生路径。
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isTrusted) {
        event.preventDefault();
    }
};

// 输入法组合开始
const handleCompositionStart = () => {
    isComposing.value = true;
};

// 输入法组合结束
const handleCompositionEnd = () => {
    isComposing.value = false;
};

const stopTitleEditing = () => {
    // 标题编辑停止逻辑由父组件处理
};

const handleCursorUpdate = (event: Event) => {
    emit('cursor-update', event, props.task);
};

const handleContentKeydown = (event: KeyboardEvent) => {
    emit('content-keydown', event, props.task);
};

const handleContentInput = (value: string, offset: number) => {
    emit('content-input', value, props.task, offset);
};

const handleTextareaRef = (taskId: number, textarea: HTMLTextAreaElement | null) => {
    emit('textarea-ref', taskId, textarea);
};

// schedule 时间输入
const scheduleInputRef = ref<HTMLInputElement>();
const scheduleInputValue = ref('');

watchEffect(() => {
  if (props.task.configState === 'schedule-edit') {
    scheduleInputValue.value = '';
    nextTick(() => scheduleInputRef.value?.focus());
  }
});

/** 是否含关键字（自定义输入仅支持数字日期/时间格式；tomorrow 等走快捷 pill） */
const scheduleInputHasKeyword = computed(() => /[a-zA-Z]/.test(scheduleInputValue.value.trim()));

/** 实时预览：数字可解析 → 最终日程文案；含关键字/非法数字 → 红色提示（所见即所得） */
const schedulePreviewError = computed(() => {
  const val = scheduleInputValue.value.trim();
  if (!val) return false;
  if (scheduleInputHasKeyword.value) return true;
  return !parseScheduleFromString(val);
});

const schedulePreview = computed(() => {
  const val = scheduleInputValue.value.trim();
  if (!val) return '';
  if (scheduleInputHasKeyword.value) return 'numbers only: YYYY-MM-DD [HH:MM]';
  const s = parseScheduleFromString(val);
  return s ? getScheduleDisplayText(s) : 'invalid date/time';
});

/** Tab 数字补全：日期前缀 → 今天日期；完整日期 → 补默认 10:00；小时前缀 → 补 :00 */
const completeScheduleInput = () => {
  const cur = scheduleInputValue.value.trim();
  if (!cur) {
    scheduleInputValue.value = getCurrentDate();
    return;
  }
  const today = getCurrentDate(); // 2026-08-14
  const todayCompact = today.replace(/-/g, ''); // 20260814
  // 纯数字且是今天紧凑日期的前缀 → 补全为今天（带分隔符）
  if (/^\d{1,7}$/.test(cur) && todayCompact.startsWith(cur)) {
    scheduleInputValue.value = today;
    return;
  }
  // 完整日期 → 追加默认时间 10:00
  if (/^\d{4}-\d{2}-\d{2}$/.test(cur)) {
    scheduleInputValue.value = `${cur} 10:00`;
    return;
  }
  // 日期 + 小时前缀 → 补 :00
  if (/^\d{4}-\d{2}-\d{2} \d{1,2}$/.test(cur)) {
    scheduleInputValue.value = `${cur}:00`;
    return;
  }
  // 纯小时（今日时间）→ HH:00
  if (/^\d{1,2}$/.test(cur)) {
    scheduleInputValue.value = `${cur.padStart(2, '0')}:00`;
    return;
  }
};

const saveScheduleInput = () => {
  // 输入法选字确认的 Enter 不保存
  if (configComposing.value) return;
  const val = scheduleInputValue.value.trim();
  if (!val) {
    useTaskState().taskDataManager.setConfigState(props.task.id, 'schedule-select');
    return;
  }
  // 仅数字格式：关键字/非法输入不保存，留在编辑态（预览行红色提示）
  if (scheduleInputHasKeyword.value) return;
  const s = parseScheduleFromString(val);
  if (!s) return;
  const tdm = useTaskState().taskDataManager;
  tdm.updateTaskProperty(props.task.id, 'schedule', s);
  tdm.setConfigState(props.task.id, 'schedule-select');
};

const cancelScheduleInput = () => {
  useTaskState().taskDataManager.setConfigState(props.task.id, 'schedule-select');
};

// tag 输入
const tagInputRef = ref<HTMLInputElement>();
const tagInputValue = ref('');

watchEffect(() => {
  if (props.task.configState === 'tags-edit') {
    tagInputValue.value = '';
    nextTick(() => tagInputRef.value?.focus());
  }
});

const saveTagInput = () => {
  // 输入法选字确认的 Enter 不保存
  if (configComposing.value) return;
  const val = normalizeTag(tagInputValue.value);
  if (val) {
    const tdm = useTaskState().taskDataManager;
    const currentTags = props.task.tags || [];
    if (!currentTags.includes(val)) {
      tdm.updateTaskProperty(props.task.id, 'tags', [...currentTags, val]);
    }
  }
  useTaskState().taskDataManager.setConfigState(props.task.id, 'tags-select');
};

const cancelTagInput = () => {
  useTaskState().taskDataManager.setConfigState(props.task.id, 'tags-select');
};

// 标题搜索高亮：安全转义后包裹 <mark>，避免 XSS
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c] as string));
}

function highlightTitle(title: string): string {
  if (!title) return t('task.noTitle');
  const escaped = escapeHtml(title);
  const term = (props.searchTerm || '').trim();
  if (!term) return escaped;
  const escapedTerm = escapeHtml(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escapedTerm) return escaped;
  try {
    return escaped.replace(new RegExp(escapedTerm, 'gi'), m => `<mark>${m}</mark>`);
  } catch {
    return escaped;
  }
}

const getPriorityClass = (priority?: TaskPriority) => {
    switch (priority) {
        case TaskPriority.HIGH:
            return 'priority-high';
        case TaskPriority.MEDIUM:
            return 'priority-medium';
        case TaskPriority.LOW:
            return 'priority-low';
        default:
            return '';
    }
};

// 古早命令行符号约定：优先级默认空，仅手动设置后显示（!!! 高 / !! 中 / ! 低）
const getPriorityMark = (priority?: TaskPriority): string => {
    switch (priority) {
        case TaskPriority.HIGH:
            return '!!!';
        case TaskPriority.MEDIUM:
            return '!!';
        case TaskPriority.LOW:
            return '!';
        default:
            return '';
    }
};

// 配置面板标题：符号即语义，明确当前配置项；phase 区分 select / edit 阶段
const CONFIG_SECTIONS = [
    { key: 'schedule', icon: '◷' },
    { key: 'priority', icon: '!' },
    { key: 'tags', icon: '#' },
] as const;

const configHeaderInfo = computed(() => {
    const cs = props.task.configState;
    switch (cs) {
        case 'schedule-select':
            return { icon: '◷', cls: 'cfg-schedule', title: t('config.schedule'), phase: '' };
        case 'schedule-edit':
            return { icon: '◷', cls: 'cfg-schedule', title: t('config.schedule'), phase: 'EDIT' };
        case 'priority-select':
            return { icon: '!', cls: 'cfg-priority', title: t('config.priority'), phase: '' };
        case 'tags-select':
            return { icon: '#', cls: 'cfg-tags', title: t('config.tags'), phase: '' };
        case 'tags-edit':
            return { icon: '#', cls: 'cfg-tags', title: t('config.tags'), phase: 'EDIT' };
        default:
            return { icon: '', cls: '', title: '', phase: '' };
    }
});

// 使用 watchEffect 来监听任务状态，确保在组件挂载时也能正确设置焦点
watchEffect(() => {
    if (props.task.status === TaskState.TITLE_EDITING && props.task.selected) {
        nextTick(() => {
            if (titleEditRef.value) {
                titleEditRef.value.focus();
                // 将光标移到末尾
                titleEditRef.value.setSelectionRange(titleEditRef.value.value.length, titleEditRef.value.value.length);
            } else {
                // 如果 ref 还不可用，再等一个 tick
                setTimeout(() => {
                    if (titleEditRef.value) {
                        titleEditRef.value.focus();
                        titleEditRef.value.setSelectionRange(titleEditRef.value.value.length, titleEditRef.value.value.length);
                    }
                }, 10);
            }
        });
    }
});
</script>

<style scoped>
.task-container {
    margin-bottom: 4px;
    position: relative;
}

.task-line {
    position: relative;
    display: flex;
    align-items: center;
    min-height: 28px;
    padding: 4px 10px 4px 6px;
    box-sizing: border-box;
    border-radius: 3px;
    margin-bottom: 2px;
}

.task-line:hover {
    background: var(--bg-hover);
}

.task-line.selected {
    background: var(--bg-selected);
    color: var(--text-bright);
}

.task-line.selected::before {
    content: '›';
    position: absolute;
    left: 4px; /* task-line 已整体右移（container margin），› 即在缩进行首 */
    top: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    line-height: 1;
    color: var(--accent);
    font-weight: 700;
    font-size: 15px;
}

/* 子任务次级感：行号弱化（轻量辅助，不破坏统一） */
.task-line.subtask .line-number {
    color: var(--text-3);
}

/* 主次弱提示：仅当主任务【未选中】（即子任务被选中定位到本组）时，
   主任务行极淡绿底——'主'的区域暗示；主任务自己选中时保留正常选中高亮 */
.task-line.group-leader:not(.selected) {
    background: rgba(89, 217, 138, 0.035);
}

.task-line.completed {
    opacity: 0.6;
}

.task-line.completed .task-title {
    text-decoration: line-through;
    color: var(--text-dim);
}

.line-number {
    width: 40px;
    text-align: right;
    color: var(--ln);
    font-size: 12px;
    margin-right: 8px;
    user-select: none;
    flex-shrink: 0;
}

.task-line.selected .line-number {
    color: var(--ln-selected);
}

.line-content {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    min-width: 0;
    overflow: hidden;
}

.status-indicator {
    width: 2ch;
    flex-shrink: 0;
    text-align: center;
    font-size: 12px;
    line-height: 1;
    color: var(--text-dim);
}

.status-indicator.done {
    color: var(--check);
    font-weight: 700;
}

.flag-indicator {
    color: var(--flag);
    margin-left: auto;
    width: 14px;
    flex-shrink: 0;
    font-size: 12px;
    line-height: 1;
}

.priority-indicator {
    font-size: 10px;
    font-weight: bold;
    width: 3ch;
    text-align: center;
    white-space: nowrap;
    flex-shrink: 0;
}

.priority-high {
    color: var(--p1);
}

.priority-medium {
    color: var(--p2);
}

.priority-low {
    color: var(--p3);
}

.editing-inline {
    flex: 1;
}

.title-editor {
    background: var(--bg-input);
    border: 1px solid var(--border-strong);
    color: var(--text);
    padding: 2px 4px;
    border-radius: 2px;
    font-family: inherit;
    font-size: inherit;
    width: 100%;
    min-width: 200px;
    box-sizing: border-box;
}

.title-editor:focus {
    outline: none;
    border-color: var(--title-editor-focus);
    background: var(--bg-content);
}

.task-title {
    color: var(--text);
    flex: 1;
    min-width: 0;
    word-wrap: break-word;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.task-title :deep(mark) {
    background: var(--accent);
    color: var(--accent-contrast);
    border-radius: 2px;
    padding: 0 1px;
}

/* 元信息行：内容区之后常驻显示，与内容区同左缩进 */
.task-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin: 0 8px 4px 58px;
    padding: 0 14px;
    font-size: 11px;
    font-family: 'SF Mono', 'Monaco', 'Inconsolata', monospace;
    color: var(--text-3);
}

.meta-tags {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
}

.meta-tag {
    color: var(--tag);
    font-size: 11px;
}

.meta-sch-icon {
    margin-right: 2px;
}

.meta-schedule {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--schedule);
    font-size: 12px;
    white-space: nowrap;
}

/* 日程提醒状态色（柔和色相，可区分但不扎眼）：
   today=今天（柔绿）/ overdue=过期（柔红）/
   upcoming=未来7天内（柔琥珀）/ normal=远期（灰） */
.meta-schedule.sch-today {
    color: var(--sch-today);
}
.meta-schedule.sch-overdue {
    color: var(--sch-overdue);
}
.meta-schedule.sch-upcoming {
    color: var(--sch-upcoming);
}

/* 重复标记：比日程文字更淡的辅助信息 */
.meta-repeat {
    color: var(--text-3);
    font-size: 11px;
}

.config-input-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 0;
}

.config-input-icon {
  font-size: 13px;
  flex-shrink: 0;
}

.config-input {
  flex: 1;
  padding: 4px 10px;
  border: 1px solid var(--accent);
  border-radius: 4px;
  background: var(--surface-input);
  color: var(--text);
  font-size: 13px;
  font-family: 'SF Mono', 'Monaco', 'Inconsolata', monospace;
  min-width: 0;
  box-shadow: 0 0 0 2px var(--input-focus);
}

.config-input::placeholder {
  color: var(--text-3);
  font-style: italic;
}

/* 格式展示行：可接受的写法（文档式等宽提示，kbd 高亮） */
.config-input-hint {
  margin: 6px 0 0 26px;
  font-size: 10px;
  color: var(--text-3);
  font-family: var(--mono);
  line-height: 1.8;
}

.config-input-hint :deep(kbd) {
  font-size: 9px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--config-kbd-bg);
  color: var(--config-kbd-fg);
  margin: 0 2px;
}

/* 实时预览：解析成功即展示最终日程（磷光绿，所见即所得） */
.config-input-preview {
  margin: 4px 0 0 26px;
  font-size: 12px;
  font-family: var(--mono);
  color: var(--accent-bright);
}

.config-input-preview.is-error {
  color: var(--p1);
}

.config-input:focus {
  outline: none;
}

/* Config panel */
.config-panel {
  margin: 2px 8px 6px 58px;
  padding: 8px 12px;
  background: var(--config-bg);
  border: 1px solid var(--config-border);
  border-radius: 6px;
  animation: cfgIn 0.15s var(--ease);
}

/* 面板标题条：等宽加粗、底部细分隔线，图标用对应符号色 */
.config-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--config-border);
  font-family: 'SF Mono', 'Monaco', 'Inconsolata', monospace;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.05em;
}

.config-header-icon {
  width: 18px;
  text-align: center;
  font-size: 13px;
}

.config-header-icon.cfg-schedule { color: var(--schedule); }
.config-header-icon.cfg-priority { color: var(--p2); }
.config-header-icon.cfg-tags { color: var(--tag); }

.config-header-title {
  color: var(--text);
}

.config-sections {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--text-dim); /* 提示文字也要 ≥ 4.5:1（--text-faint 在浅色底只有约 2.5:1） */
}

.config-sections-keys {
  font-size: 10px;
  letter-spacing: 0.06em;
}

.config-section.on {
  color: var(--accent);
  font-weight: 600;
}

.config-header-phase {
  font-size: 10px;
  font-weight: 400;
  color: var(--mode-lastline);
  letter-spacing: 0.08em;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
}

@keyframes cfgIn {
  from { opacity: 0; transform: translateY(-3px); }
  to { opacity: 1; transform: none; }
}

.config-pills {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.config-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 5px;
  background: var(--pill-bg);
  border: 1px solid transparent;
  font-size: 12px;
  font-family: var(--ui);
  color: var(--text-2);
  transition: background 100ms, color 100ms;
  cursor: default;
}

.config-pill:hover {
  background: var(--pill-hover);
  color: var(--text);
}

/* nav 态高亮：j/k 导航到的选项（Enter 选中），磷光绿描边 + 淡底 */
.config-pill.nav-active {
  border-color: var(--accent);
  background: var(--accent-dim);
  color: var(--accent-bright);
}

.config-pill-enter {
  background: var(--accent-dim);
  color: var(--accent-bright);
}

.config-pill kbd {
  font-family: 'SF Mono', 'Monaco', monospace;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--pill-kbd-bg);
  color: var(--text-3);
}

.config-pill-enter kbd {
  background: var(--pill-enter-kbd-bg);
  color: var(--pill-enter-kbd-fg);
}

.priority-p1 { color: var(--pill-p1-fg); background: var(--pill-p1-bg); }
.priority-p1:hover { background: var(--pill-p1-hover); }
.priority-p2 { color: var(--pill-p2-fg); background: var(--pill-p2-bg); }
.priority-p2:hover { background: var(--pill-p2-hover); }
.priority-p3 { color: var(--pill-p3-fg); background: var(--pill-p3-bg); }
.priority-p3:hover { background: var(--pill-p3-hover); }


.config-tags-display {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.config-tag {
  padding: 2px 8px;
  border-radius: 4px;
  background: var(--accent-dim);
  color: var(--accent-bright);
  font-size: 12px;
  font-family: var(--ui);
  border: 1px solid transparent;
}

/* 序号前缀：提示数字直达（按 N 跳转到第 N 个标签，x 删除高亮标签）的目标编号 */
.config-tag-idx {
  color: var(--text-3);
  font-family: var(--mono);
  font-size: 10px;
  margin-right: 5px;
}

.config-tag-name {
  color: var(--accent-bright);
}

/* nav 态高亮（标签 chip，数字/j/k 导航）：磷光绿实线框，x 删除该标签 */
.config-tag.nav-active {
  border-color: var(--accent);
}


.config-empty-hint {
  color: var(--text-3);
  font-size: 12px;
  font-family: var(--ui);
  align-self: center;
}


.expired-indicator {
    color: var(--p1);
    font-size: 11px;
    font-style: italic;
}
.task-line.content-active { background: transparent; }
.task-line.content-active::before { opacity: 0.35; }
.task-line.content-active .task-title { color: var(--text-2); }
.task-line.content-active .line-number { color: var(--text-3); }
</style>
