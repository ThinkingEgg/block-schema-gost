// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const editorMounts = vi.hoisted(() => ({ count: 0, unmounts: 0 }));

vi.mock('../src/components/TextEditor', async () => {
  const React = await import('react');
  return {
    TextEditor: () => {
      React.useEffect(() => {
        editorMounts.count += 1;
        return () => {
          editorMounts.unmounts += 1;
        };
      }, []);
      return React.createElement('div', { 'data-testid': 'text-editor' });
    },
  };
});

import { App } from '../src/App';
import { FileController } from '../src/files/FileController';
import { getLanguage, LANGUAGE_PREF_KEY, setLanguage } from '../src/i18n';
import { EditorStore } from '../src/store/EditorStore';
import { FakeDisk, FakeFileService, MemoryAutosave } from './fakeFiles';

beforeEach(() => {
  localStorage.clear();
  setLanguage('ru');
  localStorage.clear();
  document.documentElement.lang = 'ru';
  editorMounts.count = 0;
  editorMounts.unmounts = 0;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage('ru');
  localStorage.clear();
  document.documentElement.lang = 'ru';
});

function setup() {
  const store = new EditorStore();
  store.loadText('файл.gost', 'алгоритм "A":\n  процесс "x"\n  процесс "y"\n', 'fs');
  store.select('b1');
  expect(store.edit({ op: 'setText', id: 'b1', text: 'z' }).ok).toBe(true);
  const disk = new FakeDisk();
  const files = new FakeFileService(disk, true);
  const controller = new FileController({
    store,
    files,
    autosave: new MemoryAutosave(),
    pollMs: 1_000_000,
    autosaveDelayMs: 1_000_000,
  });
  return { store, controller };
}

describe('App: смена языка интерфейса', () => {
  it('обновляет все компоненты, html lang, title и ARIA, не сбрасывая редактор и состояние', () => {
    const { store, controller } = setup();
    const before = store.getState();
    render(<App store={store} controller={controller} />);
    const editorNode = screen.getByTestId('text-editor');
    expect(editorMounts.count).toBe(1);
    expect(document.documentElement.lang).toBe('ru');
    expect(document.title).toBe('• файл.gost — ГОСТ-схемы');

    fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Язык интерфейса' }), {
      target: { value: 'en' },
    });

    expect(getLanguage()).toBe('en');
    expect(localStorage.getItem(`gost.${LANGUAGE_PREF_KEY}`)).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('• файл.gost — GOST diagrams');
    expect(editorMounts.count).toBe(1);
    expect(editorMounts.unmounts).toBe(0);
    expect(screen.getByTestId('text-editor')).toBe(editorNode);

    expect(screen.getByLabelText('File and editing')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save as' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Examples' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Redo (Ctrl+Shift+Z)' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Insert' })).toBeTruthy();
    expect(screen.getByRole('separator', { name: 'Resize panes' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Text (DSL)' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Scheme' })).toBeTruthy();
    expect(screen.getByRole('toolbar', { name: 'Zoom' })).toBeTruthy();
    expect(screen.getByRole('tablist', { name: 'Schemes' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Diagnostics' })).toBeTruthy();
    expect(screen.getByRole('complementary', { name: 'Properties' })).toBeTruthy();
    const properties = screen.getByRole('complementary', { name: 'Properties' });
    expect(within(properties).getByLabelText('Text')).toBeTruthy();
    expect(within(properties).getByLabelText('Page break')).toBeTruthy();
    expect(within(properties).getByRole('button', { name: 'Delete' })).toBeTruthy();
    expect(within(properties).getByRole('button', { name: 'Move up' })).toBeTruthy();
    expect(within(properties).getByRole('button', { name: 'Move down' })).toBeTruthy();

    const after = store.getState();
    expect(after.text).toBe(before.text);
    expect(after.doc).toBe(before.doc);
    expect(after.selection).toBe('b1');
    expect(after.activeSchemeId).toBe(before.activeSchemeId);
    expect(after.canUndo).toBe(true);
    expect(after.canRedo).toBe(false);
    expect(after.file.dirty).toBe(true);
    expect(after.notice).toBeNull();
    expect(after.doc.settings.language).toBe('ru');
    expect(after.doc.settings.notation).toBe('math');
    expect(after.doc.settings.loops).toBe('classic');
    expect(after.doc.settings.returnStyle).toBe('line');

    expect(screen.getByRole('combobox', { name: 'Interface language' })).toHaveProperty(
      'value',
      'en',
    );
    expect(screen.getByRole('combobox', { name: 'Keyword language' })).toHaveProperty(
      'value',
      'ru',
    );
  });

  it('при наличии сохранённого языка загружает английский при монтировании', () => {
    localStorage.setItem(`gost.${LANGUAGE_PREF_KEY}`, 'en');
    const { store, controller } = setup();
    render(<App store={store} controller={controller} />);
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('• файл.gost — GOST diagrams');
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
  });

  it('переключение языка не создаёт записей истории и не меняет исходник', () => {
    const { store, controller } = setup();
    render(<App store={store} controller={controller} />);
    const state = store.getState();
    act(() => setLanguage('en'));
    expect(store.getState()).toBe(state);
  });
});
