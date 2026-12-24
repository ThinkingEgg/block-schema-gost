import { describe, expect, it } from 'vitest';
import { FileController } from '../src/files/FileController';
import { t } from '../src/i18n';
import { EditorStore } from '../src/store/EditorStore';
import { FakeDisk, FakeFileService, MemoryAutosave } from './fakeFiles';

const A = 'алгоритм "A":\n  процесс "первое"\n';
const MINE = 'алгоритм "A":\n  процесс "моя правка"\n';
const IMPORTED = 'алгоритм "Импорт":\n  процесс "действие"\n';

interface Fixture {
  store: EditorStore;
  disk: FakeDisk;
  files: FakeFileService;
  controller: FileController;
  confirmAnswers: boolean[];
  confirmed: string[];
}

function setup(): Fixture {
  const disk = new FakeDisk();
  disk.externalWrite('a.gost', A);
  const files = new FakeFileService(disk, true);
  const store = new EditorStore();
  const confirmAnswers: boolean[] = [];
  const confirmed: string[] = [];
  const controller = new FileController({
    store,
    files,
    autosave: new MemoryAutosave(),
    isVisible: () => true,
    confirm: (message) => {
      confirmed.push(message);
      return confirmAnswers.shift() ?? true;
    },
    pollMs: 1_000_000,
    autosaveDelayMs: 1_000_000,
  });
  return { store, disk, files, controller, confirmAnswers, confirmed };
}

describe('FileController: открытие результата импорта', () => {
  it('создаёт новый несохранённый документ без истории и без привязки к файлу', async () => {
    const { store, disk, files, controller, confirmed } = setup();
    files.openName = 'a.gost';
    await controller.open();
    expect(store.getState().canUndo).toBe(true);
    expect(store.getState().file.dirty).toBe(false);

    const accepted = await controller.openImported('импорт.gost', IMPORTED);

    expect(accepted).toBe(true);
    expect(confirmed).toEqual([]);
    const state = store.getState();
    expect(state.text).toBe(IMPORTED);
    expect(state.textDiagnostics).toEqual([]);
    expect(state.doc.schemes[0].name).toBe('Импорт');
    expect(state.file).toEqual({ name: 'импорт.gost', dirty: true, source: 'new' });
    expect(state.selection).toBeNull();
    expect(state.activeSchemeId).toBe(state.doc.schemes[0].id);
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    expect(state.notice).toEqual({
      kind: 'info',
      text: t('notice.imported', { name: 'импорт.gost' }),
    });

    store.undo();
    store.redo();
    expect(store.getState().text).toBe(IMPORTED);

    // Прежний файл отвязан: сохранение спрашивает новое место и не трогает исходник.
    files.saveName = 'сохранённый.gost';
    await controller.save();
    expect(files.saveDialogs).toBe(1);
    expect(disk.read('a.gost').text).toBe(A);
    expect(disk.read('сохранённый.gost').text).toBe(IMPORTED);
    expect(store.getState().file).toEqual({
      name: 'сохранённый.gost',
      dirty: false,
      source: 'fs',
    });
  });

  it('документ остаётся dirty, даже если текст совпадает с сохранённым файлом', async () => {
    const { store, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();

    await controller.openImported('a.gost', A);

    const state = store.getState();
    expect(state.text).toBe(A);
    expect(state.file).toEqual({ name: 'a.gost', dirty: true, source: 'new' });
  });

  it('при несохранённых правках спрашивает подтверждение; отказ ничего не меняет', async () => {
    const { store, files, controller, confirmAnswers, confirmed } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(MINE);
    expect(store.getState().file.dirty).toBe(true);
    expect(store.getState().canUndo).toBe(true);

    confirmAnswers.push(false);
    const accepted = await controller.openImported('импорт.gost', IMPORTED);

    expect(accepted).toBe(false);
    expect(confirmed).toEqual([t('confirm.discard')]);
    const state = store.getState();
    expect(state.text).toBe(MINE);
    expect(state.file).toEqual({ name: 'a.gost', dirty: true, source: 'fs' });
    expect(state.canUndo).toBe(true);
    expect(state.notice).toBeNull();
  });

  it('согласие заменяет документ, сбрасывает отмену, повтор и серию набора', async () => {
    const { store, files, controller, confirmAnswers, confirmed } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(MINE);
    store.undo();
    expect(store.getState().canRedo).toBe(true);
    store.redo();
    expect(store.getState().text).toBe(MINE);

    confirmAnswers.push(true);
    const accepted = await controller.openImported('программа.gost', IMPORTED);

    expect(accepted).toBe(true);
    expect(confirmed).toEqual([t('confirm.discard')]);
    const state = store.getState();
    expect(state.text).toBe(IMPORTED);
    expect(state.file).toEqual({ name: 'программа.gost', dirty: true, source: 'new' });
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
  });

  it('снимает ожидающее внешнее изменение и перестаёт следить за прежним файлом', async () => {
    const { store, disk, files, controller, confirmAnswers } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(MINE);
    disk.externalWrite('a.gost', 'алгоритм "A":\n  процесс "снаружи"\n');
    await controller.checkExternal();
    expect(controller.getSession().externalChange).toBe(true);

    confirmAnswers.push(true);
    await controller.openImported('импорт.gost', IMPORTED);
    expect(controller.getSession().externalChange).toBe(false);

    disk.externalWrite('a.gost', 'алгоритм "A":\n  процесс "ещё раз"\n');
    await controller.checkExternal();
    expect(store.getState().text).toBe(IMPORTED);
    expect(store.getState().file.name).toBe('импорт.gost');
  });

  it('пустой текст импорта не ломает разбор: документ остаётся прежним, но данные заменяются', async () => {
    const { store, controller } = setup();
    // Импортёр отдаёт проверенный текст; проверяем, что контроллер не падает на пустом вводе.
    const accepted = await controller.openImported('пусто.gost', '');
    expect(accepted).toBe(true);
    const state = store.getState();
    expect(state.file).toEqual({ name: 'пусто.gost', dirty: true, source: 'new' });
    expect(state.canUndo).toBe(false);
  });
});
