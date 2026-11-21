import { describe, expect, it } from 'vitest';
import { layoutScheme, parse, validMoveTargets, type GostDocument } from '@gost/core';
import { PALETTE, focusesAfterInsert, paletteEntryFor } from '../src/model/edit';
import { deleteSelected, insertBlock, moveSelected, selectStep } from '../src/model/actions';
import { dropTarget } from '../src/interaction/geometry';
import { EditorStore } from '../src/store/EditorStore';
import { NEW_DOCUMENT_TEXT } from '../src/store/template';

const TWO_PROCESSES = 'алгоритм "a":\n  процесс "1"\n  процесс "2"\n  процесс "3"\n';
const LOOP = 'алгоритм "a":\n  для "i = 1, n":\n    процесс "x"\n  вывод "y"\n';
const IF_BLOCK = 'алгоритм "a":\n  если "x":\n    процесс "1"\n  иначе:\n    процесс "2"\n';

function storeWith(text: string): EditorStore {
  const store = new EditorStore();
  store.loadText('t.gost', text, 'fs');
  return store;
}

function bodyIds(store: EditorStore): string[] {
  return store.getState().doc.schemes[0].body.map((block) => block.id);
}

function docOf(text: string): GostDocument {
  const result = parse(text);
  if (result.document === undefined) throw new Error('текст не разбирается');
  return result.document;
}

describe('выделение', () => {
  it('select меняет выделение и не создаёт записи истории', () => {
    const store = storeWith(TWO_PROCESSES);
    const before = store.getState().canUndo;
    store.select('b2');
    expect(store.getState().selection).toBe('b2');
    expect(store.getState().canUndo).toBe(before);
    store.select('нет-такого');
    expect(store.getState().selection).toBe('b2');
    store.select(null);
    expect(store.getState().selection).toBeNull();
  });

  it('шаги ↑/↓ идут по блокам схемы в порядке текста и не выходят за края', () => {
    const store = storeWith(LOOP);
    selectStep(store, 1);
    expect(store.getState().selection).toBe('b1'); // цикл
    selectStep(store, 1);
    expect(store.getState().selection).toBe('b2'); // процесс внутри цикла
    selectStep(store, 1);
    expect(store.getState().selection).toBe('b3'); // вывод
    selectStep(store, 1);
    expect(store.getState().selection).toBe('b3');
    selectStep(store, -1);
    expect(store.getState().selection).toBe('b2');
  });

  it('без выделения ↓ берёт первый блок, ↑ — последний', () => {
    const store = storeWith(LOOP);
    selectStep(store, -1);
    expect(store.getState().selection).toBe('b3');
  });
});

describe('вставка', () => {
  it('без выделения — в конец тела активной схемы, новый блок выделяется', () => {
    const store = new EditorStore();
    const result = insertBlock(store, paletteEntryFor('P')!, false);
    expect(result.ok).toBe(true);
    expect(bodyIds(store)).toEqual(['b1', 'b2']);
    expect(store.getState().selection).toBe('b2');
  });

  it('после выделенного блока — сразу за ним в его контейнере', () => {
    const store = storeWith(TWO_PROCESSES);
    store.select('b1');
    insertBlock(store, paletteEntryFor('I')!, false);
    expect(bodyIds(store)).toEqual(['b1', 'b4', 'b2', 'b3']);
    expect(store.getState().selection).toBe('b4');
  });

  it('Shift у составного блока — в начало его первого контейнера', () => {
    const store = storeWith(IF_BLOCK);
    store.select('b1');
    insertBlock(store, paletteEntryFor('P')!, true);
    const ifBlock = store.getState().doc.schemes[0].body[0];
    expect(ifBlock.kind).toBe('if');
    if (ifBlock.kind !== 'if') return;
    expect(ifBlock.then.map((b) => b.id)).toEqual(['b4', 'b2']);
    expect(store.getState().selection).toBe('b4');
  });

  it('Shift у простого блока работает как обычная вставка после него', () => {
    const store = storeWith(TWO_PROCESSES);
    store.select('b1');
    insertBlock(store, paletteEntryFor('P')!, true);
    expect(bodyIds(store)).toEqual(['b1', 'b4', 'b2', 'b3']);
  });

  it('недопустимая вставка отклоняется; причина — в notice', () => {
    const store = new EditorStore();
    const result = insertBlock(store, paletteEntryFor('B')!, false);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(store.getState().notice).toEqual({ kind: 'error', text: result.diagnostics[0].message });
    expect(bodyIds(store)).toEqual(['b1']);
  });

  it('каждый вид блока из палитры вставляется в тело цикла', () => {
    // Тело цикла содержит continue (иначе break сделает цикл незаканчиваемым); вставка идёт после if.
    for (const entry of PALETTE) {
      const store = storeWith(
        'алгоритм "a":\n  для "i = 1, n":\n    если "c":\n      продолжить\n',
      );
      store.select('b2');
      const result = insertBlock(store, entry, false);
      expect(result.ok, entry.kind).toBe(true);
      expect(store.getState().selection).not.toBeNull();
    }
  });

  it('фокус после вставки не переходит в поле для break, continue и return', () => {
    expect(focusesAfterInsert('break')).toBe(false);
    expect(focusesAfterInsert('continue')).toBe(false);
    expect(focusesAfterInsert('return')).toBe(false);
    expect(focusesAfterInsert('process')).toBe(true);
  });

  it('палитра покрывает все 12 видов блоков', () => {
    expect(new Set(PALETTE.map((entry) => entry.kind)).size).toBe(12);
  });
});

