import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';

/** Подсветка строки выделенного блока: номер строки или null (раздел 5). */
export const setSelectedLine = StateEffect.define<number | null>();

const selectedLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = decorations.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setSelectedLine)) continue;
      if (effect.value === null) {
        next = Decoration.none;
      } else {
        const doc = transaction.state.doc;
        const line = doc.line(Math.min(Math.max(effect.value, 1), doc.lines));
        next = Decoration.set([Decoration.line({ class: 'cm-selected-line' }).range(line.from)]);
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const selectedLineExtension = selectedLine;
