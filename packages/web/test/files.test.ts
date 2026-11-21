import { describe, expect, it } from 'vitest';
import { FileController } from '../src/files/FileController';
import { EditorStore } from '../src/store/EditorStore';
import { NEW_DOCUMENT_TEXT } from '../src/store/template';
import { FakeDisk, FakeFileService, MemoryAutosave } from './fakeFiles';

const A = 'алгоритм "A":\n  процесс "первое"\n';
const B = 'алгоритм "A":\n  процесс "второе"\n';
const MINE = 'алгоритм "A":\n  процесс "моя правка"\n';

interface Fixture {
  store: EditorStore;
  disk: FakeDisk;
  files: FakeFileService;
  autosave: MemoryAutosave;
  controller: FileController;
  confirmAnswers: boolean[];
  confirmed: string[];
}

function setup(options: { watch?: boolean; diskFiles?: Record<string, string> } = {}): Fixture {
  const disk = new FakeDisk();
  for (const [name, text] of Object.entries(options.diskFiles ?? { 'a.gost': A })) {
    disk.externalWrite(name, text);
  }
  const files = new FakeFileService(disk, options.watch ?? true);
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
    autosaveDelayMs: 1_000_000,
  });
  return { store, disk, files, autosave, controller, confirmAnswers, confirmed };
}

