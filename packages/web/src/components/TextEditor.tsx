import { defaultKeymap, indentLess, indentMore } from '@codemirror/commands';
import {
  defaultHighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  forceLinting,
  lintGutter,
  linter,
  type Diagnostic as CodeMirrorDiagnostic,
} from '@codemirror/lint';
import { Annotation, EditorState, Text, type TransactionSpec } from '@codemirror/state';
import {
  drawSelection,
  highlightActiveLine,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  type EditorView as EditorViewType,
  type KeyBinding,
} from '@codemirror/view';
import { EditorView } from 'codemirror';
import { print, type Diagnostic, type GostDocument } from '@gost/core';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { dslLanguage } from '../editor/dslLanguage';
import { backspaceTransaction, enterTransaction, INDENT_UNIT } from '../editor/indent';
import { selectedLineExtension, setSelectedLine } from '../editor/lineHighlight';
import { lineMap, nodeAtLine } from '../model/lines';
import type { EditorStore } from '../store/EditorStore';

/** Пометка изменений, которые пришли из store, чтобы не отправлять их обратно в store. */
const External = Annotation.define<boolean>();

export interface TextEditorHandle {
  /** Ставит курсор на строку и колонку (с 1) и прокручивает к нему. */
  reveal(line: number, column: number): void;
}

interface TextEditorProps {
  store: EditorStore;
}

/** Tab вставляет два пробела у курсора или сдвигает выделенные строки; Shift+Tab убирает отступ. */
const tabBinding: KeyBinding = {
  key: 'Tab',
  run: (view) => {
    if (view.state.selection.main.empty) {
      view.dispatch(view.state.replaceSelection(INDENT_UNIT));
      return true;
    }
    return indentMore(view);
  },
  shift: indentLess,
};

