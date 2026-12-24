import { useSyncExternalStore } from 'react';
import { readPref, writePref } from '../ui/prefs';
import { en } from './en';
import { ru } from './ru';

export { en, ru };

/** Язык интерфейса. Он не связан с `DocumentSettings.language` (языком ключевых слов DSL). */
export type Language = 'ru' | 'en';
export type MessageKey = keyof typeof ru;

export const LANGUAGES: readonly Language[] = ['ru', 'en'];
/** Ключ настройки в `localStorage` (с префиксом `gost.` из `ui/prefs.ts`). */
export const LANGUAGE_PREF_KEY = 'uiLanguage';

const DICTIONARIES: Record<Language, Record<MessageKey, string>> = { ru, en };
const DEFAULT_LANGUAGE: Language = 'ru';

let currentLanguage: Language = DEFAULT_LANGUAGE;
const listeners = new Set<() => void>();

export function isLanguage(value: unknown): value is Language {
  return value === 'ru' || value === 'en';
}

function applyDocumentLanguage(language: Language): void {
  if (typeof document !== 'undefined' && document.documentElement !== null) {
    document.documentElement.lang = language;
  }
}

function notify(): void {
  for (const listener of listeners) listener();
}

/** Текущий язык интерфейса; по умолчанию русский. */
export function getLanguage(): Language {
  return currentLanguage;
}

/** Подписка на смену языка для `useSyncExternalStore` и внешних подписчиков. */
export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Переключает язык интерфейса без правки документа и истории редактора.
 * Сохранение в `localStorage` безопасно: при недоступном хранилище язык всё равно меняется.
 */
export function setLanguage(language: Language): void {
  writePref(LANGUAGE_PREF_KEY, language);
  applyDocumentLanguage(language);
  if (language === currentLanguage) return;
  currentLanguage = language;
  notify();
}

/**
 * Загружает сохранённый язык интерфейса (неизвестное значение — русский по умолчанию).
 * Безопасно при недоступном `localStorage`; обновляет `lang` у `<html>`.
 */
export function initLanguage(): Language {
  const stored = readPref(LANGUAGE_PREF_KEY);
  const next: Language = isLanguage(stored) ? stored : DEFAULT_LANGUAGE;
  applyDocumentLanguage(next);
  if (next !== currentLanguage) {
    currentLanguage = next;
    notify();
  }
  return next;
}

/** Подписка React-компонентов на язык интерфейса: возвращает текущий язык и перерисовывает при смене. */
export function useI18n(): Language {
  return useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
}

/** Строка интерфейса по ключу; `{имя}` в строке заменяется значением из `vars`. */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const template: string = DICTIONARIES[currentLanguage][key];
  if (vars === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}
