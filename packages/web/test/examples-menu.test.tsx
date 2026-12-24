// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toolbar } from '../src/components/Toolbar';
import { EXAMPLES, type Example } from '../src/examples/examples';
import { FileController } from '../src/files/FileController';
import { useFileSession } from '../src/files/useFileSession';
import { t } from '../src/i18n';
import { installShortcuts } from '../src/keyboard/shortcuts';
import { EditorStore } from '../src/store/EditorStore';
import { useEditor } from '../src/store/useEditor';
import { FakeDisk, FakeFileService, MemoryAutosave } from './fakeFiles';

const A = 'алгоритм "A":\n  процесс "первое"\n';
const MINE = 'алгоритм "A":\n  процесс "моя правка"\n';
const TITLES = EXAMPLES.map((example) => t(example.titleKey));

function exampleById(id: string): Example {
  const found = EXAMPLES.find((example) => example.id === id);
  if (found === undefined) throw new Error(`нет примера ${id}`);
  return found;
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

function toggleButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: t('examples.menu') }) as HTMLButtonElement;
}

function openMenu(): HTMLButtonElement {
  const toggle = toggleButton();
  fireEvent.click(toggle);
  return toggle;
}

function item(name: string): HTMLButtonElement {
  return screen.getByRole('menuitem', { name }) as HTMLButtonElement;
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('меню «Примеры» в Toolbar', () => {
  it('стоит сразу после «Новый» и открывает доступное меню из четырёх примеров', () => {
    const fixture = setup();
    renderToolbar(fixture);
    const buttons = screen.getAllByRole('button');
    const newButton = screen.getByRole('button', { name: 'Новый' });
    const toggle = toggleButton();

    expect(buttons.indexOf(toggle)).toBe(buttons.indexOf(newButton) + 1);
    expect(toggle.getAttribute('aria-haspopup')).toBe('menu');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBeNull();
    expect(toggle.getAttribute('title')).toBe(t('examples.menuLabel'));
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu', { name: t('examples.menuLabel') });
    expect(toggle.getAttribute('aria-controls')).toBe(menu.id);
    expect(screen.getAllByRole('menuitem').map((node) => node.textContent)).toEqual(TITLES);
    expect(document.activeElement).toBe(item(TITLES[0] as string));

    fireEvent.click(toggle);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('не ломает «Экспорт» и «Настройки» рядом в панели', () => {
    const fixture = setup();
    renderToolbar(fixture);

    openMenu();
    expect(screen.queryByRole('menu', { name: t('examples.menuLabel') })).not.toBeNull();
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'Экспорт' }));
    expect(screen.getByRole('menu', { name: 'Экспорт активной схемы' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'SVG' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));
    expect(screen.getByLabelText('Нотация')).toBeTruthy();
  });

  it('Esc закрывает меню и возвращает фокус на кнопку', () => {
    const fixture = setup();
    renderToolbar(fixture);
    const toggle = openMenu();
    expect(document.activeElement).toBe(item(TITLES[0] as string));

    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });

  it('клик внутри меню не закрывает его, а клик/нажатие вне — закрывает', () => {
    const fixture = setup();
    renderToolbar(fixture);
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
    const fixture = setup();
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
    renderToolbar(fixture);
    // Как в App: глобальные горячие клавиши ставятся после монтирования дочерних компонентов.
    const remove = installShortcuts(window, handlers);
    try {
      const toggle = openMenu();
      expect(document.activeElement).toBe(item(TITLES[0] as string));

      fireEvent.keyDown(document.activeElement ?? document, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(item(TITLES[1] as string));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(item(TITLES[2] as string));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'End' });
      expect(document.activeElement).toBe(item(TITLES[3] as string));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(item(TITLES[0] as string));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'ArrowUp' });
      expect(document.activeElement).toBe(item(TITLES[3] as string));
      fireEvent.keyDown(document.activeElement ?? document, { key: 'Home' });
      expect(document.activeElement).toBe(item(TITLES[0] as string));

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
    const fixture = setup();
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
    renderToolbar(fixture);
    const outside = document.createElement('div');
    outside.tabIndex = 0;
    outside.textContent = 'вне меню';
    document.body.appendChild(outside);
    const remove = installShortcuts(window, handlers);
    try {
      openMenu();
      const last = item(TITLES[3] as string);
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

describe('меню «Примеры»: загрузка и защита несохранённых правок', () => {
  it('выбор примера при dirty спрашивает подтверждение и загружает новый документ', async () => {
    const fixture = setup();
    fixture.files.openName = 'a.gost';
    await fixture.controller.open();
    fixture.store.setText(MINE);
    renderToolbar(fixture);
    expect(fixture.store.getState().file.dirty).toBe(true);

    const branch = exampleById('branching');
    fixture.confirmAnswers.push(true);
    const toggle = openMenu();
    fireEvent.click(item(t(branch.titleKey)));
    await flush();

    expect(fixture.confirmed).toEqual([t('confirm.discard')]);
    const state = fixture.store.getState();
    expect(state.text).toBe(branch.text);
    expect(state.file).toEqual({ name: branch.fileName, dirty: false, source: 'new' });
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(toggle);

    fixture.files.saveName = 'новый-пример.gost';
    await act(async () => {
      await fixture.controller.save();
    });
    expect(fixture.disk.read('a.gost').text).toBe(A);
    expect(fixture.disk.read('новый-пример.gost').text).toBe(branch.text);
  });

  it('отказ в подтверждении оставляет документ и закрывает меню', async () => {
    const fixture = setup();
    fixture.files.openName = 'a.gost';
    await fixture.controller.open();
    fixture.store.setText(MINE);
    renderToolbar(fixture);

    fixture.confirmAnswers.push(false);
    const loop = exampleById('loop');
    const toggle = openMenu();
    fireEvent.click(item(t(loop.titleKey)));
    await flush();

    expect(fixture.confirmed).toEqual([t('confirm.discard')]);
    const state = fixture.store.getState();
    expect(state.text).toBe(MINE);
    expect(state.file).toEqual({ name: 'a.gost', dirty: true, source: 'fs' });
    expect(state.canUndo).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it('без несохранённых правок пример загружается без подтверждения', async () => {
    const fixture = setup();
    renderToolbar(fixture);

    const choice = exampleById('switch');
    openMenu();
    fireEvent.click(item(t(choice.titleKey)));
    await flush();

    expect(fixture.confirmed).toEqual([]);
    const state = fixture.store.getState();
    expect(state.text).toBe(choice.text);
    expect(state.file).toEqual({ name: choice.fileName, dirty: false, source: 'new' });
    expect(state.canUndo).toBe(false);
  });
});
