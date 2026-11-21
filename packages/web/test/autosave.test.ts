import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTOSAVE_DELAY_MS, idbAutosaveStorage, startAutosave } from '../src/files/autosave';
import { EditorStore } from '../src/store/EditorStore';
import { MemoryAutosave } from './fakeFiles';

describe('startAutosave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('записывает состояние через задержку после изменения и берёт последний текст', () => {
    const store = new EditorStore();
    const storage = new MemoryAutosave();
    const stop = startAutosave(store, storage, AUTOSAVE_DELAY_MS);
    store.setText('алгоритм "a":\n  вывод "1"\n');
    vi.advanceTimersByTime(500);
    store.setText('алгоритм "a":\n  вывод "2"\n');
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1);
    expect(storage.saves).toBe(0);
    vi.advanceTimersByTime(1);
    expect(storage.saves).toBe(1);
    expect(storage.record).toMatchObject({
      text: 'алгоритм "a":\n  вывод "2"\n',
      name: 'новый.gost',
      dirty: true,
    });
    stop();
  });

  it('изменения только уведомлений не вызывают записи', () => {
    const store = new EditorStore();
    const storage = new MemoryAutosave();
    const stop = startAutosave(store, storage, AUTOSAVE_DELAY_MS);
    store.notify('info', 'что-то');
    store.clearNotice();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(storage.saves).toBe(0);
    stop();
  });

  it('остановка отменяет отложенную запись', () => {
    const store = new EditorStore();
    const storage = new MemoryAutosave();
    const stop = startAutosave(store, storage, AUTOSAVE_DELAY_MS);
    store.setText('алгоритм "a":\n  вывод "1"\n');
    stop();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(storage.saves).toBe(0);
  });
});

describe('idbAutosaveStorage', () => {
  it('без IndexedDB чтение даёт пустое значение, запись не падает', async () => {
    const storage = idbAutosaveStorage('тест:автосохранение');
    await expect(storage.load()).resolves.toBeUndefined();
    await expect(
      storage.save({ text: 'x', name: 'x.gost', dirty: true, savedAt: 1 }),
    ).resolves.toBeUndefined();
  });
});
