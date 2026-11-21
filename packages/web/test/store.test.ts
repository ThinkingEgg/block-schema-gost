import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodeAtPath, parse, pathOf, print, type EditOp, type GostDocument } from '@gost/core';
import { EditorStore, HISTORY_LIMIT, TYPING_PAUSE_MS } from '../src/store/EditorStore';
import { NEW_DOCUMENT_TEXT, NEW_FILE_NAME } from '../src/store/template';

const addProcess = (index: number, text = 'x'): EditOp => ({
  op: 'insert',
  at: { ownerId: 's1', field: 'body', index },
  block: { kind: 'process', text },
});

const outsideLoopBreak: EditOp = {
  op: 'insert',
  at: { ownerId: 's1', field: 'body', index: 0 },
  block: { kind: 'break' },
};

describe('шаблон нового документа', () => {
  it('разбирается без диагностик и печатается сам в себя', () => {
    const result = parse(NEW_DOCUMENT_TEXT);
    expect(result.diagnostics).toEqual([]);
    expect(print(result.document as GostDocument)).toBe(NEW_DOCUMENT_TEXT);
  });
});

describe('EditorStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('начальное состояние: шаблон, без изменений, без истории', () => {
    const store = new EditorStore();
    const state = store.getState();
    expect(state.text).toBe(NEW_DOCUMENT_TEXT);
    expect(state.file).toEqual({ name: NEW_FILE_NAME, dirty: false, source: 'new' });
    expect(state.textDiagnostics).toEqual([]);
    expect(state.selection).toBeNull();
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
  });

  it('setText с корректным текстом обновляет модель и помечает документ изменённым', () => {
    const store = new EditorStore();
    store.setText('алгоритм "Другой":\n  вывод "z"\n');
    const state = store.getState();
    expect(state.doc.schemes[0].name).toBe('Другой');
    expect(state.textDiagnostics).toEqual([]);
    expect(state.file.dirty).toBe(true);
    expect(state.canUndo).toBe(true);
  });

  it('ошибка разбора: модель сохраняется, диагностика ставится, баннер (есть ошибки текста)', () => {
    const store = new EditorStore();
    const before = store.getState().doc;
    store.setText('алгоритм "Сломан":\n  процесс\n');
    const state = store.getState();
    expect(state.doc).toBe(before);
    expect(state.text).toBe('алгоритм "Сломан":\n  процесс\n');
    const errors = state.textDiagnostics.filter((d) => d.severity === 'error');
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].line).toBeDefined();
  });

  it('возврат к корректному тексту снимает диагностику', () => {
    const store = new EditorStore();
    store.setText('алгоритм "x":\n  процесс\n');
    store.setText('алгоритм "x":\n  процесс "y"\n');
    expect(store.getState().textDiagnostics).toEqual([]);
    expect(store.getState().doc.schemes[0].body).toHaveLength(1);
  });

  describe('серии набора текста', () => {
    it('набор без пауз — одна запись; пауза 600 мс фиксирует серию', () => {
      const store = new EditorStore();
      const initial = store.getState().text;
      store.setText('алгоритм "a":\n  процесс "1"\n');
      vi.advanceTimersByTime(100);
      store.setText('алгоритм "a":\n  процесс "12"\n');
      vi.advanceTimersByTime(100);
      store.setText('алгоритм "a":\n  процесс "123"\n');
      vi.advanceTimersByTime(TYPING_PAUSE_MS);

      store.undo();
      expect(store.getState().text).toBe(initial);
      expect(store.getState().canUndo).toBe(false);
    });

    it('после паузы следующий набор — новая запись', () => {
      const store = new EditorStore();
      const initial = store.getState().text;
      store.setText('алгоритм "a":\n  процесс "1"\n');
      vi.advanceTimersByTime(TYPING_PAUSE_MS + 1);
      const first = store.getState().text;
      store.setText('алгоритм "a":\n  процесс "2"\n');
      vi.advanceTimersByTime(TYPING_PAUSE_MS + 1);

      store.undo();
      expect(store.getState().text).toBe(first);
      store.undo();
      expect(store.getState().text).toBe(initial);
    });

    it('commitTyping (потеря фокуса) закрывает серию без ожидания паузы', () => {
      const store = new EditorStore();
      store.setText('алгоритм "a":\n  процесс "1"\n');
      store.commitTyping();
      store.setText('алгоритм "a":\n  процесс "12"\n');
      store.undo();
      expect(store.getState().text).toBe('алгоритм "a":\n  процесс "1"\n');
    });

    it('структурная операция закрывает серию набора', () => {
      const store = new EditorStore();
      store.setText('алгоритм "a":\n  процесс "1"\n');
      const result = store.edit(addProcess(1));
      expect(result.ok).toBe(true);
      store.undo();
      expect(store.getState().text).toBe('алгоритм "a":\n  процесс "1"\n');
      store.undo();
      expect(store.getState().text).toBe(NEW_DOCUMENT_TEXT);
    });
  });

  describe('структурные операции', () => {
    it('успех: текст становится print(doc), doc — результат applyEdit, выделение — созданный узел', () => {
      const store = new EditorStore();
      const result = store.edit(addProcess(1, 'новое'));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const state = store.getState();
      expect(state.doc).toBe(result.doc);
      expect(state.text).toBe(print(result.doc));
      expect(state.selection).toBe(result.newIds[0]);
      expect(state.textDiagnostics).toEqual([]);
      expect(state.file.dirty).toBe(true);
    });

    it('отказ: документ не меняется, уведомление с первой диагностикой, истории нет', () => {
      const store = new EditorStore();
      const before = store.getState().doc;
      const result = store.edit(outsideLoopBreak);
      expect(result.ok).toBe(false);
      const state = store.getState();
      expect(state.doc).toBe(before);
      expect(state.text).toBe(NEW_DOCUMENT_TEXT);
      expect(state.canUndo).toBe(false);
      expect(state.notice?.kind).toBe('error');
      expect(state.notice?.text).toBe(
        (result as { diagnostics: { message: string }[] }).diagnostics[0].message,
      );
    });

    it('при ошибках текста операция отклоняется с уведомлением', () => {
      const store = new EditorStore();
      store.setText('алгоритм "x":\n  процесс\n');
      const before = store.getState().doc;
      const result = store.edit(addProcess(1));
      expect(result.ok).toBe(false);
      expect(store.getState().doc).toBe(before);
      expect(store.getState().notice).toEqual({
        kind: 'error',
        text: 'Сначала исправьте ошибки в тексте.',
      });
    });

    it('undo и redo восстанавливают текст и выделение по пути', () => {
      const store = new EditorStore();
      store.edit(addProcess(1, 'новое'));
      const added = store.getState().selection;
      expect(added).not.toBeNull();

      store.undo();
      expect(store.getState().text).toBe(NEW_DOCUMENT_TEXT);
      expect(store.getState().selection).toBeNull();
      expect(store.getState().canRedo).toBe(true);

      store.redo();
      const state = store.getState();
      expect(state.text).toBe(print(state.doc));
      expect(state.selection).toBe(added);
      expect(state.canRedo).toBe(false);
    });

    it('выделение следует за путём через повторный разбор текста', () => {
      const store = new EditorStore();
      store.edit(addProcess(0, 'первый'));
      const selected = store.getState().selection;
      expect(selected).not.toBeNull();

      // Правка текста меняет id при повторном разборе; выделение должно остаться на том же блоке.
      store.setText(store.getState().text.replace('действие', 'действие2'));
      const state = store.getState();
      expect(state.selection).toBe(state.doc.schemes[0].body[0].id);
      expect(state.doc.schemes[0].body[0]).toMatchObject({ kind: 'process', text: 'первый' });
    });

    it('undo после правки текста возвращает выделение по пути из записи истории', () => {
      const store = new EditorStore();
      store.edit(addProcess(1, 'второй'));
      const selectedPath = pathOf(store.getState().doc, store.getState().selection as string);
      store.setText(store.getState().text.replace('второй', 'второй!'));
      store.undo();
      const state = store.getState();
      expect(state.selection).not.toBeNull();
      expect(state.selection).toBe(nodeAtPath(state.doc, selectedPath as number[]));
    });

    it('глубина истории ограничена 200 записями', () => {
      const store = new EditorStore();
      const extra = HISTORY_LIMIT + 5;
      for (let i = 0; i < extra; i++) {
        store.edit(addProcess(store.getState().doc.schemes[0].body.length, `п${i}`));
      }
      expect(store.getState().doc.schemes[0].body).toHaveLength(extra + 1);
      for (let i = 0; i < HISTORY_LIMIT; i++) store.undo();
      expect(store.getState().canUndo).toBe(false);
      // Самые старые записи потеряны: после 200 отмен остались 5 добавленных блоков.
      expect(store.getState().doc.schemes[0].body).toHaveLength(6);
      store.undo();
      expect(store.getState().doc.schemes[0].body).toHaveLength(6);
    });
  });

  describe('загрузка, сохранение и файл', () => {
    it('loadText: одна запись истории, имя и источник, документ чистый', () => {
      const store = new EditorStore();
      store.loadText('лаб.gost', 'алгоритм "Файл":\n  вывод "y"\n', 'fs');
      const state = store.getState();
      expect(state.file).toEqual({ name: 'лаб.gost', dirty: false, source: 'fs' });
      expect(state.doc.schemes[0].name).toBe('Файл');
      expect(state.canUndo).toBe(true);
      store.undo();
      expect(store.getState().text).toBe(NEW_DOCUMENT_TEXT);
    });

    it('newDocument возвращает шаблон и имя «новый.gost»', () => {
      const store = new EditorStore();
      store.setText('алгоритм "a":\n  вывод "y"\n');
      store.newDocument();
      expect(store.getState().text).toBe(NEW_DOCUMENT_TEXT);
      expect(store.getState().file).toEqual({ name: NEW_FILE_NAME, dirty: false, source: 'new' });
    });

    it('автосохранение без базы сохранения всегда dirty', () => {
      const store = new EditorStore();
      store.loadText('лаб.gost', 'алгоритм "a":\n  вывод "y"\n', 'autosave');
      expect(store.getState().file.dirty).toBe(true);
      expect(store.getState().file.source).toBe('autosave');
    });

    it('markSaved сбрасывает dirty; правка после сохранения снова делает документ изменённым', () => {
      const store = new EditorStore();
      store.setText('алгоритм "a":\n  вывод "y"\n');
      const saved = store.getState().text;
      store.markSaved(saved, { name: 'a.gost', source: 'fs' });
      expect(store.getState().file).toEqual({ name: 'a.gost', dirty: false, source: 'fs' });
      store.setText('алгоритм "a":\n  вывод "yy"\n');
      expect(store.getState().file.dirty).toBe(true);
    });

    it('возврат к сохранённому тексту отменой снимает dirty', () => {
      const store = new EditorStore();
      store.loadText('a.gost', 'алгоритм "a":\n  вывод "y"\n', 'fs');
      store.setText('алгоритм "a":\n  вывод "yy"\n');
      vi.advanceTimersByTime(TYPING_PAUSE_MS + 1);
      expect(store.getState().file.dirty).toBe(true);
      store.undo();
      expect(store.getState().file.dirty).toBe(false);
    });
  });

  describe('схемы и уведомления', () => {
    const twoSchemes = 'алгоритм "A":\n  процесс "a"\n\nфункция "B(n)":\n  вернуть "n"\n';

    it('setActiveScheme переключает схему и снимает выделение', () => {
      const store = new EditorStore();
      store.loadText('d.gost', twoSchemes, 'fs');
      const second = store.getState().doc.schemes[1].id;
      store.setActiveScheme(second);
      expect(store.getState().activeSchemeId).toBe(second);
      expect(store.getState().selection).toBeNull();
      store.setActiveScheme('несуществующая');
      expect(store.getState().activeSchemeId).toBe(second);
    });

    it('активная схема переносится по индексу при повторном разборе', () => {
      const store = new EditorStore();
      store.loadText('d.gost', twoSchemes, 'fs');
      store.setActiveScheme(store.getState().doc.schemes[1].id);
      store.setText(twoSchemes.replace('"A"', '"A2"'));
      expect(store.getState().activeSchemeId).toBe(store.getState().doc.schemes[1].id);
    });

    it('notify и clearNotice', () => {
      const store = new EditorStore();
      store.notify('info', 'привет');
      expect(store.getState().notice).toEqual({ kind: 'info', text: 'привет' });
      store.clearNotice();
      expect(store.getState().notice).toBeNull();
    });

    it('подписчики получают уведомления об изменениях', () => {
      const store = new EditorStore();
      let calls = 0;
      const unsubscribe = store.subscribe(() => {
        calls += 1;
      });
      store.setText('алгоритм "q":\n  вывод "y"\n');
      unsubscribe();
      store.setText('алгоритм "q":\n  вывод "yy"\n');
      expect(calls).toBe(1);
    });
  });
});
