// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_IMPORT_NAME,
  detectImportLanguage,
  importedGostName,
} from '../src/components/ImportDialog';
import { Toolbar } from '../src/components/Toolbar';
import { FileController } from '../src/files/FileController';
import { useFileSession } from '../src/files/useFileSession';
import { t } from '../src/i18n';
import { MAX_SOURCE_BYTES, type ImportResult } from '../src/import/types';
import { installShortcuts } from '../src/keyboard/shortcuts';
import { EditorStore } from '../src/store/EditorStore';
import { useEditor } from '../src/store/useEditor';
import { FakeDisk, FakeFileService, MemoryAutosave } from './fakeFiles';

const { importPythonMock, importCFamilyMock } = vi.hoisted(() => ({
  importPythonMock: vi.fn<(source: string) => Promise<ImportResult>>(),
  importCFamilyMock: vi.fn<(source: string, language: 'c' | 'cpp') => Promise<ImportResult>>(),
}));

vi.mock('../src/import/python', () => ({
  importPython: importPythonMock,
}));

vi.mock('../src/import/cFamily', () => ({
  importCFamily: importCFamilyMock,
}));

const A = 'алгоритм "A":\n  процесс "первое"\n';
const MINE = 'алгоритм "A":\n  процесс "моя правка"\n';
const IMPORTED_TEXT = 'алгоритм "Импорт":\n  процесс "действие"\n';
const IMPORTED_RESULT: ImportResult = {
  text: IMPORTED_TEXT,
  warnings: [
    { line: 2, message: 'Комментарий пропущен' },
    { line: 5, message: 'Ветка упрощена' },
  ],
};
const EMPTY_WARNINGS_RESULT: ImportResult = { text: IMPORTED_TEXT, warnings: [] };

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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

function Harness({ store, controller }: { store: EditorStore; controller: FileController }) {
  const state = useEditor(store);
  const session = useFileSession(controller);
  return (
    <Toolbar
      state={state}
      store={store}
      controller={controller}
      session={session}
      onInsert={vi.fn()}
    />
  );
}

function renderToolbar(fixture: Fixture) {
  return render(<Harness store={fixture.store} controller={fixture.controller} />);
}

function triggerButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Импорт' }) as HTMLButtonElement;
}

function openDialog(): { trigger: HTMLButtonElement; dialog: HTMLElement } {
  const trigger = triggerButton();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: t('import.title') });
  return { trigger, dialog };
}

function sourceField(): HTMLTextAreaElement {
  return screen.getByLabelText(t('import.source')) as HTMLTextAreaElement;
}

function languageField(): HTMLSelectElement {
  return screen.getByLabelText(t('import.language')) as HTMLSelectElement;
}

function chooseLanguage(value: 'python' | 'c' | 'cpp'): void {
  fireEvent.change(languageField(), { target: { value } });
}

function fileField(): HTMLInputElement {
  return screen.getByLabelText(t('import.file')) as HTMLInputElement;
}

function convertButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Преобразовать' }) as HTMLButtonElement;
}

function openButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Открыть схему' }) as HTMLButtonElement;
}

function cancelButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Отмена' }) as HTMLButtonElement;
}

function preview(): HTMLElement {
  return screen.getByLabelText(t('import.preview'));
}

function paste(code: string): void {
  fireEvent.change(sourceField(), { target: { value: code } });
}

async function flush(ms = 10): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function convertWith(
  result: ImportResult = IMPORTED_RESULT,
  code = 'print("привет")\n',
): Promise<void> {
  importPythonMock.mockResolvedValueOnce(result);
  paste(code);
  fireEvent.click(convertButton());
  await flush();
}

function shortcutHandlers() {
  return {
    new: vi.fn(),
    open: vi.fn(),
    save: vi.fn(),
    saveAs: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    selectPrev: vi.fn(),
    selectNext: vi.fn(),
    focusProperties: vi.fn(),
    escape: vi.fn(),
    delete: vi.fn(),
    moveUp: vi.fn(),
    moveDown: vi.fn(),
    palette: vi.fn(),
  };
}

