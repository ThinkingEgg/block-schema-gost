export interface ImportWarning {
  /** Номер строки исходного кода, начиная с 1. */
  line: number;
  message: string;
}

export interface ImportResult {
  /** Проверенный текст .gost. */
  text: string;
  warnings: ImportWarning[];
}

export const MAX_SOURCE_BYTES = 256 * 1024;
