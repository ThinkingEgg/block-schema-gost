// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { GostDocument } from '@gost/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportMenu } from '../src/components/ExportMenu';
import type { PrintOptions } from '../src/export/printOptions';
import { EditorStore } from '../src/store/EditorStore';
import { useEditor } from '../src/store/useEditor';

type ExportPdf = (doc: GostDocument, options: PrintOptions) => Promise<Blob>;

const { exportPdfMock } = vi.hoisted(() => ({
  exportPdfMock: vi.fn<(doc: GostDocument, options: PrintOptions) => Promise<Blob>>(),
}));

vi.mock('../src/export/pdf', () => ({
  exportPdf: exportPdfMock as unknown as ExportPdf,
}));

const VALID_TEXT = 'алгоритм "Поиск максимума":\n  процесс "действие"\n';
const INVALID_TEXT = 'алгоритм "Сломано":\n  процесс\n';
const PDF_BLOB = new Blob(['%PDF-1.7'], { type: 'application/pdf' });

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

const createObjectURL = vi.fn((_blob: Blob) => `blob:export-${++urlCounter}`);
const revokeObjectURL = vi.fn();
let urlCounter = 0;
let clickedLinks: { download: string; href: string }[] = [];
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

beforeEach(() => {
  exportPdfMock.mockReset();
  urlCounter = 0;
  clickedLinks = [];
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: revokeObjectURL,
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clickedLinks.push({ download: this.download, href: this.getAttribute('href') ?? '' });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  if (originalCreateObjectURL === undefined) {
    Reflect.deleteProperty(URL, 'createObjectURL');
  } else {
    Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  }
  if (originalRevokeObjectURL === undefined) {
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  } else {
    Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  }
});

function storeWith(text = VALID_TEXT, fileName = 'лаб 1.gost'): EditorStore {
  const store = new EditorStore();
  store.loadText(fileName, text, 'fs');
  return store;
}

function Harness({ store }: { store: EditorStore }) {
  const state = useEditor(store);
  return <ExportMenu state={state} store={store} />;
}

async function flush(ms = 10): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function openPdfFromMenu(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Экспорт' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'PDF — весь документ' }));
  return screen.getByRole('dialog', { name: 'Экспорт в PDF' });
}

function renderAndOpenPdf(store: EditorStore): HTMLElement {
  render(<Harness store={store} />);
  return openPdfFromMenu();
}

function paperSelect(): HTMLSelectElement {
  return screen.getByLabelText('Формат бумаги') as HTMLSelectElement;
}

function frameCheckbox(): HTMLInputElement {
  return screen.getByLabelText('Рамка ЕСКД') as HTMLInputElement;
}

function input(label: string): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}

function submitButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Скачать PDF' }) as HTMLButtonElement;
}

function cancelButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Отмена' }) as HTMLButtonElement;
}