beforeEach(() => {
  importPythonMock.mockReset();
  importCFamilyMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('кнопка «Импорт» и доступность диалога', () => {
  it('открывает модальный диалог из Toolbar, удерживает фокус и закрывается по Esc', () => {
    const fixture = setup();
    renderToolbar(fixture);
    const trigger = triggerButton();
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();

    const { dialog } = openDialog();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(dialog.id);
    expect(document.activeElement).toBe(dialog);
    expect(convertButton().disabled).toBe(true);
    expect(openButton().disabled).toBe(true);

    // Tab из диалога — на первый доступный элемент, Shift+Tab с первого — на последний.
    paste('print(1)');
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(languageField());
    fireEvent.keyDown(languageField(), { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(convertButton());
    fireEvent.keyDown(convertButton(), { key: 'Tab' });
    expect(document.activeElement).toBe(languageField());

    fireEvent.keyDown(sourceField(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('select языка доступен с клавиатуры и предлагает Python, C и C++', () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const select = languageField();
    expect(select.tagName).toBe('SELECT');
    expect(select.value).toBe('python');
    expect(select.getAttribute('aria-describedby')).toBeTruthy();
    expect(Array.from(select.options).map((option) => option.value)).toEqual([
      'python',
      'c',
      'cpp',
    ]);
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      'Python',
      'C',
      'C++',
    ]);
  });

  it('«Отмена» и клик по фону закрывают диалог и возвращают фокус на кнопку «Импорт»', () => {
    const fixture = setup();
    renderToolbar(fixture);
    let { trigger, dialog } = openDialog();
    fireEvent.click(cancelButton());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    ({ trigger, dialog } = openDialog());
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.mouseDown(dialog);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.mouseDown(backdrop);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    openDialog();
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('пока диалог открыт, глобальные горячие клавиши не срабатывают', () => {
    const fixture = setup();
    renderToolbar(fixture);
    const handlers = shortcutHandlers();
    const remove = installShortcuts(window, handlers);
    try {
      const { dialog } = openDialog();
      fireEvent.keyDown(dialog, { key: 'ArrowDown' });
      fireEvent.keyDown(dialog, { key: 'p' });
      fireEvent.keyDown(dialog, { key: 'Delete' });
      expect(handlers.selectNext).not.toHaveBeenCalled();
      expect(handlers.palette).not.toHaveBeenCalled();
      expect(handlers.delete).not.toHaveBeenCalled();

      fireEvent.keyDown(sourceField(), { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(handlers.escape).not.toHaveBeenCalled();
    } finally {
      remove();
    }
  });
});

describe('источник: вставка кода и выбор файла', () => {
  it('«Преобразовать» показывает предупреждения со строками и предпросмотр DSL, не меняя документ', async () => {
    const fixture = setup();
    const before = fixture.store.getState();
    renderToolbar(fixture);
    openDialog();

    expect(convertButton().disabled).toBe(true);
    importPythonMock.mockResolvedValueOnce(IMPORTED_RESULT);
    paste('print("привет")\n');
    expect(convertButton().disabled).toBe(false);
    fireEvent.click(convertButton());
    await waitFor(() => expect(importPythonMock).toHaveBeenCalledWith('print("привет")\n'));
    await flush();

    expect(screen.getByText('Строка 2: Комментарий пропущен')).toBeTruthy();
    expect(screen.getByText('Строка 5: Ветка упрощена')).toBeTruthy();
    expect(preview().textContent).toBe(IMPORTED_TEXT);
    expect(screen.getByRole('list', { name: 'Предупреждения' })).toBeTruthy();
    expect(openButton().disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fixture.store.getState()).toBe(before);
  });

  it('без предупреждений показывает сообщение и предпросмотр', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    await convertWith(EMPTY_WARNINGS_RESULT);

    expect(screen.getByText('Предупреждений нет.')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Предупреждения' })).toBeNull();
    expect(preview().textContent).toBe(IMPORTED_TEXT);
    expect(openButton().disabled).toBe(false);
  });

  it('чтение .py файла в UTF-8 заполняет исходник и сохраняет имя файла', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const code = 'печать("Привет")\n';
    const file = new File([code], 'моя_программа.py', { type: 'text/x-python' });
    fireEvent.change(fileField(), { target: { files: [file] } });
    await waitFor(() => expect(sourceField().value).toBe(code));
    expect(screen.getByText('Выбран файл: моя_программа.py')).toBeTruthy();
    for (const extension of ['.py', '.c', '.cpp', '.cc', '.cxx', '.h', '.hpp']) {
      expect(fileField().accept).toContain(extension);
    }
    expect(languageField().value).toBe('python');

    await convertWith(IMPORTED_RESULT, code);
    expect(importPythonMock).toHaveBeenCalledWith(code);
    fireEvent.click(openButton());
    await flush();

    const state = fixture.store.getState();
    expect(state.text).toBe(IMPORTED_TEXT);
    expect(state.file).toEqual({ name: 'моя_программа.gost', dirty: true, source: 'new' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('автоподбирает язык C++ для .cpp файла и вызывает importCFamily', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const code = 'int main() { return 0; }\n';
    importCFamilyMock.mockResolvedValueOnce(IMPORTED_RESULT);
    const file = new File([code], 'main.cpp', { type: 'text/x-c++src' });
    fireEvent.change(fileField(), { target: { files: [file] } });
    await waitFor(() => expect(sourceField().value).toBe(code));
    expect(languageField().value).toBe('cpp');

    fireEvent.click(convertButton());
    await waitFor(() => expect(importCFamilyMock).toHaveBeenCalledWith(code, 'cpp'));
    await flush();
    expect(importPythonMock).not.toHaveBeenCalled();
    expect(preview().textContent).toBe(IMPORTED_TEXT);
    expect(openButton().disabled).toBe(false);

    fireEvent.click(openButton());
    await flush();
    expect(fixture.store.getState().file).toEqual({
      name: 'main.gost',
      dirty: true,
      source: 'new',
    });
  });

  it('автоподбирает язык C для .h файла', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const code = 'int sum(int a, int b);\n';
    const file = new File([code], 'sum.h', { type: 'text/x-chdr' });
    fireEvent.change(fileField(), { target: { files: [file] } });
    await waitFor(() => expect(sourceField().value).toBe(code));
    expect(languageField().value).toBe('c');

    importCFamilyMock.mockResolvedValueOnce(EMPTY_WARNINGS_RESULT);
    fireEvent.click(convertButton());
    await waitFor(() => expect(importCFamilyMock).toHaveBeenCalledWith(code, 'c'));
    await flush();
    expect(preview().textContent).toBe(IMPORTED_TEXT);
  });

  it('позволяет вручную выбрать C или C++ для вставленного кода', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();

    paste('int x = 1;\n');
    chooseLanguage('c');
    expect(languageField().value).toBe('c');
    importCFamilyMock.mockResolvedValueOnce(EMPTY_WARNINGS_RESULT);
    fireEvent.click(convertButton());
    await waitFor(() => expect(importCFamilyMock).toHaveBeenCalledWith('int x = 1;\n', 'c'));
    await flush();
    expect(importPythonMock).not.toHaveBeenCalled();
    expect(preview().textContent).toBe(IMPORTED_TEXT);

    chooseLanguage('cpp');
    expect(screen.queryByLabelText(t('import.preview'))).toBeNull();
    expect(openButton().disabled).toBe(true);
    importCFamilyMock.mockResolvedValueOnce(EMPTY_WARNINGS_RESULT);
    fireEvent.click(convertButton());
    await waitFor(() => expect(importCFamilyMock).toHaveBeenLastCalledWith('int x = 1;\n', 'cpp'));
    await flush();
    expect(preview().textContent).toBe(IMPORTED_TEXT);
  });

  it('ручная смена языка после автоподбора сбрасывает результат и применяет новый язык', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const code = 'int f();\n';
    importCFamilyMock.mockResolvedValueOnce(IMPORTED_RESULT);
    fireEvent.change(fileField(), {
      target: { files: [new File([code], 'module.hpp', { type: 'text/x-c++hdr' })] },
    });
    await waitFor(() => expect(sourceField().value).toBe(code));
    expect(languageField().value).toBe('cpp');

    fireEvent.click(convertButton());
    await waitFor(() => expect(importCFamilyMock).toHaveBeenCalledWith(code, 'cpp'));
    await flush();
    expect(preview().textContent).toBe(IMPORTED_TEXT);
    expect(screen.queryByRole('alert')).toBeNull();

    chooseLanguage('c');
    expect(languageField().value).toBe('c');
    expect(screen.queryByLabelText(t('import.preview'))).toBeNull();
    expect(screen.queryByText(/Строка 2/)).toBeNull();
    expect(openButton().disabled).toBe(true);

    importCFamilyMock.mockResolvedValueOnce(EMPTY_WARNINGS_RESULT);
    fireEvent.click(convertButton());
    await waitFor(() => expect(importCFamilyMock).toHaveBeenLastCalledWith(code, 'c'));
    await flush();
    expect(preview().textContent).toBe(IMPORTED_TEXT);

    fireEvent.click(openButton());
    await flush();
    expect(fixture.store.getState().file).toEqual({
      name: 'module.gost',
      dirty: true,
      source: 'new',
    });
  });

  it('отклоняет файл с неподдерживаемым расширением, файл не в UTF-8 и слишком большой файл', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();

    fireEvent.change(fileField(), {
      target: { files: [new File(['print(1)'], 'script.txt', { type: 'text/plain' })] },
    });
    await flush();
    expect(screen.getByRole('alert').textContent).toBe(
      'Выберите файл с расширением .py, .c, .cpp, .cc, .cxx, .h или .hpp.',
    );
    expect(sourceField().value).toBe('');

    fireEvent.change(fileField(), {
      target: { files: [new File([new Uint8Array([0xff, 0xfe, 0xfd])], 'bad.py')] },
    });
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Файл не в кодировке UTF-8.'),
    );
    expect(sourceField().value).toBe('');

    fireEvent.change(fileField(), {
      target: { files: [new File(['a'.repeat(MAX_SOURCE_BYTES + 1)], 'big.py')] },
    });
    await flush();
    expect(screen.getByRole('alert').textContent).toBe(
      'Файл больше 256 КиБ — уменьшите исходный код.',
    );
    expect(sourceField().value).toBe('');
    expect(convertButton().disabled).toBe(true);
  });

  it('ошибка чтения файла показывается, не ломая диалог', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const file = new File(['print(1)'], 'broken.py');
    Object.defineProperty(file, 'arrayBuffer', {
      value: () => Promise.reject(new Error('нет доступа')),
    });
    fireEvent.change(fileField(), { target: { files: [file] } });
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Не удалось прочитать файл: нет доступа'),
    );
    expect(sourceField().value).toBe('');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('правка исходника сбрасывает результат и ошибку', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    await convertWith();
    expect(preview().textContent).toBe(IMPORTED_TEXT);
    expect(openButton().disabled).toBe(false);

    paste('print("другое")');
    expect(screen.queryByLabelText(t('import.preview'))).toBeNull();
    expect(screen.queryByText(/Строка 2/)).toBeNull();
    expect(openButton().disabled).toBe(true);
    expect(convertButton().disabled).toBe(false);

    importPythonMock.mockRejectedValueOnce(new Error('Синтаксис не поддерживается'));
    fireEvent.click(convertButton());
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('Синтаксис не поддерживается');

    paste('print("ещё")');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('пустой и слишком большой по UTF-8 исходник не отправляются на преобразование', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    expect(convertButton().disabled).toBe(true);

    paste('   \n\t');
    expect(convertButton().disabled).toBe(true);
    fireEvent.click(convertButton());
    expect(importPythonMock).not.toHaveBeenCalled();

    // Кириллица занимает по 2 байта: ограничение считается в байтах UTF-8, а не в символах.
    paste('я'.repeat(Math.floor(MAX_SOURCE_BYTES / 2) + 1));
    expect(convertButton().disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toBe(
      'Исходный код больше 256 КиБ — уменьшите его.',
    );
    fireEvent.click(convertButton());
    expect(importPythonMock).not.toHaveBeenCalled();

    paste('print(1)');
    expect(convertButton().disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('устаревшее чтение файла не перезаписывает код и ручной выбор языка', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const pending = deferred<ArrayBuffer>();
    const file = new File(['print(1)'], 'slow.py');
    Object.defineProperty(file, 'arrayBuffer', { value: () => pending.promise });
    fireEvent.change(fileField(), { target: { files: [file] } });
    expect(languageField().value).toBe('python');
    paste('print(2)');
    chooseLanguage('cpp');
    pending.resolve(new TextEncoder().encode('print(1)').buffer);
    await flush();
    expect(sourceField().value).toBe('print(2)');
    expect(languageField().value).toBe('cpp');
    expect(screen.queryByText('Выбран файл: slow.py')).toBeNull();
  });

  it('ручная смена языка во время чтения файла сохраняется после загрузки', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const pending = deferred<ArrayBuffer>();
    const code = 'int f();\n';
    const file = new File([code], 'slow.cpp');
    Object.defineProperty(file, 'arrayBuffer', { value: () => pending.promise });
    fireEvent.change(fileField(), { target: { files: [file] } });
    expect(languageField().value).toBe('cpp');
    chooseLanguage('c');
    pending.resolve(new TextEncoder().encode(code).buffer);
    await flush();
    expect(sourceField().value).toBe(code);
    expect(languageField().value).toBe('c');
    expect(screen.getByText('Выбран файл: slow.cpp')).toBeTruthy();
  });
});

describe('защита от гонок и ошибок преобразования', () => {
  it('правка во время преобразования отбрасывает устаревший результат', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const pending = deferred<ImportResult>();
    importPythonMock.mockReturnValueOnce(pending.promise);
    paste('print(1)');
    fireEvent.click(convertButton());
    await waitFor(() => expect(importPythonMock).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status').textContent).toBe('Преобразование…');
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBe('true');

    // Повторный клик во время преобразования не запускает второй вызов.
    fireEvent.click(convertButton());
    await flush();
    expect(importPythonMock).toHaveBeenCalledTimes(1);

    paste('print(2)');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBeNull();
    pending.resolve(IMPORTED_RESULT);
    await flush();

    expect(screen.queryByLabelText(t('import.preview'))).toBeNull();
    expect(screen.queryByText(/Строка 2/)).toBeNull();
    expect(openButton().disabled).toBe(true);

    importPythonMock.mockResolvedValueOnce({ text: IMPORTED_TEXT, warnings: [] });
    fireEvent.click(convertButton());
    await flush();
    expect(importPythonMock).toHaveBeenLastCalledWith('print(2)');
    expect(preview().textContent).toBe(IMPORTED_TEXT);
  });

  it('завершение чтения файла отбрасывает результат преобразования старого кода', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const pendingConvert = deferred<ImportResult>();
    importPythonMock.mockReturnValueOnce(pendingConvert.promise);
    paste('print(1)');
    fireEvent.click(convertButton());
    await waitFor(() => expect(importPythonMock).toHaveBeenCalledTimes(1));

    const pendingRead = deferred<ArrayBuffer>();
    const file = new File(['int x;'], 'new.cpp');
    Object.defineProperty(file, 'arrayBuffer', { value: () => pendingRead.promise });
    fireEvent.change(fileField(), { target: { files: [file] } });
    expect(languageField().value).toBe('cpp');
    pendingRead.resolve(new TextEncoder().encode('int x;').buffer);
    await flush();
    expect(sourceField().value).toBe('int x;');

    pendingConvert.resolve(IMPORTED_RESULT);
    await flush();
    expect(screen.queryByLabelText(t('import.preview'))).toBeNull();
    expect(openButton().disabled).toBe(true);
    expect(convertButton().disabled).toBe(false);
  });

  it('ошибка устаревшего запуска после правки не показывается', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    const pending = deferred<ImportResult>();
    importPythonMock.mockReturnValueOnce(pending.promise);
    paste('print(1)');
    fireEvent.click(convertButton());
    await waitFor(() => expect(importPythonMock).toHaveBeenCalledTimes(1));
    paste('print(2)');
    pending.reject(new Error('старая ошибка'));
    await flush();

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(openButton().disabled).toBe(true);
    expect(convertButton().disabled).toBe(false);
  });

  it('смена языка во время преобразования отбрасывает устаревшие результат и ошибку', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    paste('int x = 1;\n');

    const pendingPython = deferred<ImportResult>();
    importPythonMock.mockReturnValueOnce(pendingPython.promise);
    fireEvent.click(convertButton());
    await waitFor(() => expect(importPythonMock).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status').textContent).toBe('Преобразование…');

    chooseLanguage('cpp');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBeNull();
    pendingPython.resolve(IMPORTED_RESULT);
    await flush();
    expect(screen.queryByLabelText(t('import.preview'))).toBeNull();
    expect(openButton().disabled).toBe(true);
    expect(convertButton().disabled).toBe(false);

    const pendingCpp = deferred<ImportResult>();
    importCFamilyMock.mockReturnValueOnce(pendingCpp.promise);
    fireEvent.click(convertButton());
    await waitFor(() => expect(importCFamilyMock).toHaveBeenCalledWith('int x = 1;\n', 'cpp'));
    chooseLanguage('c');
    pendingCpp.reject(new Error('старая ошибка C++'));
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByLabelText(t('import.preview'))).toBeNull();
    expect(openButton().disabled).toBe(true);

    importCFamilyMock.mockResolvedValueOnce({ text: IMPORTED_TEXT, warnings: [] });
    fireEvent.click(convertButton());
    await waitFor(() => expect(importCFamilyMock).toHaveBeenLastCalledWith('int x = 1;\n', 'c'));
    await flush();
    expect(preview().textContent).toBe(IMPORTED_TEXT);
    expect(openButton().disabled).toBe(false);
  });

  it('ошибка преобразователя показывает причину, снимает busy и позволяет повторить', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    importPythonMock.mockRejectedValueOnce(new Error('Синтаксис не поддерживается'));
    paste('def ???');
    fireEvent.click(convertButton());
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Не удалось преобразовать код: Синтаксис не поддерживается',
      ),
    );
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(openButton().disabled).toBe(true);
    expect(convertButton().disabled).toBe(false);
    expect(sourceField().value).toBe('def ???');

    importPythonMock.mockResolvedValueOnce(EMPTY_WARNINGS_RESULT);
    fireEvent.click(convertButton());
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(preview().textContent).toBe(IMPORTED_TEXT);
  });

  it('неизвестная ошибка и некорректный результат показываются по-русски', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();

    importPythonMock.mockRejectedValueOnce('не ошибка');
    paste('print(1)');
    fireEvent.click(convertButton());
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Не удалось преобразовать код: неизвестная ошибка',
      ),
    );

    importPythonMock.mockResolvedValueOnce({ text: '', warnings: [] });
    paste('print(2)');
    fireEvent.click(convertButton());
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Преобразователь вернул некорректный результат.',
      ),
    );
    expect(screen.queryByLabelText(t('import.preview'))).toBeNull();
    expect(openButton().disabled).toBe(true);
  });
});

