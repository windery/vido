/**
 * 内容编辑模式处理器
 */

import { ModeHandler } from './base-handler';
import { Store } from '../state/store';

export class ContentEditModeHandler implements ModeHandler {
  handleKey(
    event: KeyboardEvent,
    key: string,
    taskDataManager: Store,
    _isInInputField: boolean
  ): boolean {
    if (key === 'Escape') {
      event.preventDefault();
      // 从内容编辑模式退出到内容导航模式；vim 语义：Esc 后光标左移一格落在最后输入的字符上（行首不动）
      this.stepCursorBackOnEscape();
      this.saveCursorPosition();

      // 获取当前活动的textarea
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLTextAreaElement) {
        // 保持可编辑使 caret 可见（readonly 元素不渲染光标）；块光标样式由 .content-nav 类提供
        activeElement.classList.add('content-nav');
      }

      // 进行状态转换
      taskDataManager.transition('Escape');

      return true;
    }
    return false; // 其他按键让输入框正常处理
  }

  private stepCursorBackOnEscape(): void {
    const el = document.activeElement;
    if (!(el instanceof HTMLTextAreaElement)) return;
    const pos = el.selectionStart;
    if (pos !== el.selectionEnd || pos === 0 || el.value[pos - 1] === '\n') return;
    // 代理对（emoji 等）占两个 UTF-16 单元，整体回退
    const low = el.value.charCodeAt(pos - 1);
    const step = pos >= 2 && low >= 0xdc00 && low <= 0xdfff ? 2 : 1;
    el.setSelectionRange(pos - step, pos - step);
  }

  private saveCursorPosition(): void {
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLTextAreaElement) {
      const selectionStart = activeElement.selectionStart;
      const content = activeElement.value;

      const lines = content.substring(0, selectionStart).split('\n');
      const cursorLine = lines.length - 1;
      const cursorColumn = lines[lines.length - 1].length;

      // 触发保存光标位置事件
      const event = new CustomEvent('save-cursor-position', {
        detail: {
          taskId: parseInt(
            activeElement
              .closest('[data-task-id]')
              ?.getAttribute('data-task-id') || '0'
          ),
          cursorLine,
          cursorColumn,
        },
      });
      document.dispatchEvent(event);
    }
  }

  dispose(): void {}

  private blurInputFields(): void {
    const activeElement = document.activeElement;
    if (
      activeElement instanceof HTMLInputElement ||
      activeElement instanceof HTMLTextAreaElement
    ) {
      activeElement.blur();
    }
  }
}
