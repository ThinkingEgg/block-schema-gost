import type { EditorState, TransactionSpec } from '@codemirror/state';

/** Один уровень отступа DSL (раздел 3.3 спеки ядра): 2 пробела. */
export const INDENT_UNIT = '  ';

/**
 * Enter: новая строка получает отступ текущей; если текущая строка (без хвостовых пробелов) оканчивается на «:»,
 * отступ увеличивается на уровень (раздел 5).
 */
export function enterTransaction(state: EditorState): TransactionSpec {
  const line = state.doc.lineAt(state.selection.main.head);
  const indent = /^ */.exec(line.text)?.[0] ?? '';
  const deeper = line.text.trimEnd().endsWith(':') ? INDENT_UNIT : '';
  return state.replaceSelection(`\n${indent}${deeper}`);
}

/**
 * Backspace в отступе из одних пробелов: удаляется до предыдущего уровня (раздел 5). Возвращает null,
 * если правило не применяется и нужен обычный Backspace.
 */
export function backspaceTransaction(state: EditorState): TransactionSpec | null {
  const main = state.selection.main;
  if (!main.empty) return null;
  const line = state.doc.lineAt(main.head);
  const column = main.head - line.from;
  const before = line.text.slice(0, column);
  if (column === 0 || !/^ +$/.test(before)) return null;
  const target = Math.floor((column - 1) / INDENT_UNIT.length) * INDENT_UNIT.length;
  const remove = column - target;
  return {
    changes: { from: main.head - remove, to: main.head },
    selection: { anchor: main.head - remove },
  };
}
