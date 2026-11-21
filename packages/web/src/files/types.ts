/** Содержимое файла и время его последнего изменения (мс, как File.lastModified). */
export interface FileSnapshot {
  text: string;
  modified: number;
}

/**
 * Ссылка на файл. `watchable` — файл можно читать обратно (FS Access); иначе запись — это скачивание.
 */
export interface FileRef {
  readonly name: string;
  readonly watchable: boolean;
  /** Только для watchable. */
  read(): Promise<FileSnapshot>;
  /** Возвращает новое время изменения; undefined, если его не узнать (скачивание). */
  write(text: string): Promise<{ modified: number } | undefined>;
}

export interface OpenedFile {
  ref: FileRef;
  text: string;
  /** Время изменения при открытии; для не watchable не используется. */
  modified: number;
}

/**
 * Файловые операции приложения. Единственная точка, которую подменяют в тестах.
 * `pickOpen` и `pickSave` возвращают null, если пользователь отменил выбор.
 */
export interface FileService {
  readonly supportsWatch: boolean;
  pickOpen(): Promise<OpenedFile | null>;
  pickSave(suggestedName: string): Promise<FileRef | null>;
}

/** Убирает BOM и приводит переводы строк к LF: редактор работает с одним видом переводов. */
export function normalizeText(text: string): string {
  return text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}
