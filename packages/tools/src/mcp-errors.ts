/** Коды структурированных ошибок инструментов MCP. */
export type ToolErrorCode =
  | 'INVALID_FILE_NAME'
  | 'FILE_NOT_FOUND'
  | 'NOT_REGULAR_FILE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_ENCODING'
  | 'REVISION_MISMATCH'
  | 'PARSE_ERROR'
  | 'EDIT_REJECTED'
  | 'SCHEME_REQUIRED'
  | 'SCHEME_NOT_FOUND'
  | 'WRITE_DISABLED'
  | 'CONFIRMATION_REQUIRED'
  | 'PRINT_VALIDATION_FAILED'
  | 'LAYOUT_FAILED'
  | 'IO_ERROR'
  | 'INTERNAL_ERROR';

/**
 * Ожидаемая ошибка инструмента. Обработчик превращает её в результат с isError: true
 * и структурированным описанием `{ error: { code, message, ...details } }`.
 */
export class ToolFailure extends Error {
  readonly code: ToolErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ToolErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ToolFailure';
    this.code = code;
    this.details = details;
  }
}