describe('подтверждение «Открыть схему»', () => {
  it('создаёт новый dirty .gost без истории и отвязывает прежний файл', async () => {
    const fixture = setup();
    fixture.files.openName = 'a.gost';
    await fixture.controller.open();
    renderToolbar(fixture);
    const { trigger } = openDialog();
    await convertWith(IMPORTED_RESULT, 'print("привет")\n');

    fireEvent.click(openButton());
    await flush();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    const state = fixture.store.getState();
    expect(state.text).toBe(IMPORTED_TEXT);
    expect(state.doc.schemes[0].name).toBe('Импорт');
    expect(state.file).toEqual({ name: DEFAULT_IMPORT_NAME, dirty: true, source: 'new' });
    expect(state.file.name.endsWith('.gost')).toBe(true);
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    expect(state.notice?.kind).toBe('info');

    fixture.files.saveName = 'сохранённый.gost';
    await fixture.controller.save();
    expect(fixture.files.saveDialogs).toBe(1);
    expect(fixture.disk.read('a.gost').text).toBe(A);
    expect(fixture.disk.read('сохранённый.gost').text).toBe(IMPORTED_TEXT);
  });

  it('при несохранённых правках отказ оставляет диалог и результат, согласие заменяет документ', async () => {
    const fixture = setup();
    fixture.files.openName = 'a.gost';
    await fixture.controller.open();
    fixture.store.setText(MINE);
    renderToolbar(fixture);
    const { dialog } = openDialog();
    await convertWith();

    fixture.confirmAnswers.push(false);
    fireEvent.click(openButton());
    await flush();

    expect(fixture.confirmed).toEqual([t('confirm.discard')]);
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(preview().textContent).toBe(IMPORTED_TEXT);
    expect(screen.getByText('Строка 2: Комментарий пропущен')).toBeTruthy();
    expect(openButton().disabled).toBe(false);
    expect(document.activeElement).toBe(openButton());
    const refused = fixture.store.getState();
    expect(refused.text).toBe(MINE);
    expect(refused.file).toEqual({ name: 'a.gost', dirty: true, source: 'fs' });
    expect(refused.canUndo).toBe(true);

    fixture.confirmAnswers.push(true);
    fireEvent.click(openButton());
    await flush();

    expect(screen.queryByRole('dialog')).toBeNull();
    const state = fixture.store.getState();
    expect(state.text).toBe(IMPORTED_TEXT);
    expect(state.file).toEqual({ name: DEFAULT_IMPORT_NAME, dirty: true, source: 'new' });
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
  });

  it('во время открытия поля и кнопки заблокированы; отказ возвращает управление диалогу', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    const { dialog } = openDialog();
    await convertWith();

    const pending = deferred<boolean>();
    vi.spyOn(fixture.controller, 'openImported').mockReturnValueOnce(pending.promise);
    fireEvent.click(openButton());

    expect(dialog.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe('Открытие схемы…');
    expect(sourceField().disabled).toBe(true);
    expect(languageField().disabled).toBe(true);
    expect(fileField().disabled).toBe(true);
    expect(convertButton().disabled).toBe(true);
    expect(openButton().disabled).toBe(true);
    expect(cancelButton().disabled).toBe(true);

    pending.resolve(false);
    await flush();
    expect(dialog.getAttribute('aria-busy')).toBeNull();
    expect(sourceField().disabled).toBe(false);
    expect(languageField().disabled).toBe(false);
    expect(fileField().disabled).toBe(false);
    expect(convertButton().disabled).toBe(false);
    expect(openButton().disabled).toBe(false);
    expect(cancelButton().disabled).toBe(false);
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(document.activeElement).toBe(openButton());
  });

  it('ошибка FileController при открытии показывается в диалоге и не закрывает его', async () => {
    const fixture = setup();
    renderToolbar(fixture);
    openDialog();
    await convertWith();
    vi.spyOn(fixture.controller, 'openImported').mockRejectedValueOnce(new Error('сбой'));
    fireEvent.click(openButton());
    await flush();

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Не удалось открыть схему: сбой');
    expect(openButton().disabled).toBe(false);
    expect(fixture.store.getState().text).not.toBe(IMPORTED_TEXT);
  });

  it('язык определяется по всем поддерживаемым расширениям', () => {
    expect(detectImportLanguage('main.py')).toBe('python');
    expect(detectImportLanguage('C:\\src\\LAB.PY')).toBe('python');
    expect(detectImportLanguage('main.c')).toBe('c');
    expect(detectImportLanguage('main.h')).toBe('c');
    expect(detectImportLanguage('C:\\src\\Header.H')).toBe('c');
    expect(detectImportLanguage('main.cpp')).toBe('cpp');
    expect(detectImportLanguage('main.cc')).toBe('cpp');
    expect(detectImportLanguage('main.cxx')).toBe('cpp');
    expect(detectImportLanguage('main.hpp')).toBe('cpp');
    expect(detectImportLanguage('main.CPP')).toBe('cpp');
    expect(detectImportLanguage('script.txt')).toBeNull();
    expect(detectImportLanguage('Makefile')).toBeNull();
  });

  it('имя нового документа выводится из имени файла, иначе используется имя по умолчанию', () => {
    expect(importedGostName(null)).toBe(DEFAULT_IMPORT_NAME);
    expect(importedGostName('main.py')).toBe('main.gost');
    expect(importedGostName('C:\\src\\лаб.PY')).toBe('лаб.gost');
    expect(importedGostName('foo.bar.py')).toBe('foo.bar.gost');
    expect(importedGostName('main.c')).toBe('main.gost');
    expect(importedGostName('main.cpp')).toBe('main.gost');
    expect(importedGostName('foo.cc')).toBe('foo.gost');
    expect(importedGostName('foo.cxx')).toBe('foo.gost');
    expect(importedGostName('foo.h')).toBe('foo.gost');
    expect(importedGostName('foo.hpp')).toBe('foo.gost');
    expect(importedGostName('foo.bar.cpp')).toBe('foo.bar.gost');
    expect(importedGostName('.py')).toBe(DEFAULT_IMPORT_NAME);
    expect(importedGostName('.cpp')).toBe(DEFAULT_IMPORT_NAME);
    expect(importedGostName('script.txt')).toBe(DEFAULT_IMPORT_NAME);
    expect(importedGostName('main.py')).toMatch(/\.gost$/);
  });
});