function change(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('диалог PDF: доступность и значения по умолчанию', () => {
  it('открывается из меню «PDF — весь документ» как модальный диалог', () => {
    const store = storeWith();
    render(<Harness store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Экспорт' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF — весь документ' }));

    const dialog = screen.getByRole('dialog', { name: 'Экспорт в PDF' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(dialog);
    expect(exportPdfMock).not.toHaveBeenCalled();
    expect(paperSelect().value).toBe('A4');
    expect(frameCheckbox().checked).toBe(false);
    expect(screen.queryByLabelText('Наименование')).toBeNull();
  });

  it('по умолчанию: A4, без рамки, заголовок из первого названия схемы', () => {
    const store = storeWith();
    renderAndOpenPdf(store);

    fireEvent.click(frameCheckbox());
    expect(input('Наименование').value).toBe('Поиск максимума');
    expect(input('Обозначение').value).toBe('');
    expect(input('Автор').value).toBe('');
    expect(input('Проверил').value).toBe('');
    expect(input('Организация').value).toBe('');
  });

  it('заголовок по умолчанию берётся из doc.title, если он задан', () => {
    const store = storeWith('документ "Отчёт"\nалгоритм "Схема":\n  процесс "x"\n');
    renderAndOpenPdf(store);

    fireEvent.click(frameCheckbox());
    expect(input('Наименование').value).toBe('Отчёт');
  });

  it('Tab не выходит из диалога, Esc и «Отмена» закрывают и возвращают фокус', () => {
    const store = storeWith();
    renderAndOpenPdf(store);
    const dialog = screen.getByRole('dialog', { name: 'Экспорт в PDF' });
    const toggle = screen.getByRole('button', { name: 'Экспорт' });
    expect(document.activeElement).toBe(dialog);

    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(paperSelect());
    fireEvent.keyDown(paperSelect(), { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(submitButton());
    fireEvent.keyDown(submitButton(), { key: 'Tab' });
    expect(document.activeElement).toBe(paperSelect());

    fireEvent.keyDown(paperSelect(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(toggle);

    openPdfFromMenu();
    fireEvent.click(cancelButton());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it('клик по затемнению закрывает диалог, по содержимому — нет', () => {
    const store = storeWith();
    renderAndOpenPdf(store);
    const dialog = screen.getByRole('dialog');
    const backdrop = dialog.parentElement;
    expect(backdrop).not.toBeNull();
    fireEvent.mouseDown(dialog);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.mouseDown(backdrop as HTMLElement);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('диалог PDF: экспорт и сеанс документа', () => {
  it('скачивает весь документ с выбранными параметрами, не меняя dirty и историю', async () => {
    const store = storeWith();
    store.edit({ op: 'setTitle', title: 'Отчёт' });
    const before = store.getState();
    expect(before.file.dirty).toBe(true);
    exportPdfMock.mockResolvedValue(PDF_BLOB);
    renderAndOpenPdf(store);

    fireEvent.change(paperSelect(), { target: { value: 'A3' } });
    fireEvent.click(frameCheckbox());
    change('Наименование', 'Схема поиска');
    change('Обозначение', 'ГС-01');
    change('Автор', 'Иванов');
    change('Проверил', 'Петров');
    change('Организация', 'МГТУ');
    fireEvent.click(submitButton());
    await flush();

    expect(exportPdfMock).toHaveBeenCalledTimes(1);
    expect(exportPdfMock).toHaveBeenCalledWith(before.doc, {
      paper: 'A3',
      frame: true,
      title: 'Схема поиска',
      designation: 'ГС-01',
      author: 'Иванов',
      reviewer: 'Петров',
      organization: 'МГТУ',
    });
    expect(createObjectURL).toHaveBeenCalledWith(PDF_BLOB);
    expect(clickedLinks).toEqual([{ download: 'лаб 1.pdf', href: 'blob:export-1' }]);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:export-1'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Экспорт' }));

    const after = store.getState();
    expect(after.file).toEqual(before.file);
    expect(after.file.dirty).toBe(true);
    expect(after.text).toBe(before.text);
    expect(after.doc).toBe(before.doc);
    expect(after.selection).toBe(before.selection);
    expect(after.activeSchemeId).toBe(before.activeSchemeId);
    expect(after.canUndo).toBe(before.canUndo);
    expect(after.canRedo).toBe(before.canRedo);
    expect(after.notice).toBe(before.notice);
  });

  it('помнит параметры в сеансе текущего документа и не переносит их в другой файл', async () => {
    const store = storeWith();
    exportPdfMock.mockResolvedValue(PDF_BLOB);
    renderAndOpenPdf(store);

    fireEvent.change(paperSelect(), { target: { value: 'A3' } });
    fireEvent.click(frameCheckbox());
    change('Обозначение', 'ГС-01');
    change('Организация', 'МГТУ');
    fireEvent.click(submitButton());
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();

    // Правка того же документа не сбрасывает его настройки PDF.
    act(() => {
      store.setText('алгоритм "Поиск максимума":\n  процесс "новое"\n');
    });
    openPdfFromMenu();
    expect(paperSelect().value).toBe('A3');
    expect(frameCheckbox().checked).toBe(true);
    expect(input('Обозначение').value).toBe('ГС-01');
    expect(input('Организация').value).toBe('МГТУ');
    fireEvent.click(cancelButton());

    // Другой открытый файл начинает со своих значений по умолчанию.
    act(() => {
      store.loadText('другой.gost', 'алгоритм "Другая":\n  процесс "y"\n', 'fs');
    });
    openPdfFromMenu();
    expect(paperSelect().value).toBe('A4');
    expect(frameCheckbox().checked).toBe(false);
    fireEvent.click(frameCheckbox());
    expect(input('Наименование').value).toBe('Другая');
    expect(input('Обозначение').value).toBe('');
    expect(input('Организация').value).toBe('');
  });

  it('даже файл с тем же именем, но другим содержимым, не наследует настройки PDF', async () => {
    const store = storeWith(VALID_TEXT, 'один.gost');
    exportPdfMock.mockResolvedValue(PDF_BLOB);
    renderAndOpenPdf(store);
    fireEvent.change(paperSelect(), { target: { value: 'A3' } });
    fireEvent.click(submitButton());
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => {
      store.loadText('один.gost', 'алгоритм "Другая":\n  процесс "y"\n', 'fs');
    });
    openPdfFromMenu();
    expect(paperSelect().value).toBe('A4');
  });

  it('«Новый» сбрасывает настройки PDF, даже если имя файла совпадает', async () => {
    const store = new EditorStore();
    exportPdfMock.mockResolvedValue(PDF_BLOB);
    renderAndOpenPdf(store);

    fireEvent.change(paperSelect(), { target: { value: 'A3' } });
    fireEvent.click(frameCheckbox());
    change('Обозначение', 'СТАР-01');
    fireEvent.click(submitButton());
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => {
      store.newDocument();
    });
    openPdfFromMenu();
    expect(paperSelect().value).toBe('A4');
    expect(frameCheckbox().checked).toBe(false);
    fireEvent.click(frameCheckbox());
    expect(input('Наименование').value).toBe('Новый алгоритм');
    expect(input('Обозначение').value).toBe('');
  });

  it('смена файла при открытом диалоге закрывает его и не переносит параметры', () => {
    const store = storeWith();
    renderAndOpenPdf(store);
    fireEvent.change(paperSelect(), { target: { value: 'A3' } });
    fireEvent.click(frameCheckbox());

    act(() => {
      store.loadText('другой.gost', 'алгоритм "Другая":\n  процесс "y"\n', 'fs');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(exportPdfMock).not.toHaveBeenCalled();

    openPdfFromMenu();
    expect(paperSelect().value).toBe('A4');
    expect(frameCheckbox().checked).toBe(false);
  });
});

describe('диалог PDF: недопустимый DSL и устаревшие данные', () => {
  it('пункт меню PDF недоступен при ошибках текста', () => {
    const store = storeWith();
    store.setText(INVALID_TEXT);
    render(<Harness store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Экспорт' }));
    const pdf = screen.getByRole('menuitem', { name: 'PDF — весь документ' }) as HTMLButtonElement;
    expect(pdf.disabled).toBe(true);
    fireEvent.click(pdf);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(exportPdfMock).not.toHaveBeenCalled();
  });

  it('если текст стал некорректным при открытом диалоге, экспорт заблокирован', () => {
    const store = storeWith();
    renderAndOpenPdf(store);
    act(() => {
      store.setText(INVALID_TEXT);
    });

    expect(screen.getByText(/Текст содержит ошибки/)).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
    fireEvent.click(submitButton());
    expect(exportPdfMock).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('если текст стал некорректным во время экспорта, PDF не скачивается', async () => {
    const store = storeWith();
    const pending = deferred<Blob>();
    exportPdfMock.mockReturnValue(pending.promise);
    renderAndOpenPdf(store);
    fireEvent.click(submitButton());
    await waitFor(() => expect(exportPdfMock).toHaveBeenCalledTimes(1));

    act(() => {
      store.setText(INVALID_TEXT);
    });
    pending.resolve(PDF_BLOB);
    await flush();

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clickedLinks).toHaveLength(0);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Сначала исправьте ошибки');
    expect(submitButton().disabled).toBe(true);
  });

  it('если корректный документ изменился во время экспорта, PDF не скачивается', async () => {
    const store = storeWith();
    const pending = deferred<Blob>();
    exportPdfMock.mockReturnValue(pending.promise);
    renderAndOpenPdf(store);
    fireEvent.click(submitButton());

    act(() => {
      store.setText('алгоритм "Другая":\n  процесс "новое"\n');
    });
    pending.resolve(PDF_BLOB);
    await flush();

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clickedLinks).toHaveLength(0);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Документ изменился');
  });

  it('смена файла во время экспорта не скачивает PDF старого документа', async () => {
    const store = storeWith();
    const pending = deferred<Blob>();
    exportPdfMock.mockReturnValue(pending.promise);
    renderAndOpenPdf(store);
    fireEvent.click(submitButton());

    act(() => {
      store.loadText('другой.gost', 'алгоритм "Другая":\n  процесс "y"\n', 'fs');
    });
    pending.resolve(PDF_BLOB);
    await flush();

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clickedLinks).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.getState().notice?.kind).toBe('error');
    expect(store.getState().notice?.text).toContain('Документ изменился');
  });
});

describe('диалог PDF: busy и ошибки', () => {
  it('busy блокирует поля, кнопки, Esc и повторный запуск', async () => {
    const store = storeWith();
    const pending = deferred<Blob>();
    exportPdfMock.mockReturnValue(pending.promise);
    renderAndOpenPdf(store);
    const dialog = screen.getByRole('dialog');
    const submit = submitButton();
    const cancel = cancelButton();

    fireEvent.click(submit);
    await waitFor(() => expect(exportPdfMock).toHaveBeenCalledTimes(1));
    expect(dialog.getAttribute('aria-busy')).toBe('true');
    expect(paperSelect().disabled).toBe(true);
    expect(frameCheckbox().disabled).toBe(true);
    expect(submit.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('Подготовка PDF');
    expect(createObjectURL).not.toHaveBeenCalled();

    fireEvent.click(submit);
    fireEvent.click(cancel);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await flush();
    expect(exportPdfMock).toHaveBeenCalledTimes(1);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();

    pending.resolve(PDF_BLOB);
    await flush();

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickedLinks).toEqual([{ download: 'лаб 1.pdf', href: 'blob:export-1' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Экспорт' }).getAttribute('aria-busy')).toBeNull();
  });

  it('ошибка exportPdf показывает русское сообщение, снимает busy и позволяет повторить', async () => {
    const store = storeWith();
    exportPdfMock.mockRejectedValueOnce(new Error('Слишком большой документ для печати'));
    renderAndOpenPdf(store);
    fireEvent.change(paperSelect(), { target: { value: 'A3' } });
    fireEvent.click(frameCheckbox());
    change('Автор', 'Иванов');
    fireEvent.click(submitButton());
    await flush();

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Не удалось экспортировать PDF');
    expect(alert.textContent).toContain('Слишком большой документ для печати');
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clickedLinks).toHaveLength(0);
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBeNull();
    expect(submitButton().disabled).toBe(false);
    expect(paperSelect().value).toBe('A3');
    expect(frameCheckbox().checked).toBe(true);
    expect(input('Автор').value).toBe('Иванов');

    exportPdfMock.mockResolvedValue(PDF_BLOB);
    fireEvent.click(submitButton());
    await flush();
    expect(exportPdfMock).toHaveBeenLastCalledWith(store.getState().doc, {
      paper: 'A3',
      frame: true,
      title: 'Поиск максимума',
      designation: '',
      author: 'Иванов',
      reviewer: '',
      organization: '',
    });
    expect(clickedLinks).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('неизвестная ошибка без сообщения показывает запасной текст', async () => {
    const store = storeWith();
    exportPdfMock.mockRejectedValueOnce('не ошибка');
    renderAndOpenPdf(store);
    fireEvent.click(submitButton());
    await flush();

    expect(screen.getByRole('alert').textContent).toContain('неизвестная ошибка');
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
