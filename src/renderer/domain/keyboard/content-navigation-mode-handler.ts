/** Keyboard routing for the content buffer; parsing and edits stay independent of DOM. */
import type { ModeHandler } from './base-handler';
import type { Store } from '../state/store';
import { ContentCommandParser } from './content-command';
import { readSystemClipboard } from '../../utils/clipboard';
import { t } from '../../i18n';

export type ContentScrollMode = 'nearest' | 'center' | 'top' | 'bottom';

export class ContentNavigationModeHandler implements ModeHandler {
  private parser = new ContentCommandParser();
  private taskId: number | undefined;
  private scroll?: (mode: ContentScrollMode) => void;
  private page?: (direction: 1 | -1) => void;

  setScrollCallback(callback: (mode: ContentScrollMode) => void): void { this.scroll = callback; }
  setPageScrollCallback(callback: (direction: 1 | -1) => void): void { this.page = callback; }

  handleKey(event: KeyboardEvent, key: string, store: Store, _isInInputField: boolean): boolean {
    if (event.isComposing || event.keyCode === 229 || store.state.contentComposing) return false;
    const currentId = store.manager.list.selected?.id;
    if (currentId !== this.taskId || (this.parser.showcmd && !store.state.contentCommand)) this.parser.reset();
    this.taskId = currentId;

    // A visual edit acts on the already-resolved selection, not a new operator motion.
    if (store.state.visual.active && !this.parser.showcmd && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (['Escape', 'x', 'd', 'y', 'c', 'p', 'P'].includes(key)) {
        event.preventDefault();
        if (key === 'Escape') store.endVisual();
        else if (key === 'y') store.copyVisual();
        else if (key === 'c') store.changeVisual();
        else if (key === 'p' || key === 'P') this.paste(store, key === 'P');
        else store.deleteVisual();
        return true;
      }
    }

    const result = this.parser.feed(key, { ctrlKey: event.ctrlKey, altKey: event.altKey, metaKey: event.metaKey });
    if (result.kind === 'ignored') return false;
    event.preventDefault();
    store.setContentCommand(result.kind === 'pending' ? result.showcmd : '');
    if (result.kind === 'unsupported') {
      store.setFlashMessage(t('flash.contentUnsupported'));
      return true;
    }
    if (result.kind !== 'command') return true;
    const command = result.command;
    if (store.state.visual.active && !['move', 'visual', 'scroll', 'page', 'help'].includes(command.kind)) {
      store.setFlashMessage(t('flash.contentUnsupported'));
      return true;
    }
    switch (command.kind) {
      case 'exit': store.transition('Escape'); break;
      case 'help': store.toggleHelp('content'); break;
      case 'scroll': this.scroll?.(command.align); break;
      case 'page':
        // The viewport adapter derives half-page line counts; the domain never selects a task here.
        for (let i = 0; i < Math.min(command.count, store.manager.list.selected?.content.split('\n').length ?? 1); i++) this.page?.(command.direction);
        break;
      case 'paste': this.paste(store, command.before); break;
      default: store.executeContentCommand(command);
    }
    return true;
  }

  private paste(store: Store, before: boolean): void {
    const context = store.captureContentContext();
    const apply = (text: string | null) => {
      if (context !== store.captureContentContext()) {
        store.setFlashMessage(t('flash.contentPasteCancelled'));
        return;
      }
      const fallback = store.getContentClipboard();
      const fromYank = fallback && (!text || text === fallback.text || text === fallback.text + '\n');
      store.pasteContent(fromYank ? fallback!.text : text || fallback?.text || '', before, !!fromYank && !!fallback?.isLine);
    };
    const result = readSystemClipboard();
    if (result === null) apply(null);
    else void result.then(apply, () => apply(null));
  }

  dispose(): void { this.parser.reset(); this.taskId = undefined; }
}
