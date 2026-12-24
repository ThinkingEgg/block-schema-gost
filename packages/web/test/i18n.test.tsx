// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PdfDialog } from '../src/components/PdfDialog';
import { ImportButton } from '../src/components/ImportButton';
import { SettingsMenu } from '../src/components/SettingsMenu';
import { defaultPrintOptions } from '../src/export/printOptions';
import { FileController } from '../src/files/FileController';
import {
  en,
  getLanguage,
  initLanguage,
  LANGUAGE_PREF_KEY,
  ru,
  setLanguage,
  t,
  type MessageKey,
} from '../src/i18n';
import { enPlaceholdersMatch } from '../src/i18n/en';
import { EditorStore } from '../src/store/EditorStore';
import { useEditor } from '../src/store/useEditor';
import { FakeDisk, FakeFileService, MemoryAutosave } from './fakeFiles';

function placeholdersOf(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

beforeEach(() => {
  localStorage.clear();
  setLanguage('ru');
  localStorage.clear();
  document.documentElement.lang = 'ru';
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage('ru');
  localStorage.clear();
  document.documentElement.lang = 'ru';
});

describe('словари i18n', () => {
  it('английский словарь содержит все ключи русского и те же плейсхолдеры', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ru).sort());
    expect(enPlaceholdersMatch).toBe(true);
    for (const key of Object.keys(ru) as MessageKey[]) {
      expect(en[key].trim()).not.toBe('');
      expect(placeholdersOf(en[key])).toEqual(placeholdersOf(ru[key]));
    }
  });

  it('t() подставляет значения в обеих локалях, а неизвестный плейсхолдер оставляет как есть', () => {
    expect(t('notice.saved', { name: 'a.gost' })).toBe('Сохранено: a.gost.');
    setLanguage('en');
    expect(t('notice.saved', { name: 'a.gost' })).toBe('Saved: a.gost.');
    expect(t('app.title', { dirty: '• ', name: 'a.gost' })).toBe('• a.gost — GOST diagrams');
    expect(t('notice.saved', { other: 'x' })).toBe('Saved: {name}.');
  });
});

describe('язык интерфейса: состояние, DOM и localStorage', () => {
  it('по умолчанию русский, а выбранный язык сохраняется и читается при инициализации', () => {
    localStorage.removeItem(`gost.${LANGUAGE_PREF_KEY}`);
    expect(initLanguage()).toBe('ru');
    expect(getLanguage()).toBe('ru');
    expect(document.documentElement.lang).toBe('ru');

    setLanguage('en');
    expect(getLanguage()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem(`gost.${LANGUAGE_PREF_KEY}`)).toBe('en');

    setLanguage('ru');
    localStorage.setItem(`gost.${LANGUAGE_PREF_KEY}`, 'en');
    expect(initLanguage()).toBe('en');
    expect(getLanguage()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('неизвестное значение в хранилище даёт русский язык по умолчанию', () => {
    localStorage.setItem(`gost.${LANGUAGE_PREF_KEY}`, 'de');
    expect(initLanguage()).toBe('ru');
    expect(getLanguage()).toBe('ru');
    expect(document.documentElement.lang).toBe('ru');
  });

  it('недоступный localStorage не ломает переключение языка и инициализацию', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    expect(() => initLanguage()).not.toThrow();
    expect(getLanguage()).toBe('ru');
    expect(() => setLanguage('en')).not.toThrow();
    expect(getLanguage()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(t('file.new')).toBe('New');
  });

  it('исключение при самом обращении к window.localStorage тоже обрабатывается', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    try {
      expect(() => initLanguage()).not.toThrow();
      expect(getLanguage()).toBe('ru');
      expect(() => setLanguage('en')).not.toThrow();
      expect(getLanguage()).toBe('en');
    } finally {
      if (descriptor === undefined) Reflect.deleteProperty(window, 'localStorage');
      else Object.defineProperty(window, 'localStorage', descriptor);
    }
  });
});

describe('SettingsMenu: язык интерфейса', () => {
  function SettingsHarness({ store }: { store: EditorStore }) {
    const state = useEditor(store);
    return <SettingsMenu state={state} store={store} />;
  }

  it('переключатель доступен по метке и не сбрасывает документ, историю, выделение и неверный DSL', () => {
    const store = new EditorStore();
    expect(store.edit({ op: 'setTitle', title: 'Мой документ' }).ok).toBe(true);
    store.select('b1');
    const invalidText = 'алгоритм "Сломанная":\n  процесс\n';
    store.setText(invalidText);
    const before = store.getState();
    expect(before.textDiagnostics.some((diagnostic) => diagnostic.severity === 'error')).toBe(true);
    expect(before.selection).toBe('b1');
    expect(before.canUndo).toBe(true);

    render(<SettingsHarness store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));
    const select = screen.getByRole('combobox', {
      name: 'Язык интерфейса',
    }) as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    expect(select.value).toBe('ru');

    fireEvent.change(select, { target: { value: 'en' } });

    expect(getLanguage()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem(`gost.${LANGUAGE_PREF_KEY}`)).toBe('en');
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
    const englishSelect = screen.getByRole('combobox', {
      name: 'Interface language',
    }) as HTMLSelectElement;
    expect(englishSelect.disabled).toBe(false);
    expect(englishSelect.value).toBe('en');
    expect(screen.getByLabelText('Keyword language')).toBeTruthy();

    const after = store.getState();
    expect(after.text).toBe(before.text);
    expect(after.text).toBe(invalidText);
    expect(after.doc).toBe(before.doc);
    expect(after.textDiagnostics).toBe(before.textDiagnostics);
    expect(after.selection).toBe('b1');
    expect(after.canUndo).toBe(true);
    expect(after.notice).toBeNull();
    expect(after.doc.settings.language).toBe('ru');
    expect(after.doc.settings.notation).toBe('math');
  });

  it('язык интерфейса и язык ключевых слов DSL независимы', () => {
    const store = new EditorStore();
    render(<SettingsHarness store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));

    fireEvent.change(screen.getByLabelText('Язык ключевых слов'), {
      target: { value: 'en' },
    });
    expect(store.getState().doc.settings.language).toBe('en');
    expect(store.getState().text).toContain('algorithm');
    expect(getLanguage()).toBe('ru');
    expect(screen.getByRole('button', { name: 'Настройки' })).toBeTruthy();

    const beforeText = store.getState().text;
    fireEvent.change(screen.getByLabelText('Язык интерфейса'), {
      target: { value: 'en' },
    });
    expect(getLanguage()).toBe('en');
    expect(store.getState().doc.settings.language).toBe('en');
    expect(store.getState().text).toBe(beforeText);
    expect(store.getState().doc.settings.notation).toBe('math');
    expect(store.getState().doc.settings.loops).toBe('classic');
    expect(store.getState().doc.settings.returnStyle).toBe('line');
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByLabelText('Keyword language')).toHaveProperty('value', 'en');
  });
});

