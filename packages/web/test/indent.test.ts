import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { backspaceTransaction, enterTransaction } from '../src/editor/indent';

/** Состояние редактора с курсором в позиции `at` (по умолчанию — конец текста). */
function stateWith(doc: string, at = doc.length): EditorState {
  return EditorState.create({ doc, selection: EditorSelection.cursor(at) });
}

function afterEnter(doc: string, at?: number): { text: string; cursor: number } {
  const state = stateWith(doc, at);
  const next = state.update(enterTransaction(state)).state;
  return { text: next.doc.toString(), cursor: next.selection.main.head };
}

function afterBackspace(doc: string, at = doc.length): { text: string; cursor: number } | null {
  const state = stateWith(doc, at);
  const spec = backspaceTransaction(state);
  if (spec === null) return null;
  const next = state.update(spec).state;
  return { text: next.doc.toString(), cursor: next.selection.main.head };
}

describe('Enter: автоотступ', () => {
  it('после строки, оканчивающейся на «:», новая строка на уровень глубже', () => {
    const result = afterEnter('алгоритм "a":');
    expect(result.text).toBe('алгоритм "a":\n  ');
    expect(result.cursor).toBe(result.text.length);
  });

  it('после строки блока сохраняется её отступ', () => {
    expect(afterEnter('  процесс "x"').text).toBe('  процесс "x"\n  ');
    expect(afterEnter('    вывод "y"').text).toBe('    вывод "y"\n    ');
  });

  it('двоеточие в конце строки с учётом хвостовых пробелов', () => {
    expect(afterEnter('  если "x":   ').text).toBe('  если "x":   \n    ');
  });

  it('двоеточие внутри строки (в строке в кавычках) не добавляет отступ', () => {
    expect(afterEnter('  процесс "a:b"').text).toBe('  процесс "a:b"\n  ');
  });

  it('Enter посреди строки переносит хвост с отступом текущей строки', () => {
    // Курсор после «  проц»: хвост «есс "ab"» переходит на новую строку с отступом 2 пробела.
    const result = afterEnter('  процесс "ab"', 6);
    expect(result.text).toBe('  проц\n  есс "ab"');
    expect(result.cursor).toBe('  проц\n  '.length);
  });
});

describe('Backspace в отступе', () => {
  it('чётный отступ из пробелов: удаляются 2 пробела', () => {
    expect(afterBackspace('алгоритм\n    ')?.text).toBe('алгоритм\n  ');
    expect(afterBackspace('алгоритм\n  ')?.text).toBe('алгоритм\n');
  });

  it('нечётный отступ: удаляется до предыдущего уровня', () => {
    expect(afterBackspace('алгоритм\n   ')?.text).toBe('алгоритм\n  ');
    expect(afterBackspace('алгоритм\n ')?.text).toBe('алгоритм\n');
  });

  it('курсор после текста — обычный Backspace', () => {
    expect(afterBackspace('  процесс')).toBeNull();
  });

  it('в начале строки и при выделении — обычный Backspace', () => {
    expect(afterBackspace('алгоритм\n', 9)).toBeNull();
    const state = EditorState.create({ doc: '  ab', selection: EditorSelection.range(0, 2) });
    expect(backspaceTransaction(state)).toBeNull();
  });
});