const indentBindings: KeyBinding[] = [
  {
    key: 'Enter',
    run: (view) => {
      view.dispatch(enterTransaction(view.state));
      return true;
    },
  },
  {
    key: 'Backspace',
    run: (view) => {
      const spec = backspaceTransaction(view.state);
      if (spec === null) return false;
      view.dispatch(spec);
      return true;
    },
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Диагностики текста с позициями → маркеры CodeMirror. Без позиции маркер не ставится. */
function toMarkers(doc: Text, diagnostics: Diagnostic[]): CodeMirrorDiagnostic[] {
  const markers: CodeMirrorDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    if (diagnostic.line === undefined) continue;
    const line = doc.line(clamp(diagnostic.line, 1, doc.lines));
    const from = line.from + clamp((diagnostic.column ?? 1) - 1, 0, line.length);
    const to = Math.min(doc.length, Math.max(from + 1, line.to));
    markers.push({ from, to, severity: diagnostic.severity, message: diagnostic.message });
  }
  return markers;
}

/**
 * Позиция курсора после замены текста: начало строки `lineNo` (если задана), иначе прежняя строка и колонка.
 */
function anchorFor(view: EditorViewType, text: string, lineNo: number | null): number {
  const next = Text.of(text.split('\n'));
  if (lineNo !== null) return next.line(clamp(lineNo, 1, next.lines)).from;
  const { state } = view;
  const head = state.selection.main.head;
  const current = state.doc.lineAt(head);
  const column = head - current.from;
  const target = next.line(clamp(current.number, 1, next.lines));
  return target.from + clamp(column, 0, target.length);
}

/**
 * Редактор текста DSL (CodeMirror 6). Собственная история CodeMirror не подключена:
 * отмена идёт через store (раздел 4.2). Связь выделения и курсора — раздел 5.
 */
export const TextEditor = forwardRef<TextEditorHandle, TextEditorProps>(function TextEditor(
  { store },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorViewType | null>(null);
  const diagnosticsRef = useRef<Diagnostic[]>([]);
  const selectionRef = useRef<string | null>(null);
  const highlightRef = useRef<number | null>(null);
  /** true, пока изменение пришло из слушателя CodeMirror: внутри его обновления нельзя диспетчеризовать. */
  const busyRef = useRef(false);

  useImperativeHandle(
    ref,
    () => ({
      reveal(line: number, column: number) {
        const view = viewRef.current;
        if (view === null) return;
        const doc = view.state.doc;
        const target = doc.line(clamp(line, 1, doc.lines));
        const anchor = target.from + clamp(column - 1, 0, target.length);
        view.dispatch({ selection: { anchor }, scrollIntoView: true });
        view.focus();
      },
    }),
    [],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return undefined;

    /** Номер строки выделенного блока в тексте, если текст канонический (раздел 5.1). */
    const selectedLineOf = (state: {
      text: string;
      doc: GostDocument;
      selection: string | null;
    }): number | null => {
      if (state.selection === null || state.text !== print(state.doc)) return null;
      return lineMap(state.doc).get(state.selection) ?? null;
    };

    const sync = (): void => {
      const view = viewRef.current;
      if (view === null) return;
      const state = store.getState();
      const { text, textDiagnostics, doc, selection } = state;
      const diagnosticsChanged = diagnosticsRef.current !== textDiagnostics;
      diagnosticsRef.current = textDiagnostics;
      const selectionChanged = selectionRef.current !== selection;
      selectionRef.current = selection;
      if (busyRef.current) return;

      const line = selectedLineOf({ text, doc, selection });
      const moveCursor = selectionChanged && line !== null;
      const textChanged = view.state.doc.toString() !== text;
      const highlightChanged = line !== highlightRef.current;
      highlightRef.current = line;
      // При замене документа (например, правка из панели свойств или Undo) заново ставим
      // подсветку выделенной строки: старая позиция декорации не переносится на новый текст.
      const effects = highlightChanged || textChanged ? [setSelectedLine.of(line)] : [];
      if (textChanged) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: text },
          selection: { anchor: anchorFor(view, text, moveCursor ? line : null) },
          effects,
          annotations: External.of(true),
        });
      } else if (moveCursor || effects.length > 0) {
        const spec: TransactionSpec = { effects, annotations: External.of(true) };
        if (moveCursor)
          spec.selection = {
            anchor: view.state.doc.line(clamp(line, 1, view.state.doc.lines)).from,
          };
        if (moveCursor) spec.scrollIntoView = true;
        view.dispatch(spec);
      }
      if (diagnosticsChanged) forceLinting(view);
    };

    /** Курсор → выделение: блок, которому принадлежит строка курсора (раздел 5). Только в каноническом тексте. */
    const cursorSelects = (view: EditorViewType): void => {
      const state = store.getState();
      if (state.text !== print(state.doc)) return;
      const line = view.state.doc.lineAt(view.state.selection.main.head).number;
      const id = nodeAtLine(state.doc, line) ?? null;
      if (id === state.selection) return;
      selectionRef.current = id;
      store.select(id);
    };

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: store.getState().text,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          highlightSpecialChars(),
          drawSelection(),
          indentOnInput(),
          EditorState.tabSize.of(INDENT_UNIT.length),
          indentUnit.of(INDENT_UNIT),
          selectedLineExtension,
          keymap.of([...indentBindings, tabBinding, ...defaultKeymap]),
          dslLanguage,
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          linter((v: EditorViewType) => toMarkers(v.state.doc, diagnosticsRef.current), {
            delay: 0,
          }),
          lintGutter(),
          EditorView.updateListener.of((update) => {
            if (update.transactions.some((tr) => tr.annotation(External) === true)) return;
            if (!update.docChanged && !update.selectionSet) return;
            busyRef.current = true;
            try {
              if (update.docChanged) store.setText(update.state.doc.toString());
              cursorSelects(update.view);
            } finally {
              busyRef.current = false;
            }
            queueMicrotask(sync);
          }),
          EditorView.domEventHandlers({
            blur: () => {
              store.commitTyping();
              return false;
            },
          }),
        ],
      }),
    });
    viewRef.current = view;
    const unsubscribe = store.subscribe(sync);
    sync();

    return () => {
      unsubscribe();
      view.destroy();
      viewRef.current = null;
    };
  }, [store]);

  return <div className="text-editor" ref={hostRef} />;
});
