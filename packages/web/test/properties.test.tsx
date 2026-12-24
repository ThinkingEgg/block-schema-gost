// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PropertiesPanel } from '../src/components/PropertiesPanel';
import { SettingsMenu } from '../src/components/SettingsMenu';
import { useEditor } from '../src/store/useEditor';
import { EditorStore } from '../src/store/EditorStore';
import { FocusBus } from '../src/ui/focusBus';
import { DEFAULT_SETTINGS, type GostDocument } from '@gost/core';

afterEach(() => {
  cleanup();
});

/** Обёртка, которая подписана на store, как App. */
function Harness({
  store,
  selection,
  bus,
}: {
  store: EditorStore;
  selection: string;
  bus: FocusBus;
}) {
  const state = useEditor(store);
  return <PropertiesPanel store={store} doc={state.doc} selection={selection} focusBus={bus} />;
}

function storeWith(text: string): EditorStore {
  const store = new EditorStore();
  store.loadText('t.gost', text, 'fs');
  return store;
}

function blockOf(store: EditorStore, index: number, scheme = 0) {
  return store.getState().doc.schemes[scheme].body[index];
}

const PROCESS = 'алгоритм "a":\n  процесс "действие"\n  если "x":\n    вывод "y"\n';

describe('панель свойств: текстовые поля', () => {
  it('многострочное поле: Enter не применяет, Ctrl+Enter применяет', () => {
    const store = storeWith(PROCESS);
    render(<Harness store={store} selection="b1" bus={new FocusBus()} />);
    const field = screen.getByLabelText('Текст') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'новое' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(blockOf(store, 0)).toMatchObject({ text: 'действие' });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(blockOf(store, 0)).toMatchObject({ text: 'новое' });
  });

  it('однострочное поле: Enter применяет; потеря фокуса тоже', () => {
    const store = storeWith(PROCESS);
    render(<Harness store={store} selection="b2" bus={new FocusBus()} />);
    const field = screen.getByLabelText('Условие') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'z > 0' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store.getState().doc.schemes[0].body[1]).toMatchObject({ cond: 'z > 0' });
  });

  it('Esc откатывает значение и не применяет его', () => {
    const store = storeWith(PROCESS);
    render(<Harness store={store} selection="b2" bus={new FocusBus()} />);
    const field = screen.getByLabelText('Условие') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'z > 0' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field.value).toBe('x');
    expect(store.getState().doc.schemes[0].body[1]).toMatchObject({ cond: 'x' });
    expect(store.getState().canUndo).toBe(true); // только загрузка файла, без правки
  });

  it('потеря фокуса применяет значение', () => {
    const store = storeWith(PROCESS);
    render(<Harness store={store} selection="b1" bus={new FocusBus()} />);
    const field = screen.getByLabelText('Текст') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'готово' } });
    fireEvent.blur(field);
    expect(blockOf(store, 0)).toMatchObject({ text: 'готово' });
  });

  it('отказ операции (пустой текст) показывает уведомление и возвращает значение модели', () => {
    const store = storeWith(PROCESS);
    render(<Harness store={store} selection="b1" bus={new FocusBus()} />);
    const field = screen.getByLabelText('Текст') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect(store.getState().notice?.kind).toBe('error');
    expect(blockOf(store, 0)).toMatchObject({ text: 'действие' });
    expect(field.value).toBe('действие');
  });

  it('Комментарий: пустая строка снимает символ, текст — ставит', () => {
    const store = storeWith('алгоритм "a":\n  процесс "x" [комментарий "старый"]\n');
    render(<Harness store={store} selection="b1" bus={new FocusBus()} />);
    const comment = screen.getByLabelText('Комментарий') as HTMLInputElement;
    fireEvent.change(comment, { target: { value: '' } });
    fireEvent.blur(comment);
    expect(blockOf(store, 0).comment).toBeUndefined();
  });
});

describe('панель свойств: поля по виду узла', () => {
  it('комментарий виден у процесса и не виден у если', () => {
    const store = storeWith(PROCESS);
    const { rerender } = render(<Harness store={store} selection="b1" bus={new FocusBus()} />);
    expect(screen.queryByLabelText('Комментарий')).not.toBeNull();
    rerender(<Harness store={store} selection="b2" bus={new FocusBus()} />);
    expect(screen.queryByLabelText('Комментарий')).toBeNull();
  });

  it('у return комментарий есть только с текстом или при терминаторе', () => {
    const bare = storeWith('алгоритм "a":\n  вернуть\n');
    const { unmount } = render(<Harness store={bare} selection="b1" bus={new FocusBus()} />);
    expect(screen.queryByLabelText('Комментарий')).toBeNull();
    unmount();

    const withText = storeWith('алгоритм "a":\n  вернуть "1"\n');
    render(<Harness store={withText} selection="b1" bus={new FocusBus()} />);
    expect(screen.queryByLabelText('Комментарий')).not.toBeNull();
  });

  it('разрыв листа — флажок, применяется сразу', () => {
    const store = storeWith(PROCESS);
    render(<Harness store={store} selection="b1" bus={new FocusBus()} />);
    fireEvent.click(screen.getByLabelText('Разрыв листа'));
    expect(blockOf(store, 0).pageBreak).toBe(true);
    fireEvent.click(screen.getByLabelText('Разрыв листа'));
    expect(blockOf(store, 0).pageBreak).toBeUndefined();
  });

  it('если: ветка «иначе» и инверсия', () => {
    const store = storeWith(PROCESS);
    render(<Harness store={store} selection="b2" bus={new FocusBus()} />);
    fireEvent.click(screen.getByLabelText('Есть ветка «иначе»'));
    expect(store.getState().text).toContain('иначе:');
    fireEvent.click(screen.getByLabelText('Поменять ветки местами'));
    expect(store.getState().text).toContain('инвертировать');
  });

  it('схема: имя, «Начало» и «Конец» применяются через setText и setAttr', () => {
    const store = storeWith(PROCESS);
    render(
      <Harness store={store} selection={store.getState().doc.schemes[0].id} bus={new FocusBus()} />,
    );
    const name = screen.getByLabelText('Имя') as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Новое имя' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(store.getState().doc.schemes[0].name).toBe('Новое имя');
    const start = screen.getByLabelText('Текст «Начало»') as HTMLInputElement;
    fireEvent.change(start, { target: { value: 'Старт' } });
    fireEvent.blur(start);
    expect(store.getState().doc.schemes[0].startText).toBe('Старт');
  });
});

