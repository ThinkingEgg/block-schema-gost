import { get, set } from 'idb-keyval';
import type { EditorStore } from '../store/EditorStore';

export const AUTOSAVE_KEY = 'gost:autosave';
export const AUTOSAVE_DELAY_MS = 1000;

export interface AutosaveRecord {
  text: string;
  name: string;
  dirty: boolean;
  savedAt: number;
}

/** Хранилище автосохранения; ошибки чтения и записи не выбрасываются (раздел 9). */
export interface AutosaveStorage {
  load(): Promise<AutosaveRecord | undefined>;
  save(record: AutosaveRecord): Promise<void>;
}

function isAutosaveRecord(value: unknown): value is AutosaveRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.text === 'string' &&
    typeof record.name === 'string' &&
    typeof record.dirty === 'boolean' &&
    typeof record.savedAt === 'number'
  );
}

/** Автосохранение в IndexedDB (idb-keyval). При недоступности IndexedDB работает как пустое хранилище. */
export function idbAutosaveStorage(key: string = AUTOSAVE_KEY): AutosaveStorage {
  return {
    async load() {
      try {
        const value: unknown = await get(key);
        return isAutosaveRecord(value) ? value : undefined;
      } catch {
        return undefined;
      }
    },
    async save(record) {
      try {
        await set(key, record);
      } catch {
        // IndexedDB недоступна: приложение работает без автосохранения.
      }
    },
  };
}

/**
 * Записывает состояние через `delayMs` после изменения текста, имени или флага dirty.
 * Возвращает функцию остановки.
 */
export function startAutosave(
  store: EditorStore,
  storage: AutosaveStorage,
  delayMs: number = AUTOSAVE_DELAY_MS,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const keyOf = (): string => {
    const { text, file } = store.getState();
    return JSON.stringify([text, file.name, file.dirty]);
  };
  let lastKey = keyOf();
  const unsubscribe = store.subscribe(() => {
    const key = keyOf();
    if (key === lastKey) return;
    lastKey = key;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      const current = store.getState();
      storage
        .save({
          text: current.text,
          name: current.file.name,
          dirty: current.file.dirty,
          savedAt: Date.now(),
        })
        .catch(() => undefined);
    }, delayMs);
  });
  return () => {
    unsubscribe();
    if (timer !== undefined) clearTimeout(timer);
  };
}
