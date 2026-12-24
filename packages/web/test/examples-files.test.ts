import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTOSAVE_DELAY_MS } from '../src/files/autosave';
import { FileController } from '../src/files/FileController';
import { EXAMPLES, type Example } from '../src/examples/examples';
import { t } from '../src/i18n';
import { EditorStore } from '../src/store/EditorStore';
import { NEW_DOCUMENT_TEXT, NEW_FILE_NAME } from '../src/store/template';
import { FakeDisk, FakeFileService, MemoryAutosave } from './fakeFiles';

const A = 'алгоритм "A":\n  процесс "первое"\n';
const MINE = 'алгоритм "A":\n  процесс "моя правка"\n';

function exampleById(id: string): Example {
  const found = EXAMPLES.find((example) => example.id === id);
  if (found === undefined) throw new Error(`нет примера ${id}`);
  return found;
}

interface Fixture {
  store: EditorStore;
  disk: FakeDisk;
  files: FakeFileService;
  autosave: MemoryAutosave;
  controller: FileController;
  confirmAnswers: boolean[];
  confirmed: string[];
}

function setup(options: { autosaveDelayMs?: number } = {}): Fixture {
  const disk = new FakeDisk();
  disk.externalWrite('a.gost', A);
  const files = new FakeFileService(disk, true);
  const store = new EditorStore();
  const autosave = new MemoryAutosave();
  const confirmAnswers: boolean[] = [];
  const confirmed: string[] = [];
  const controller = new FileController({
    store,
    files,
    autosave,
    isVisible: () => true,
    confirm: (message) => {
      confirmed.push(message);
      return confirmAnswers.shift() ?? true;
    },
    pollMs: 1_000_000,
    autosaveDelayMs: options.autosaveDelayMs ?? 1_000_000,
  });
  return { store, disk, files, autosave, controller, confirmAnswers, confirmed };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('FileController: загрузка примера', () => {
  it('загружает пример как новый самостоятельный документ без подтверждения и без истории', async () => {
    const { store, controller, confirmed } = setup();
    const branch = exampleById('branching');

    await controller.loadExample(branch);

    const state = store.getState();
    expect(confirmed).toEqual([]);
    expect(state.text).toBe(branch.text);
    expect(state.textDiagnostics).toEqual([]);
    expect(state.doc.schemes[0].name).toBe('Знак числа');
    expect(state.file).toEqual({ name: branch.fileName, dirty: false, source: 'new' });
    expect(state.selection).toBeNull();
    expect(state.activeSchemeId).toBe(state.doc.schemes[0].id);
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    expect(state.notice).toEqual({
      kind: 'info',
      text: t('notice.exampleLoaded', { name: t(branch.titleKey) }),
    });

    store.undo();
    store.redo();
    expect(store.getState().text).toBe(branch.text);
  });

  it('при несохранённых правках спрашивает подтверждение; отказ ничего не меняет', async () => {
    const { store, files, controller, confirmAnswers, confirmed } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(MINE);
    expect(store.getState().file.dirty).toBe(true);
    expect(store.getState().canUndo).toBe(true);

    confirmAnswers.push(false);
    await controller.loadExample(exampleById('loop'));

    expect(confirmed).toEqual([t('confirm.discard')]);
    const state = store.getState();
    expect(state.text).toBe(MINE);
    expect(state.file).toEqual({ name: 'a.gost', dirty: true, source: 'fs' });
    expect(state.canUndo).toBe(true);
  });

  it('согласие заменяет документ и сбрасывает отмену и повтор', async () => {
    const { store, files, controller, confirmAnswers, confirmed } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(MINE);

    confirmAnswers.push(true);
    const loop = exampleById('loop');
    await controller.loadExample(loop);

    expect(confirmed).toEqual([t('confirm.discard')]);
    const state = store.getState();
    expect(state.text).toBe(loop.text);
    expect(state.file).toEqual({ name: loop.fileName, dirty: false, source: 'new' });
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);

    store.undo();
    expect(store.getState().text).toBe(loop.text);
    store.redo();
    expect(store.getState().text).toBe(loop.text);
  });

  it('очищает и стек повтора, и незавершённую серию набора', async () => {
    vi.useFakeTimers();
    const { store, controller } = setup();
    store.setText(MINE);
    store.undo();
    expect(store.getState().text).toBe(NEW_DOCUMENT_TEXT);
    expect(store.getState().canRedo).toBe(true);

    const branch = exampleById('branching');
    await controller.loadExample(branch);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().canRedo).toBe(false);
    store.redo();
    expect(store.getState().text).toBe(branch.text);

    store.setText(`${branch.text}  процесс "добавлено"\n`);
    store.undo();
    expect(store.getState().text).toBe(branch.text);
    expect(store.getState().canUndo).toBe(false);
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
  });

  it('сохранение примера не перезаписывает исходный открытый файл', async () => {
    const { store, disk, files, controller, confirmAnswers } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(MINE);

    confirmAnswers.push(true);
    const loop = exampleById('loop');
    await controller.loadExample(loop);

    expect(disk.read('a.gost').text).toBe(A);
    expect(files.saveDialogs).toBe(0);

    files.saveName = 'мой-пример.gost';
    await controller.save();

    expect(files.saveDialogs).toBe(1);
    expect(disk.read('a.gost').text).toBe(A);
    expect(disk.read('мой-пример.gost').text).toBe(loop.text);
    expect(store.getState().file).toEqual({
      name: 'мой-пример.gost',
      dirty: false,
      source: 'fs',
    });
  });

  it('отмена выбора места при сохранении примера тоже не трогает исходный файл', async () => {
    const { store, disk, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();

    const choice = exampleById('switch');
    await controller.loadExample(choice);
    files.saveName = null;
    await controller.save();

    expect(files.saveDialogs).toBe(1);
    expect(disk.read('a.gost').text).toBe(A);
    expect(store.getState().text).toBe(choice.text);
    expect(store.getState().file).toEqual({ name: choice.fileName, dirty: false, source: 'new' });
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
    const fn = exampleById('function');
    await controller.loadExample(fn);
    expect(controller.getSession().externalChange).toBe(false);

    disk.externalWrite('a.gost', 'алгоритм "A":\n  процесс "ещё раз"\n');
    await controller.checkExternal();
    expect(store.getState().text).toBe(fn.text);
    expect(store.getState().file.name).toBe(fn.fileName);
  });

  it('«Новый» после примера возвращает неизменённый шаблон', async () => {
    const { store, controller } = setup();
    await controller.loadExample(exampleById('branching'));
    await controller.newDocument();
    expect(store.getState().text).toBe(NEW_DOCUMENT_TEXT);
    expect(store.getState().file).toEqual({ name: NEW_FILE_NAME, dirty: false, source: 'new' });
  });
});

describe('автосохранение после загрузки примера', () => {
  it('отменяет отложенную запись прежнего документа и сохраняет пример, затем его правки', async () => {
    vi.useFakeTimers();
    const { store, autosave, controller, confirmAnswers } = setup({
      autosaveDelayMs: AUTOSAVE_DELAY_MS,
    });
    try {
      await controller.start();
      store.setText(MINE);
      vi.advanceTimersByTime(500);

      confirmAnswers.push(true);
      const loop = exampleById('loop');
      await controller.loadExample(loop);

      vi.advanceTimersByTime(500);
      expect(autosave.saves).toBe(0);
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 501);
      expect(autosave.saves).toBe(0);
      vi.advanceTimersByTime(1);
      expect(autosave.saves).toBe(1);
      expect(autosave.record).toMatchObject({
        text: loop.text,
        name: loop.fileName,
        dirty: false,
      });

      const edited = `${loop.text}  процесс "конец"\n`;
      store.setText(edited);
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
      expect(autosave.saves).toBe(2);
      expect(autosave.record).toMatchObject({
        text: edited,
        name: loop.fileName,
        dirty: true,
      });
    } finally {
      controller.stop();
    }
  });
});
