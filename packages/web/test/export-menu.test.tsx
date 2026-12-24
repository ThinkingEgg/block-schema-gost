// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportMenu } from '../src/components/ExportMenu';
import { Toolbar } from '../src/components/Toolbar';
import { ImageTooLargeError, type exportImage } from '../src/export/image';
import { downloadBlob, exportFileName } from '../src/files/download';
import { FileController } from '../src/files/FileController';
import { installShortcuts } from '../src/keyboard/shortcuts';
import { renderScheme, type RenderedScheme } from '../src/store/derive';
import { EditorStore } from '../src/store/EditorStore';
import { useEditor } from '../src/store/useEditor';
import { FakeDisk, FakeFileService, MemoryAutosave } from './fakeFiles';

type ExportImage = typeof exportImage;

const { exportImageMock } = vi.hoisted(() => ({
  exportImageMock: vi.fn<(rendered: RenderedScheme, format: 'svg' | 'png') => Promise<Blob>>(),
}));

vi.mock('../src/export/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/export/image')>();
  return { ...actual, exportImage: exportImageMock as unknown as ExportImage };
});

const VALID_TEXT = 'алгоритм "Поиск максимума":\n  процесс "действие"\n';
const TWO_SCHEMES = 'алгоритм "Первая":\n  процесс "a"\n\nфункция "Вторая":\n  процесс "b"\n';
const INVALID_TEXT = 'алгоритм "Сломано":\n  процесс\n';
const SVG_BLOB = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], {
  type: 'image/svg+xml',
});
const PNG_BLOB = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });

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
  exportImageMock.mockReset();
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

function renderMenu(store: EditorStore) {
  return render(<Harness store={store} />);
}

function openMenu(): HTMLButtonElement {
  const toggle = screen.getByRole('button', { name: 'Экспорт' }) as HTMLButtonElement;
  fireEvent.click(toggle);
  return toggle;
}

async function flush(ms = 10): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function item(name: string): HTMLButtonElement {
  return screen.getByRole('menuitem', { name }) as HTMLButtonElement;
}