describe('перенос на соседнее место и удаление', () => {
  it('Alt+↓ сдвигает блок на одну позицию вниз; выделение остаётся на нём', () => {
    const store = storeWith(TWO_PROCESSES);
    store.select('b1');
    moveSelected(store, 1);
    expect(bodyIds(store)).toEqual(['b2', 'b1', 'b3']);
    expect(store.getState().selection).toBe('b1');
  });

  it('Alt+↑ сдвигает блок вверх', () => {
    const store = storeWith(TWO_PROCESSES);
    store.select('b3');
    moveSelected(store, -1);
    expect(bodyIds(store)).toEqual(['b1', 'b3', 'b2']);
  });

  it('у границы контейнера перенос не выполняется', () => {
    const store = storeWith(TWO_PROCESSES);
    store.select('b1');
    expect(moveSelected(store, -1)).toBeUndefined();
    store.select('b3');
    expect(moveSelected(store, 1)).toBeUndefined();
    expect(bodyIds(store)).toEqual(['b1', 'b2', 'b3']);
  });

  it('Delete удаляет выделенный блок и снимает выделение', () => {
    const store = storeWith(TWO_PROCESSES);
    store.select('b2');
    deleteSelected(store);
    expect(bodyIds(store)).toEqual(['b1', 'b3']);
    expect(store.getState().selection).toBeNull();
  });

  it('Delete у схемы ничего не делает', () => {
    const store = storeWith(TWO_PROCESSES);
    store.select(store.getState().doc.schemes[0].id);
    expect(deleteSelected(store)).toBeUndefined();
    expect(bodyIds(store)).toEqual(['b1', 'b2', 'b3']);
  });

  it('отмена структурной операции восстанавливает выделение, которое было до неё', () => {
    const store = storeWith(TWO_PROCESSES);
    store.select('b2');
    insertBlock(store, paletteEntryFor('P')!, false);
    expect(store.getState().selection).not.toBe('b2');
    store.undo();
    expect(store.getState().selection).toBe('b2');
    expect(bodyIds(store)).toEqual(['b1', 'b2', 'b3']);
    store.redo();
    expect(store.getState().text).toContain('действие');
  });
});

describe('перетаскивание: выбор ближайшего допустимого места', () => {
  it('dropTarget возвращает допустимое место, ближайшее к точке, и move ставит блок туда', () => {
    const store = storeWith(TWO_PROCESSES);
    const doc = store.getState().doc;
    const schemeId = doc.schemes[0].id;
    const layout = layoutScheme(doc, schemeId);
    const valid = validMoveTargets(doc, 'b1');
    const target = layout.slots.find((slot) =>
      valid.some(
        (v) => v.ownerId === slot.ownerId && v.field === slot.field && v.index === slot.index,
      ),
    );
    expect(target).toBeDefined();
    if (target === undefined) return;
    const picked = dropTarget(layout, valid, { x: target.x + 0.5, y: target.y });
    expect(picked).toEqual({ ownerId: target.ownerId, field: target.field, index: target.index });

    store.select('b1');
    const result = store.edit({ op: 'move', id: 'b1', to: picked ?? target });
    expect(result.ok).toBe(true);
    expect(store.getState().selection).toBe('b1');
  });

  it('точка далеко от всех мест — цели нет', () => {
    const doc = docOf(TWO_PROCESSES);
    const layout = layoutScheme(doc, doc.schemes[0].id);
    expect(dropTarget(layout, validMoveTargets(doc, 'b1'), { x: 10_000, y: 10_000 })).toBeNull();
  });

  it('место внутри самого переносимого блока и недопустимые места не выбираются', () => {
    const doc = docOf(IF_BLOCK);
    const schemeId = doc.schemes[0].id;
    const layout = layoutScheme(doc, schemeId);
    const valid = validMoveTargets(doc, 'b1');
    // Слоты внутри самого if (b1) не допускаются ядром.
    const inside = layout.slots.filter((slot) => slot.ownerId === 'b1');
    expect(inside.length).toBeGreaterThan(0);
    for (const slot of inside) {
      expect(valid.some((v) => v.ownerId === 'b1')).toBe(false);
      expect(dropTarget(layout, valid, { x: slot.x, y: slot.y })).not.toEqual(
        expect.objectContaining({ ownerId: 'b1' }),
      );
    }
  });

  it('перенос break за пределы цикла запрещён: такого места нет среди допустимых', () => {
    const doc = docOf(
      'алгоритм "a":\n  для "i = 1, n":\n    если "c":\n      прервать\n    процесс "x"\n',
    );
    const innerBreak = validMoveTargets(doc, 'b3');
    expect(innerBreak.length).toBeGreaterThan(0);
    const outside = innerBreak.find((slot) => slot.ownerId === doc.schemes[0].id);
    expect(outside).toBeUndefined();
  });

  it('перенос в ветку «иначе» работает и отменяется одним undo', () => {
    const store = storeWith(IF_BLOCK);
    const doc = store.getState().doc;
    const valid = validMoveTargets(doc, 'b2');
    const elseSlot = valid.find((slot) => slot.field === 'else');
    expect(elseSlot).toBeDefined();
    if (elseSlot === undefined) return;
    expect(store.edit({ op: 'move', id: 'b2', to: elseSlot }).ok).toBe(true);
    store.undo();
    expect(store.getState().text).toBe(IF_BLOCK);
  });
});

describe('новый документ', () => {
  it('шаблон разбирается, выделения нет', () => {
    const store = new EditorStore(NEW_DOCUMENT_TEXT);
    expect(store.getState().selection).toBeNull();
    expect(store.getState().doc.schemes[0].body).toHaveLength(1);
  });
});
