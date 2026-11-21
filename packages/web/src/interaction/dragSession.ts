/**
 * Текущее перетаскивание: Esc отменяет его раньше, чем снимается выделение.
 * Модуль хранит только функцию отмены, поэтому обработчик клавиш не знает о деталях холста.
 */
let cancelCurrent: (() => void) | null = null;

export function beginDragSession(cancel: () => void): void {
  cancelCurrent = cancel;
}

export function endDragSession(): void {
  cancelCurrent = null;
}

/** Отменяет перетаскивание, если оно идёт. Возвращает true, если отмена состоялась. */
export function cancelDragSession(): boolean {
  if (cancelCurrent === null) return false;
  const cancel = cancelCurrent;
  cancelCurrent = null;
  cancel();
  return true;
}