describe('меню «Экспорт»: доступность и открытие', () => {
  it('интегрировано в Toolbar и открывает меню с пунктами SVG и PNG 300 dpi', () => {
    const store = storeWith();
    const controller = new FileController({
      store,
      files: new FakeFileService(new FakeDisk()),
      autosave: new MemoryAutosave(),
    });
    render(
      <Toolbar
        state={store.getState()}
        store={store}
        controller={controller}
        session={controller.getSession()}
        onInsert={vi.fn()}
      />,
    );
    const toggle = screen.getByRole('button', { name: 'Экспорт' });
    expect(toggle.getAttribute('aria-haspopup')).toBe('menu');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menu', { name: 'Экспорт активной схемы' })).toBeTruthy();
    expect(item('SVG').disabled).toBe(false);
    expect(item('PNG (300 dpi)').disabled).toBe(false);
    expect(item('PDF — весь документ').disabled).toBe(false);
    expect(item('SVG').title).toBe('Скачать активную схему в SVG');
    expect(item('PNG (300 dpi)').title).toBe('Скачать активную схему в PNG 300 dpi');
    expect(item('PDF — весь документ').title).toBe('Скачать весь документ в PDF');
    expect(document.activeElement).toBe(item('SVG'));
  });

  it('повторный клик по кнопке закрывает меню', () => {
    const store = storeWith();
    renderMenu(store);
    const toggle = openMenu();
    expect(screen.queryByRole('menu')).not.toBeNull();
    fireEvent.click(toggle);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('меню «Экспорт»: закрытие по Esc и клику вне', () => {
  it('Esc закрывает меню и возвращает фокус на кнопку «Экспорт»', () => {
    const store = storeWith();
    renderMenu(store);
    const toggle = openMenu();
    expect(document.activeElement).toBe(item('SVG'));

    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });

  it('клик внутри меню не закрывает его, а клик/нажатие вне — закрывает', () => {
    const store = storeWith();
    renderMenu(store);
    openMenu();
    const menu = screen.getByRole('menu');

    fireEvent.pointerDown(menu);
    fireEvent.mouseDown(menu);
    fireEvent.click(menu);
    expect(screen.queryByRole('menu')).not.toBeNull();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();

    openMenu();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();

    openMenu();
    fireEvent.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('стрелки/Home/End водят фокус по пунктам, а клавиши меню не срабатывают как команды редактора', () => {
    const store = storeWith();
    const handlers = {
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
    renderMenu(store);
    // Как в App: глобальные горячие клавиши ставятся после монтирования дочерних компонентов.
    const remove = installShortcuts(window, handlers);
    try {
      const toggle = openMenu();
      expect(document.activeElement).toBe(item('SVG'));

      fireEvent.keyDown(document.activeElement ?? document, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(item('PNG (300 dpi)'));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(item('PDF — весь документ'));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(item('SVG'));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'ArrowUp' });
      expect(document.activeElement).toBe(item('PDF — весь документ'));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'Home' });
      expect(document.activeElement).toBe(item('SVG'));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'End' });
      expect(document.activeElement).toBe(item('PDF — весь документ'));

      fireEvent.keyDown(document.activeElement ?? document, { key: 'p' });
      fireEvent.keyDown(document.activeElement ?? document, { key: 'Delete' });
      expect(handlers.palette).not.toHaveBeenCalled();
      expect(handlers.delete).not.toHaveBeenCalled();
      expect(handlers.selectNext).not.toHaveBeenCalled();
      expect(handlers.selectPrev).not.toHaveBeenCalled();

      fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(toggle);
      expect(handlers.escape).not.toHaveBeenCalled();
    } finally {
      remove();
    }
  });

  it('при уходе фокуса из меню по Tab меню закрывается и перехват клавиатуры прекращается', () => {
    const store = storeWith();
    const handlers = {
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
    renderMenu(store);
    const outside = document.createElement('div');
    outside.tabIndex = 0;
    outside.textContent = 'вне меню';
    document.body.appendChild(outside);
    const remove = installShortcuts(window, handlers);
    try {
      openMenu();
      expect(document.activeElement).toBe(item('SVG'));
      const last = item('PDF — весь документ');
      last.focus();
      fireEvent.keyDown(last, { key: 'Tab' });
      // Браузер переводит фокус на следующий элемент за меню.
      act(() => {
        outside.focus();
      });
      expect(screen.queryByRole('menu')).toBeNull();

      fireEvent.keyDown(outside, { key: 'ArrowDown' });
      fireEvent.keyDown(outside, { key: 'p' });
      expect(handlers.selectNext).toHaveBeenCalledTimes(1);
      expect(handlers.palette).toHaveBeenCalledTimes(1);
    } finally {
      remove();
      outside.remove();
    }
  });
});

describe('меню «Экспорт»: успешный экспорт', () => {
  it('SVG: вызывает exportImage с renderScheme активной схемы, скачивает и очищает URL', async () => {
    const store = storeWith();
    exportImageMock.mockResolvedValue(SVG_BLOB);
    const before = store.getState();
    const expected = renderScheme(before.doc, before.activeSchemeId);
    renderMenu(store);

    openMenu();
    fireEvent.click(item('SVG'));
    await flush();

    expect(exportImageMock).toHaveBeenCalledTimes(1);
    expect(exportImageMock).toHaveBeenCalledWith(expected, 'svg');
    expect(createObjectURL).toHaveBeenCalledWith(SVG_BLOB);
    expect(clickedLinks).toEqual([
      { download: 'лаб 1 - Поиск максимума.svg', href: 'blob:export-1' },
    ]);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:export-1'));
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Экспорт' }));

    const after = store.getState();
    expect(after.file).toEqual(before.file);
    expect(after.text).toBe(before.text);
    expect(after.doc).toBe(before.doc);
    expect(after.selection).toBe(before.selection);
    expect(after.activeSchemeId).toBe(before.activeSchemeId);
    expect(after.canUndo).toBe(before.canUndo);
    expect(after.canRedo).toBe(before.canRedo);
    expect(after.notice).toBe(before.notice);
  });

  it('PNG 300 dpi: экспортирует активную (вторую) схему и даёт имя .png', async () => {
    const store = storeWith(TWO_SCHEMES, 'файл.gost');
    const schemes = store.getState().doc.schemes;
    expect(schemes).toHaveLength(2);
    const second = schemes[1];
    store.setActiveScheme(second.id);
    const before = store.getState();
    const expected = renderScheme(before.doc, second.id);
    exportImageMock.mockResolvedValue(PNG_BLOB);
    renderMenu(store);

    openMenu();
    fireEvent.click(item('PNG (300 dpi)'));
    await flush();

    expect(exportImageMock).toHaveBeenCalledWith(expected, 'png');
    expect(createObjectURL).toHaveBeenCalledWith(PNG_BLOB);
    expect(clickedLinks).toEqual([{ download: 'файл - Вторая.png', href: 'blob:export-1' }]);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:export-1'));
  });

  it('не меняет dirty и историю даже у несохранённого документа', async () => {
    const store = storeWith();
    store.edit({ op: 'setTitle', title: 'Титул' });
    const before = store.getState();
    expect(before.file.dirty).toBe(true);
    expect(before.canUndo).toBe(true);
    exportImageMock.mockResolvedValue(SVG_BLOB);
    renderMenu(store);

    openMenu();
    fireEvent.click(item('SVG'));
    await flush();

    const after = store.getState();
    expect(after.file.dirty).toBe(true);
    expect(after.file.name).toBe(before.file.name);
    expect(after.text).toBe(before.text);
    expect(after.doc).toBe(before.doc);
    expect(after.canUndo).toBe(before.canUndo);
    expect(after.canRedo).toBe(before.canRedo);
    expect(after.selection).toBe(before.selection);
    expect(after.notice).toBe(before.notice);

    // Отмена возвращает состояние до правки заголовка, а не «отменяет экспорт».
    store.undo();
    expect(store.getState().doc.title).toBeUndefined();
  });
});

describe('меню «Экспорт»: недопустимый DSL', () => {
  it('пункты недоступны, устаревшая схема не выгружается', async () => {
    const store = storeWith();
    const staleDoc = store.getState().doc;
    store.setText(INVALID_TEXT);
    expect(store.getState().doc).toBe(staleDoc);
    exportImageMock.mockResolvedValue(SVG_BLOB);
    renderMenu(store);

    openMenu();
    expect(item('SVG').disabled).toBe(true);
    expect(item('PNG (300 dpi)').disabled).toBe(true);
    expect(item('PDF — весь документ').disabled).toBe(true);
    expect(screen.getByText(/Текст содержит ошибки/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(item('SVG'));
    fireEvent.click(item('PNG (300 dpi)'));
    await flush();

    expect(exportImageMock).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clickedLinks).toHaveLength(0);
  });

  it('если текст стал некорректным во время экспорта, файл не скачивается', async () => {
    const store = storeWith();
    const pending = deferred<Blob>();
    exportImageMock.mockReturnValue(pending.promise);
    renderMenu(store);

    openMenu();
    fireEvent.click(item('SVG'));
    expect(exportImageMock).toHaveBeenCalledTimes(1);

    act(() => {
      store.setText(INVALID_TEXT);
    });
    expect(item('SVG').disabled).toBe(true);

    pending.resolve(SVG_BLOB);
    await flush();

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clickedLinks).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toContain('Сначала исправьте ошибки');
    expect(screen.getByRole('button', { name: 'Экспорт' }).getAttribute('aria-busy')).toBeNull();
  });

  it('если корректный документ изменился во время экспорта, устаревший файл не скачивается', async () => {
    const store = storeWith();
    const pending = deferred<Blob>();
    exportImageMock.mockReturnValue(pending.promise);
    renderMenu(store);

    openMenu();
    fireEvent.click(item('SVG'));
    act(() => {
      store.setText('алгоритм "Другая":\n  процесс "новое"\n');
    });

    pending.resolve(SVG_BLOB);
    await flush();

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Документ изменился');
    expect(item('SVG').disabled).toBe(false);
  });
});

describe('меню «Экспорт»: busy и ошибки', () => {
  it('busy: блокирует повторный запуск и пункты, показывает статус, затем снимается', async () => {
    const store = storeWith();
    const pending = deferred<Blob>();
    exportImageMock.mockReturnValue(pending.promise);
    renderMenu(store);

    const toggle = openMenu();
    const svg = item('SVG');
    const png = item('PNG (300 dpi)');
    fireEvent.click(svg);

    expect(exportImageMock).toHaveBeenCalledTimes(1);
    expect(toggle.getAttribute('aria-busy')).toBe('true');
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    expect(toggle.textContent).toContain('Экспорт…');
    expect(screen.getByRole('menu').getAttribute('aria-busy')).toBe('true');
    expect(svg.disabled).toBe(true);
    expect(png.disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('Подготовка файла');
    expect(createObjectURL).not.toHaveBeenCalled();

    fireEvent.click(svg);
    fireEvent.click(png);
    fireEvent.click(toggle);
    await flush();
    expect(exportImageMock).toHaveBeenCalledTimes(1);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeNull();

    pending.resolve(SVG_BLOB);
    await flush();

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickedLinks).toHaveLength(1);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(toggle.getAttribute('aria-busy')).toBeNull();
    expect(toggle.getAttribute('aria-disabled')).toBeNull();
    expect(toggle.textContent).toContain('Экспорт');
  });

  it('ImageTooLargeError: понятное сообщение, busy снят, можно повторить', async () => {
    const store = storeWith();
    const pending = deferred<Blob>();
    exportImageMock.mockReturnValue(pending.promise);
    renderMenu(store);

    const toggle = openMenu();
    fireEvent.click(item('PNG (300 dpi)'));
    pending.reject(new ImageTooLargeError());
    await flush();

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('слишком большая');
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clickedLinks).toHaveLength(0);
    expect(screen.queryByRole('menu')).not.toBeNull();
    expect(toggle.getAttribute('aria-busy')).toBeNull();
    expect(item('SVG').disabled).toBe(false);
    expect(item('PNG (300 dpi)').disabled).toBe(false);

    exportImageMock.mockResolvedValue(SVG_BLOB);
    fireEvent.click(item('SVG'));
    await flush();
    expect(exportImageMock).toHaveBeenLastCalledWith(expect.anything(), 'svg');
    expect(clickedLinks).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('прочие ошибки показывают причину, не скачивают файл и сбрасывают busy', async () => {
    const store = storeWith();
    exportImageMock.mockRejectedValue(new Error('нет 2D-контекста'));
    renderMenu(store);

    const toggle = openMenu();
    fireEvent.click(item('PNG (300 dpi)'));
    await flush();

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Не удалось экспортировать схему');
    expect(alert.textContent).toContain('нет 2D-контекста');
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clickedLinks).toHaveLength(0);
    expect(toggle.getAttribute('aria-busy')).toBeNull();
    expect(item('PNG (300 dpi)').disabled).toBe(false);
  });

  it('ошибка после закрытия меню показывается уведомлением store', async () => {
    const store = storeWith();
    const pending = deferred<Blob>();
    exportImageMock.mockReturnValue(pending.promise);
    renderMenu(store);

    const toggle = openMenu();
    fireEvent.click(item('SVG'));
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(store.getState().notice).toBeNull();

    pending.reject(new Error('диск занят'));
    await flush();

    expect(store.getState().notice?.kind).toBe('error');
    expect(store.getState().notice?.text).toContain('диск занят');
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(toggle.getAttribute('aria-busy')).toBeNull();
    expect(store.getState().file.dirty).toBe(false);
    expect(store.getState().canUndo).toBe(true);
  });
});

describe('безопасные имена файлов экспорта', () => {
  it('строит имя из файла и схемы, убирая расширение и запрещённые символы', () => {
    expect(exportFileName('Лаб 1.gost', 'Поиск максимума', 'svg')).toBe(
      'Лаб 1 - Поиск максимума.svg',
    );
    const name = exportFileName('C:\\fakepath\\отчёт:2026?.gost', 'a/b\\c*d?"e<f>g|h', 'png');
    expect(name).toBe('отчёт-2026 - a-b-c-d-e-f-g-h.png');
    expect(name).not.toMatch(/[<>:"/\\|?*\u0000-\u001f]/);
    expect(name.endsWith('.png')).toBe(true);
    expect(exportFileName('лаб:1.gost', '', 'pdf')).toBe('лаб-1.pdf');
    expect(exportFileName('', '', 'pdf')).toBe('схема.pdf');
  });

  it('защищает от зарезервированных имён Windows, пустых частей и длинных имён', () => {
    expect(exportFileName('CON.gost', 'NUL', 'svg')).toBe('_CON - _NUL.svg');
    expect(exportFileName('CON.txt.gost', 'схема', 'svg')).toBe('_CON.txt - схема.svg');
    expect(exportFileName('...', '***', 'svg')).toBe('схема.svg');
    expect(exportFileName('', '', 'png')).toBe('схема.png');
    expect(exportFileName('a.gost', '..', 'png')).toBe('a.png');
    const long = exportFileName(`${'я'.repeat(300)}.gost`, 'ж'.repeat(300), 'svg');
    expect(long.length).toBeLessThanOrEqual(127);
    expect(long.endsWith('.svg')).toBe(true);
  });

  it('downloadBlob кликает по временной ссылке и освобождает URL', async () => {
    const blob = new Blob(['данные'], { type: 'image/svg+xml' });
    downloadBlob('файл.svg', blob);
    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(clickedLinks).toEqual([{ download: 'файл.svg', href: 'blob:export-1' }]);
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:export-1'));
  });

  it('downloadBlob освобождает URL и убирает ссылку, даже если клик бросил ошибку', async () => {
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementationOnce(() => {
      throw new Error('сбой клика');
    });
    expect(() => downloadBlob('файл.png', new Blob(['x']))).toThrow('сбой клика');
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:export-1'));
  });
});
