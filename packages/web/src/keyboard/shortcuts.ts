import { paletteEntryFor } from '../model/edit';

/** Команды приложения, которые запускают горячие клавиши. */
export type Command =
  | {
      name:
        | 'new'
        | 'open'
        | 'save'
        | 'saveAs'
        | 'undo'
        | 'redo'
        | 'selectPrev'
        | 'selectNext'
        | 'focusProperties'
        | 'escape'
        | 'delete'
        | 'moveUp'
        | 'moveDown';
    }
  | { name: 'palette'; key: string; inside: boolean };

export type CommandName = Command['name'];

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Где находится фокус: в поле ввода, в CodeMirror, в меню настроек, на элементе управления. */
export interface KeyContext {
  /** Обычное поле ввода (input, textarea, select, contenteditable вне CodeMirror). */
  inTextField: boolean;
  /** Внутри редактора CodeMirror. */
  inEditor: boolean;
  /** Внутри меню «Настройки». */
  inMenu: boolean;
  /** Кнопка или ссылка: Enter и пробел остаются за браузером. */
  inControl: boolean;
}

const NO_CONTEXT: KeyContext = {
  inTextField: false,
  inEditor: false,
  inMenu: false,
  inControl: false,
};

/**
 * Сопоставление клавиши с командой. Ctrl и Cmd равнозначны.
 * Ctrl+N/O/S/Shift+S работают везде; Ctrl+Z/Y — везде, кроме обычных полей ввода (там остаётся отмена браузера).
 * Клавиши без модификаторов (стрелки, Enter, Delete, буквы палитры) — только когда фокус не в поле, не в
 * CodeMirror и не на кнопке (для Enter и пробела).
 */
export function routeKey(event: KeyLike, context: KeyContext = NO_CONTEXT): Command | null {
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier) {
    if (event.altKey) return null;
    switch (event.key.toLowerCase()) {
      case 'n':
        return event.shiftKey ? null : { name: 'new' };
      case 'o':
        return event.shiftKey ? null : { name: 'open' };
      case 's':
        return { name: event.shiftKey ? 'saveAs' : 'save' };
      case 'z':
        if (context.inTextField) return null;
        return { name: event.shiftKey ? 'redo' : 'undo' };
      case 'y':
        if (event.shiftKey || context.inTextField) return null;
        return { name: 'redo' };
      default:
        return null;
    }
  }

  if (context.inEditor) return null;
  if (event.altKey) {
    if (context.inTextField || context.inMenu) return null;
    if (event.key === 'ArrowUp') return { name: 'moveUp' };
    if (event.key === 'ArrowDown') return { name: 'moveDown' };
    return null;
  }
  if (context.inTextField) return null;

  switch (event.key) {
    case 'ArrowUp':
      return { name: 'selectPrev' };
    case 'ArrowDown':
      return { name: 'selectNext' };
    case 'Enter':
      return context.inControl ? null : { name: 'focusProperties' };
    case 'Escape':
      return context.inMenu ? null : { name: 'escape' };
    case 'Delete':
    case 'Backspace':
      return { name: 'delete' };
    default:
      break;
  }
  if (event.key.length === 1 && !context.inControl && paletteEntryFor(event.key) !== undefined) {
    return { name: 'palette', key: event.key.toUpperCase(), inside: event.shiftKey };
  }
  return null;
}

export type ShortcutHandlers = {
  [K in Exclude<CommandName, 'palette'>]: () => void;
} & {
  palette: (key: string, inside: boolean) => void;
};

function contextOf(target: EventTarget | null): KeyContext {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return NO_CONTEXT;
  const inEditor = target.closest('.cm-editor') !== null;
  const inMenu = target.closest('.settings-menu') !== null;
  const inTextField =
    !inEditor &&
    (target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable));
  const inControl =
    target instanceof HTMLButtonElement ||
    target instanceof HTMLAnchorElement ||
    (target instanceof HTMLInputElement &&
      (target.type === 'checkbox' || target.type === 'button'));
  return { inTextField, inEditor, inMenu, inControl };
}

/** Глобальные горячие клавиши. Обработчик стоит в фазе захвата, поэтому срабатывает и при фокусе в CodeMirror. */
export function installShortcuts(target: Window, handlers: ShortcutHandlers): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    const command = routeKey(event, contextOf(event.target));
    if (command === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (command.name === 'palette') {
      handlers.palette(command.key, command.inside);
      return;
    }
    handlers[command.name]();
  };
  target.addEventListener('keydown', onKeyDown, true);
  return () => target.removeEventListener('keydown', onKeyDown, true);
}