describe('перевод кнопок и диалогов', () => {
  it('диалог PDF переводится на лету и сохраняет введённые параметры', () => {
    setLanguage('en');
    render(
      <PdfDialog
        initialOptions={defaultPrintOptions('Document')}
        busy={false}
        error={null}
        invalid={false}
        onExport={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Export to PDF' })).toBeTruthy();
    expect(screen.getByLabelText('Paper size')).toBeTruthy();
    const frame = screen.getByLabelText('ESKD frame') as HTMLInputElement;
    fireEvent.click(frame);
    expect(frame.checked).toBe(true);
    expect(screen.getByText('Title block')).toBeTruthy();
    expect(screen.getByLabelText('Designation')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();

    act(() => setLanguage('ru'));
    expect(screen.getByRole('dialog', { name: 'Экспорт в PDF' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Скачать PDF' })).toBeTruthy();
    expect(screen.getByLabelText('Рамка ЕСКД')).toHaveProperty('checked', true);
    expect(screen.getByText('Основная надпись')).toBeTruthy();
  });

  it('кнопка импорта и открытый диалог переводятся без потери исходника', () => {
    setLanguage('en');
    const store = new EditorStore();
    const controller = new FileController({
      store,
      files: new FakeFileService(new FakeDisk()),
      autosave: new MemoryAutosave(),
    });
    render(<ImportButton controller={controller} />);
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(screen.getByRole('dialog', { name: 'Import scheme' })).toBeTruthy();
    expect(screen.getByLabelText('Language')).toBeTruthy();
    expect(screen.getByLabelText('Source code file')).toBeTruthy();
    const source = screen.getByLabelText('Source code') as HTMLTextAreaElement;
    expect(source.placeholder).toBe('Paste source code…');
    fireEvent.change(source, { target: { value: 'print("x")' } });
    expect(screen.getByRole('button', { name: 'Convert' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open scheme' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();

    act(() => setLanguage('ru'));
    expect(screen.getByRole('dialog', { name: 'Импорт схемы' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Преобразовать' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Открыть схему' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Отмена' })).toBeTruthy();
    expect((screen.getByLabelText('Исходный код') as HTMLTextAreaElement).value).toBe('print("x")');
  });
});
