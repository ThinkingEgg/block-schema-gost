/**
 * Запрос фокуса в главное поле панели свойств (двойной щелчок, Enter, вставка).
 * Запрос, сделанный до монтирования панели, выполняется при её появлении.
 */
export class FocusBus {
  private pending = false;
  private listener: (() => void) | null = null;

  request(): void {
    this.pending = true;
    this.listener?.();
  }

  /** Подписка панели; возвращает функцию отписки. */
  attach(listener: () => void): () => void {
    this.listener = listener;
    return () => {
      if (this.listener === listener) this.listener = null;
    };
  }

  /** Забирает запрос: true, если он был. */
  take(): boolean {
    const had = this.pending;
    this.pending = false;
    return had;
  }
}
