/** DOM geometry belongs to the editor; offsets are UTF-16, shared with the textarea. */
export interface ContentGeometry {
  taskId: number;
  top: number;
  bottom: number;
  lineHeight: number;
}

export type ContentScrollMode = 'nearest' | 'center' | 'top' | 'bottom';

export function contentScrollTop(
  current: number, height: number, scrollHeight: number,
  caretTop: number, caretBottom: number, lineHeight: number,
  mode: ContentScrollMode = 'nearest',
): number {
  const margin = Math.min(3 * lineHeight, height / 4);
  let target = current;
  if (mode === 'center') target = (caretTop + caretBottom - height) / 2;
  else if (mode === 'top') target = caretTop;
  else if (mode === 'bottom') target = caretBottom - height;
  else if (caretTop < current + margin) target = caretTop - margin;
  else if (caretBottom > current + height - margin) target = caretBottom - height + margin;
  return Math.max(0, Math.min(Math.max(0, scrollHeight - height), target));
}
