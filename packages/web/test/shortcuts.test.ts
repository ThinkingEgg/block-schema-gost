// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installShortcuts,
  routeKey,
  type KeyContext,
  type KeyLike,
  type ShortcutHandlers,
} from '../src/keyboard/shortcuts';

function key(name: string, modifiers: Partial<KeyLike> = {}): KeyLike {
  return {
    key: name,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  };
}

const CANVAS: KeyContext = { inTextField: false, inEditor: false, inMenu: false, inControl: false };
const FIELD: KeyContext = { ...CANVAS, inTextField: true };
const EDITOR: KeyContext = { ...CANVAS, inEditor: true };
const MENU: KeyContext = { ...CANVAS, inMenu: true };
const BUTTON: KeyContext = { ...CANVAS, inControl: true };
const ctrl = { ctrlKey: true };

describe('routeKey: файловые и правочные сочетания', () => {
  it('Ctrl+N/O/S/Shift+S работают везде, включая поля и редактор', () => {
    for (const context of [CANVAS, FIELD, EDITOR]) {
      expect(routeKey(key('n', ctrl), context)).toEqual({ name: 'new' });
      expect(routeKey(key('o', ctrl), context)).toEqual({ name: 'open' });
      expect(routeKey(key('s', ctrl), context)).toEqual({ name: 'save' });
      expect(routeKey(key('S', { ...ctrl, shiftKey: true }), context)).toEqual({ name: 'saveAs' });
    }
  });

  it('Ctrl+Z/Ctrl+Shift+Z/Ctrl+Y в редакторе и на холсте — отмена и повтор', () => {
    for (const context of [CANVAS, EDITOR]) {
      expect(routeKey(key('z', ctrl), context)).toEqual({ name: 'undo' });
      expect(routeKey(key('z', { ...ctrl, shiftKey: true }), context)).toEqual({ name: 'redo' });
      expect(routeKey(key('y', ctrl), context)).toEqual({ name: 'redo' });
    }
  });

  it('в обычном поле Ctrl+Z и Ctrl+Y остаются за браузером', () => {
    expect(routeKey(key('z', ctrl), FIELD)).toBeNull();
    expect(routeKey(key('y', ctrl), FIELD)).toBeNull();
  });

  it('Cmd эквивалентен Ctrl; Alt и лишние модификаторы отменяют сочетание', () => {
    expect(routeKey(key('z', { metaKey: true }), CANVAS)).toEqual({ name: 'undo' });
    expect(routeKey(key('z', { ...ctrl, altKey: true }), CANVAS)).toBeNull();
    expect(routeKey(key('n', { ...ctrl, shiftKey: true }), CANVAS)).toBeNull();
  });
});

describe('routeKey: клавиши без модификаторов', () => {
  it('в поле ввода, в редакторе и в меню настроек — ничего', () => {
    for (const context of [FIELD, EDITOR]) {
      expect(routeKey(key('p'), context)).toBeNull();
      expect(routeKey(key('Delete'), context)).toBeNull();
      expect(routeKey(key('ArrowDown'), context)).toBeNull();
      expect(routeKey(key('Enter'), context)).toBeNull();
      expect(routeKey(key('Escape'), context)).toBeNull();
    }
    expect(routeKey(key('Escape'), MENU)).toBeNull();
  });

  it('на холсте: стрелки — переход, Enter — панель свойств, Esc — снять выделение, Delete — удалить', () => {
    expect(routeKey(key('ArrowUp'), CANVAS)).toEqual({ name: 'selectPrev' });
    expect(routeKey(key('ArrowDown'), CANVAS)).toEqual({ name: 'selectNext' });
    expect(routeKey(key('Enter'), CANVAS)).toEqual({ name: 'focusProperties' });
    expect(routeKey(key('Escape'), CANVAS)).toEqual({ name: 'escape' });
    expect(routeKey(key('Delete'), CANVAS)).toEqual({ name: 'delete' });
    expect(routeKey(key('Backspace'), CANVAS)).toEqual({ name: 'delete' });
  });

  it('Enter и пробел на кнопке остаются за браузером', () => {
    expect(routeKey(key('Enter'), BUTTON)).toBeNull();
    expect(routeKey(key('p'), BUTTON)).toBeNull();
  });

  it('Alt+↑/↓ переносит блок; в поле ввода — нет', () => {
    expect(routeKey(key('ArrowUp', { altKey: true }), CANVAS)).toEqual({ name: 'moveUp' });
    expect(routeKey(key('ArrowDown', { altKey: true }), CANVAS)).toEqual({ name: 'moveDown' });
    expect(routeKey(key('ArrowUp', { altKey: true }), FIELD)).toBeNull();
  });
});