describe('FileController: открытие и сохранение', () => {
  it('открытие загружает текст одной записью истории; документ чистый', async () => {
    const { store, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();
    const state = store.getState();
    expect(state.text).toBe(A);
    expect(state.file).toEqual({ name: 'a.gost', dirty: false, source: 'fs' });
    expect(state.canUndo).toBe(true);
  });

  it('отмена выбора файла ничего не меняет', async () => {
    const { store, files, controller } = setup();
    files.openName = null;
    await controller.open();
    expect(store.getState().text).toBe(NEW_DOCUMENT_TEXT);
  });

  it('сохранение пишет текст на диск и сбрасывает dirty', async () => {
    const { store, disk, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(B);
    expect(store.getState().file.dirty).toBe(true);
    await controller.save();
    expect(disk.read('a.gost').text).toBe(B);
    expect(store.getState().file.dirty).toBe(false);
    expect(store.getState().notice).toEqual({ kind: 'info', text: 'Сохранено: a.gost.' });
  });

  it('сохранение нового документа спрашивает место (Сохранить как) и запоминает его', async () => {
    const { store, disk, files, controller } = setup();
    files.saveName = 'новый-путь.gost';
    await controller.save();
    expect(files.saveDialogs).toBe(1);
    expect(disk.read('новый-путь.gost').text).toBe(NEW_DOCUMENT_TEXT);
    expect(store.getState().file.name).toBe('новый-путь.gost');
    await controller.save();
    expect(files.saveDialogs).toBe(1);
  });

  it('отмена «Сохранить как» не меняет состояние', async () => {
    const { store, files, controller } = setup();
    files.saveName = null;
    store.setText(B);
    await controller.saveAs();
    expect(store.getState().file.dirty).toBe(true);
    expect(store.getState().notice).toBeNull();
  });

  it('ошибка записи — уведомление об ошибке, документ остаётся изменённым', async () => {
    const { store, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(B);
    files.failWrites = new Error('нет доступа');
    await controller.save();
    expect(store.getState().notice).toEqual({
      kind: 'error',
      text: 'Не удалось сохранить файл: нет доступа',
    });
    expect(store.getState().file.dirty).toBe(true);
  });

  it('«Новый» при несохранённых правках спрашивает подтверждение; отказ — без изменений', async () => {
    const { store, files, controller, confirmAnswers, confirmed } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(B);
    confirmAnswers.push(false);
    await controller.newDocument();
    expect(confirmed).toHaveLength(1);
    expect(store.getState().text).toBe(B);
  });

  it('«Открыть» при несохранённых правках и согласии заменяет документ', async () => {
    const { store, files, controller, confirmAnswers } = setup();
    store.setText(MINE);
    files.openName = 'a.gost';
    confirmAnswers.push(true);
    await controller.open();
    expect(store.getState().text).toBe(A);
    expect(store.getState().file.dirty).toBe(false);
  });
});

describe('FileController: внешние изменения', () => {
  it('без несохранённых правок новая версия загружается одной записью и уведомлением', async () => {
    const { store, disk, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();
    disk.externalWrite('a.gost', B);
    await controller.checkExternal();
    expect(store.getState().text).toBe(B);
    expect(store.getState().notice).toEqual({
      kind: 'info',
      text: 'Файл изменён снаружи — загружена новая версия.',
    });
    expect(controller.getSession().externalChange).toBe(false);
    store.undo();
    expect(store.getState().text).toBe(A);
  });

  it('с несохранёнными правками появляется баннер; текст редактора не меняется', async () => {
    const { store, disk, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(MINE);
    disk.externalWrite('a.gost', B);
    await controller.checkExternal();
    expect(store.getState().text).toBe(MINE);
    expect(controller.getSession().externalChange).toBe(true);
  });

  it('«Загрузить с диска» заменяет текст версией на диске', async () => {
    const { store, disk, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(MINE);
    disk.externalWrite('a.gost', B);
    await controller.checkExternal();
    await controller.reloadFromDisk();
    expect(store.getState().text).toBe(B);
    expect(store.getState().file.dirty).toBe(false);
    expect(controller.getSession().externalChange).toBe(false);
  });

  it('«Оставить мою версию»: баннер снят, следующее сохранение перезаписывает файл', async () => {
    const { store, disk, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(MINE);
    disk.externalWrite('a.gost', B);
    await controller.checkExternal();
    controller.keepMine();
    expect(controller.getSession().externalChange).toBe(false);
    await controller.checkExternal();
    expect(controller.getSession().externalChange).toBe(false);
    await controller.save();
    expect(disk.read('a.gost').text).toBe(MINE);
    expect(store.getState().file.dirty).toBe(false);
  });

  it('собственная запись не считается внешним изменением', async () => {
    const { store, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();
    store.setText(B);
    await controller.save();
    const notice = store.getState().notice;
    const past = store.getState().canUndo;
    await controller.checkExternal();
    expect(store.getState().notice).toBe(notice);
    expect(store.getState().text).toBe(B);
    expect(store.getState().canUndo).toBe(past);
    expect(controller.getSession().externalChange).toBe(false);
  });

  it('файл, удалённый снаружи, не ломает опрос', async () => {
    const { store, disk, files, controller } = setup();
    files.openName = 'a.gost';
    await controller.open();
    disk.externalWrite('a.gost', B);
    await controller.checkExternal();
    expect(store.getState().text).toBe(B);
  });

  it('без поддержки отслеживания (скачивание) внешние изменения не замечаются', async () => {
    const { store, disk, files, controller } = setup({ watch: false });
    files.openName = 'a.gost';
    await controller.open();
    expect(controller.getSession().supportsWatch).toBe(false);
    disk.externalWrite('a.gost', B);
    await controller.checkExternal();
    expect(store.getState().text).toBe(A);
  });
});

describe('FileController: автосохранение и восстановление', () => {
  it('start восстанавливает несохранённый документ с уведомлением', async () => {
    const { store, autosave, controller } = setup();
    autosave.record = { text: MINE, name: 'лаб.gost', dirty: true, savedAt: 1 };
    await controller.start();
    controller.stop();
    expect(store.getState().text).toBe(MINE);
    expect(store.getState().file).toEqual({ name: 'лаб.gost', dirty: true, source: 'autosave' });
    expect(store.getState().notice).toEqual({
      kind: 'info',
      text: 'Восстановлен несохранённый документ.',
    });
  });

  it('чистая запись автосохранения не восстанавливается', async () => {
    const { store, autosave, controller } = setup();
    autosave.record = { text: MINE, name: 'лаб.gost', dirty: false, savedAt: 1 };
    await controller.start();
    controller.stop();
    expect(store.getState().text).toBe(NEW_DOCUMENT_TEXT);
    expect(store.getState().notice).toBeNull();
  });

  it('восстановление не перетирает правки, сделанные до его завершения', async () => {
    const { store, autosave, controller } = setup();
    autosave.record = { text: MINE, name: 'лаб.gost', dirty: true, savedAt: 1 };
    store.setText(B);
    await controller.start();
    controller.stop();
    expect(store.getState().text).toBe(B);
  });
});
