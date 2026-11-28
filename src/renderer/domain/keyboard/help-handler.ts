/**
 * 帮助模式处理器
 */

import { Store } from '../state/store';

export class HelpModeHandler {
  private keySequence: string = '';

  handleKey(event: KeyboardEvent, taskDataManager: Store): boolean {
    event.preventDefault();

    // 处理多键序列
    this.keySequence += event.key;

    // 检查gg序列
    if (this.keySequence === 'gg') {
      this.keySequence = '';
      this.scrollHelpPanelToTop();
      return true;
    }

    // 单键处理（vim 分页习惯：Ctrl-D/U 半屏、Ctrl-F/B 与 Space 整屏、q 关闭；方向键/翻页键同样可用）
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && (event.key === 'd' || event.key === 'u')) {
      this.keySequence = '';
      this.scrollHelpPanelByPage(event.key === 'd' ? 0.5 : -0.5);
      return true;
    }
    if (ctrl && (event.key === 'f' || event.key === 'b')) {
      this.keySequence = '';
      this.scrollHelpPanelByPage(event.key === 'f' ? 1 : -1);
      return true;
    }
    switch (event.key) {
      case 'j':
      case 'ArrowDown':
        this.keySequence = '';
        this.scrollHelpPanel('down');
        return true;
      case 'k':
      case 'ArrowUp':
        this.keySequence = '';
        this.scrollHelpPanel('up');
        return true;
      case ' ':
      case 'PageDown':
        this.keySequence = '';
        this.scrollHelpPanelByPage(1);
        return true;
      case 'PageUp':
        this.keySequence = '';
        this.scrollHelpPanelByPage(-1);
        return true;
      case 'G':
        this.keySequence = '';
        this.scrollHelpPanelToBottom();
        return true;
      case 'g':
        // 等待第二个g键
        return true;
      case '?':
      case 'q':
      case 'Escape':
        this.keySequence = '';
        taskDataManager.toggleHelp();
        return true;
      default:
        // 其他键重置序列
        this.keySequence = '';
        return true;
    }
  }

  private scrollHelpPanel(direction: 'up' | 'down'): void {
    const helpContent = document.querySelector('.help-body');
    if (helpContent) {
      const scrollAmount = direction === 'down' ? 50 : -50;
      helpContent.scrollTop += scrollAmount;
    }
  }

  /** 按可视高度的比例翻页（0.5 = 半屏） */
  private scrollHelpPanelByPage(fraction: number): void {
    const helpContent = document.querySelector('.help-body');
    if (helpContent) {
      helpContent.scrollTop += Math.round(helpContent.clientHeight * fraction);
    }
  }

  private scrollHelpPanelToBottom(): void {
    const helpContent = document.querySelector('.help-body');
    if (helpContent) {
      helpContent.scrollTop = helpContent.scrollHeight;
    }
  }

  private scrollHelpPanelToTop(): void {
    const helpContent = document.querySelector('.help-body');
    if (helpContent) {
      helpContent.scrollTop = 0;
    }
  }
}