describe('routeKey: палитра', () => {
  it('буквы палитры вставляют блок; Shift — внутрь', () => {
    expect(routeKey(key('p'), CANVAS)).toEqual({ name: 'palette', key: 'P', inside: false });
    expect(routeKey(key('P', { shiftKey: true }), CANVAS)).toEqual({
      name: 'palette',
      key: 'P',
      inside: true,
    });
    expect(routeKey(key('s'), CANVAS)).toEqual({ name: 'palette', key: 'S', inside: false });
  });

  it('буквы, не входящие в палитру, и тексты из нескольких символов — ничего', () => {
    expect(routeKey(key('q'), CANVAS)).toBeNull();
    expect(routeKey(key('Shift'), CANVAS)).toBeNull();
  });
});

describe('installShortcuts: обработчик в DOM', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function handlers(): ShortcutHandlers & Record<string, ReturnType<typeof vi.fn>> {
    const make = () => vi.fn();
    return {
      new: make(),
      open: make(),
      save: make(),
      saveAs: make(),
      undo: make(),
      redo: make(),
      selectPrev: make(),
      selectNext: make(),
      focusProperties: make(),
      escape: make(),
      delete: make(),
      moveUp: make(),
      moveDown: make(),
      palette: make(),
    } as unknown as ShortcutHandlers & Record<string, ReturnType<typeof vi.fn>>;
  }

  function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  }

  it('буква палитры на холсте вызывает palette; в текстовом поле — нет', () => {
    const h = handlers();
    const remove = installShortcuts(window, h);
    const canvas = document.createElement('div');
    const field = document.createElement('input');
    document.body.append(canvas, field);

    press(canvas, { key: 'p' });
    expect(h.palette).toHaveBeenCalledWith('P', false);

    press(field, { key: 'p' });
    expect(h.palette).toHaveBeenCalledTimes(1);
    remove();
  });

  it('Ctrl+Z в редакторе CodeMirror идёт в store и отменяет действие браузера', () => {
    const h = handlers();
    const remove = installShortcuts(window, h);
    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    const content = document.createElement('div');
    content.setAttribute('contenteditable', 'true');
    editor.append(content);
    document.body.append(editor);

    const event = press(content, { key: 'z', ctrlKey: true });
    expect(h.undo).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    remove();
  });

  it('Ctrl+Z в обычном поле не перехватывается', () => {
    const h = handlers();
    const remove = installShortcuts(window, h);
    const field = document.createElement('textarea');
    document.body.append(field);
    const event = press(field, { key: 'z', ctrlKey: true });
    expect(h.undo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    remove();
  });

  it('Esc внутри меню настроек не снимает выделение', () => {
    const h = handlers();
    const remove = installShortcuts(window, h);
    const menu = document.createElement('div');
    menu.className = 'settings-menu';
    const button = document.createElement('button');
    menu.append(button);
    document.body.append(menu);
    press(button, { key: 'Escape' });
    expect(h.escape).not.toHaveBeenCalled();
    remove();
  });

  it('после снятия обработчик не реагирует', () => {
    const h = handlers();
    const remove = installShortcuts(window, h);
    remove();
    press(document.body, { key: 'ArrowDown' });
    expect(h.selectNext).not.toHaveBeenCalled();
  });
});