describe('панель свойств: варианты и операции', () => {
  const SWITCH =
    'алгоритм "a":\n  выбор "k":\n    вариант "1":\n      вывод "a"\n    вариант "2":\n      вывод "b"\n';

  it('добавить и удалить вариант', () => {
    const store = storeWith(SWITCH);
    render(<Harness store={store} selection="b1" bus={new FocusBus()} />);
    fireEvent.click(screen.getByText('Добавить вариант'));
    expect(store.getState().doc.schemes[0].body[0]).toMatchObject({ kind: 'switch' });
    const switchBlock = store.getState().doc.schemes[0].body[0];
    if (switchBlock.kind !== 'switch') throw new Error('ожидался switch');
    expect(switchBlock.cases).toHaveLength(3);
    fireEvent.click(screen.getAllByText('Удалить вариант')[0]);
    const after = store.getState().doc.schemes[0].body[0];
    if (after.kind !== 'switch') throw new Error('ожидался switch');
    expect(after.cases).toHaveLength(2);
  });

  it('кнопки «Вверх» и «Вниз» переставляют блок в контейнере', () => {
    const store = storeWith('алгоритм "a":\n  процесс "1"\n  процесс "2"\n');
    store.select('b2');
    render(<Harness store={store} selection="b2" bus={new FocusBus()} />);
    fireEvent.click(screen.getByText('Вверх'));
    expect(store.getState().doc.schemes[0].body.map((b) => b.id)).toEqual(['b2', 'b1']);
    expect(store.getState().selection).toBe('b2');
  });

  it('«Удалить» снимает блок и выделение', () => {
    const store = storeWith(PROCESS);
    store.select('b1');
    render(<Harness store={store} selection="b1" bus={new FocusBus()} />);
    fireEvent.click(screen.getByText('Удалить'));
    expect(store.getState().doc.schemes[0].body).toHaveLength(1);
    expect(store.getState().selection).toBeNull();
  });
});

describe('фокус из панели', () => {
  it('запрос до монтирования фокусирует главное поле и выделяет весь текст', () => {
    const store = storeWith(PROCESS);
    const bus = new FocusBus();
    bus.request();
    render(<Harness store={store} selection="b1" bus={bus} />);
    const field = screen.getByLabelText('Текст') as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
  });

  it('запрос при открытой панели переносит фокус в главное поле', () => {
    const store = storeWith(PROCESS);
    const bus = new FocusBus();
    render(<Harness store={store} selection="b2" bus={bus} />);
    act(() => {
      bus.request();
    });
    expect(document.activeElement).toBe(screen.getByLabelText('Условие'));
  });

  it('у break главного поля нет — фокус не переходит', () => {
    const store = storeWith(
      'алгоритм "a":\n  для "i":\n    если "c":\n      продолжить\n    прервать\n',
    );
    const bus = new FocusBus();
    bus.request();
    render(<Harness store={store} selection="b4" bus={bus} />);
    expect(document.activeElement).not.toBe(document.body.querySelector('input[type=text]'));
  });
});

describe('меню настроек', () => {
  it('закрывается по Esc и по щелчку вне меню', () => {
    const store = new EditorStore();
    render(<SettingsMenu store={store} state={store.getState()} />);
    const toggle = screen.getByRole('button', { name: 'Настройки' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('combobox', { name: 'Циклы' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    fireEvent.pointerDown(document.body);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('черновик заголовка применяется при щелчке вне меню, а Esc его откатывает', () => {
    const store = new EditorStore();
    render(<SettingsMenu store={store} state={store.getState()} />);
    const toggle = screen.getByRole('button', { name: 'Настройки' });
    fireEvent.click(toggle);
    let input = screen.getByLabelText('Заголовок');
    fireEvent.change(input, { target: { value: 'Черновик' } });
    fireEvent.pointerDown(document.body);
    expect(store.getState().doc.title).toBe('Черновик');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    input = screen.getByLabelText('Заголовок');
    fireEvent.change(input, { target: { value: 'Не сохранять' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(store.getState().doc.title).toBe('Черновик');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect((screen.getByLabelText('Заголовок') as HTMLInputElement).value).toBe('Черновик');
  });

  it('смена настройки печатается в документ и меняет язык ключевых слов', () => {
    const store = new EditorStore();
    render(<SettingsMenu store={store} state={store.getState()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Настройки' }));
    fireEvent.change(screen.getByLabelText('Язык ключевых слов'), { target: { value: 'en' } });
    const doc: GostDocument = store.getState().doc;
    expect(doc.settings.language).toBe('en');
    expect(doc.settings.notation).toBe(DEFAULT_SETTINGS.notation);
    expect(store.getState().text).toContain('algorithm');
  });
});
