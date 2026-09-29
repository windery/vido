import type { ModeHandler } from './base-handler';
import type { Store } from '../state/store';

/** Native textarea input owns INSERT; only an ordinary Esc returns to NORMAL. */
export class ContentEditModeHandler implements ModeHandler {
  handleKey(event: KeyboardEvent, key: string, store: Store, _isInInputField: boolean): boolean {
    if (event.isComposing || event.keyCode === 229 || store.state.contentComposing) return false;
    if (key !== 'Escape') return false;
    event.preventDefault();
    const textarea = document.activeElement;
    const task = store.manager.list.selected;
    if (task && textarea instanceof HTMLTextAreaElement) {
      store.updateContentInput(task.id, textarea.value, textarea.selectionStart);
    }
    store.transition('Escape');
    return true;
  }
  dispose(): void {}
}
