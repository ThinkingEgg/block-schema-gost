/** Коды ошибок разбивки схемы на листы. */
export type PaginationErrorCode = 'width' | 'height' | 'break' | 'routing';

/**
 * Явная ошибка разбивки на листы: раскладку нельзя выполнить без потерь, обрезки или
 * нарушения правил ГОСТ. `code` уточняет причину.
 */
export class PaginationError extends Error {
  readonly code: PaginationErrorCode;

  constructor(code: PaginationErrorCode, message: string) {
    super(message);
    this.name = 'PaginationError';
    this.code = code;
  }
}
