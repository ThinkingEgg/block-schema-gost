import { describe, expect, it } from 'vitest';
import {
  allSlots,
  applyEdit,
  findNode,
  nodeAtPath,
  parse,
  pathOf,
  print,
  validMoveTargets,
  type EditResult,
  type GostDocument,
  type SlotRef,
} from '../src/index';
import { fixtureSource, parseOk } from './helpers';

/** Замораживает документ рекурсивно: любая мутация входа бросит исключение. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as object)) deepFreeze(child);
  }
  return value;
}

function load(text: string): GostDocument {
  return deepFreeze(parseOk(text));
}

function fixture(name: string): GostDocument {
  return load(fixtureSource(name));
}

function okDoc(result: EditResult): GostDocument {
  if (!result.ok) {
    throw new Error(`операция отклонена: ${result.diagnostics.map((d) => d.code).join(', ')}`);
  }
  return result.doc;
}

function newIdsOf(result: EditResult): string[] {
  if (!result.ok) throw new Error('операция отклонена');
  return result.newIds;
}

function errorCodes(result: EditResult): string[] {
  if (result.ok) throw new Error('ожидалась ошибка операции');
  return result.diagnostics.map((d) => d.code);
}

function expectRoundTrip(doc: GostDocument): void {
  expect(parse(print(doc)).diagnostics).toEqual([]);
}

// Документ basic.gost (канонический пример раздела 3.3): s1 — b1 ввод, b2 процесс,
// b3 для [b4 если [b5 процесс]], b6 вывод; s2 — b7 если [b8 вернуть], b9 вернуть.
const VARIANT =
  'алгоритм "A":\n  выбор "k":\n    вариант "1":\n      процесс "a"\n    иначе:\n      процесс "b"\n';
const WHILE_TWO = 'алгоритм "A":\n  пока "x":\n    процесс "a"\n    пока "y":\n      процесс "b"\n';

describe('insert', () => {
  it('вставка в тело схемы: новый id b10, неизменённые схемы — те же объекты', () => {
    const doc = fixture('basic.gost');
    const result = applyEdit(doc, {
      op: 'insert',
      at: { ownerId: 's1', field: 'body', index: 1 },
      block: { kind: 'process', text: 'z = 0' },
    });
    expect(newIdsOf(result)).toEqual(['b10']);
    const next = okDoc(result);
    expect(next.schemes[0].body.map((b) => b.id)).toEqual(['b1', 'b10', 'b2', 'b3', 'b6']);
    expect(next.schemes[1]).toBe(doc.schemes[1]);
    expect(next.schemes[0].body[0]).toBe(doc.schemes[0].body[0]);
    expectRoundTrip(next);
  });

  it('прервать в теле схемы вне цикла — MODEL-JUMP-OUTSIDE', () => {
    const doc = fixture('basic.gost');
    const result = applyEdit(doc, {
      op: 'insert',
      at: { ownerId: 's1', field: 'body', index: 4 },
      block: { kind: 'break' },
    });
    expect(errorCodes(result)).toEqual(['MODEL-JUMP-OUTSIDE']);
  });

  it('прервать внутри цикла допустима (тело if внутри for, после процесса)', () => {
    const doc = fixture('basic.gost');
    const result = applyEdit(doc, {
      op: 'insert',
      at: { ownerId: 'b4', field: 'then', index: 1 },
      block: { kind: 'break' },
    });
    expect(newIdsOf(result)).toEqual(['b10']);
    const next = okDoc(result);
    expect(findNode(next, 'b4')?.node).toMatchObject({ kind: 'if', then: expect.any(Array) });
    expectRoundTrip(next);
  });

  it('прервать в конце тела цикла без continue — MODEL-LOOP-NO-REPEAT', () => {
    const doc = fixture('basic.gost');
    const result = applyEdit(doc, {
      op: 'insert',
      at: { ownerId: 'b3', field: 'body', index: 1 },
      block: { kind: 'break' },
    });
    expect(errorCodes(result)).toEqual(['MODEL-LOOP-NO-REPEAT']);
  });

  it('вставка switch: newIds — сначала switch, затем варианты по порядку', () => {
    const doc = fixture('basic.gost');
    const result = applyEdit(doc, {
      op: 'insert',
      at: { ownerId: 's1', field: 'body', index: 0 },
      block: { kind: 'switch', expr: 'k', cases: ['1', '2'], withDefault: true },
    });
    expect(newIdsOf(result)).toEqual(['b10', 'b11', 'b12']);
    const sw = okDoc(result).schemes[0].body[0];
    expect(sw).toMatchObject({ id: 'b10', kind: 'switch', default: [] });
    expect(sw.kind === 'switch' ? sw.cases.map((c) => [c.id, c.value]) : []).toEqual([
      ['b11', '1'],
      ['b12', '2'],
    ]);
    expectRoundTrip(okDoc(result));
  });

  it('вставка в вариант: owner — id варианта, новый id после максимального', () => {
    const doc = load(VARIANT);
    const result = applyEdit(doc, {
      op: 'insert',
      at: { ownerId: 'b2', field: 'body', index: 1 },
      block: { kind: 'process', text: 'c' },
    });
    expect(newIdsOf(result)).toEqual(['b5']);
    const sw = okDoc(result).schemes[0].body[0];
    expect(sw.kind === 'switch' ? sw.cases[0].body.map((b) => b.id) : []).toEqual(['b3', 'b5']);
    expectRoundTrip(okDoc(result));
  });

  it('if с withElse получает пустую ветку else; без withElse ключа else нет', () => {
    const doc = fixture('basic.gost');
    const withElse = okDoc(
      applyEdit(doc, {
        op: 'insert',
        at: { ownerId: 's1', field: 'body', index: 0 },
        block: { kind: 'if', cond: 'c', withElse: true },
      }),
    );
    expect(withElse.schemes[0].body[0]).toMatchObject({ kind: 'if', then: [], else: [] });
    const plain = okDoc(
      applyEdit(doc, {
        op: 'insert',
        at: { ownerId: 's1', field: 'body', index: 0 },
        block: { kind: 'if', cond: 'c' },
      }),
    );
    expect(plain.schemes[0].body[0]).not.toHaveProperty('else');
    expectRoundTrip(withElse);
  });

  it('return с пустым текстом создаётся без поля text', () => {
    const doc = fixture('basic.gost');
    const next = okDoc(
      applyEdit(doc, {
        op: 'insert',
        at: { ownerId: 's1', field: 'body', index: 4 },
        block: { kind: 'return', text: '' },
      }),
    );
    expect(next.schemes[0].body[4]).toMatchObject({ kind: 'return' });
    expect(next.schemes[0].body[4]).not.toHaveProperty('text');
  });

  it('контейнер не найден, индекс вне диапазона, нет такого контейнера — EDIT-BAD-SLOT', () => {
    const doc = fixture('basic.gost');
    const block = { kind: 'process' as const, text: 'x' };
    expect(
      errorCodes(
        applyEdit(doc, { op: 'insert', at: { ownerId: 'zz', field: 'body', index: 0 }, block }),
      ),
    ).toEqual(['EDIT-BAD-SLOT']);
    expect(
      errorCodes(
        applyEdit(doc, { op: 'insert', at: { ownerId: 's1', field: 'body', index: 9 }, block }),
      ),
    ).toEqual(['EDIT-BAD-SLOT']);
    expect(
      errorCodes(
        applyEdit(doc, { op: 'insert', at: { ownerId: 'b2', field: 'body', index: 0 }, block }),
      ),
    ).toEqual(['EDIT-BAD-SLOT']);
    expect(
      errorCodes(
        applyEdit(doc, { op: 'insert', at: { ownerId: 'b4', field: 'else', index: 0 }, block }),
      ),
    ).toEqual(['EDIT-BAD-SLOT']);
    expect(
      errorCodes(
        applyEdit(doc, { op: 'insert', at: { ownerId: 'b3', field: 'then', index: 0 }, block }),
      ),
    ).toEqual(['EDIT-BAD-SLOT']);
  });

  it('switch без вариантов отклоняется — EDIT-LAST-CASE', () => {
    const doc = fixture('basic.gost');
    const result = applyEdit(doc, {
      op: 'insert',
      at: { ownerId: 's1', field: 'body', index: 0 },
      block: { kind: 'switch', expr: 'k', cases: [] },
    });
    expect(errorCodes(result)).toEqual(['EDIT-LAST-CASE']);
  });
});

describe('delete', () => {
  it('удаление блока: id пропал, вторая схема — та же ссылка', () => {
    const doc = fixture('basic.gost');
    const next = okDoc(applyEdit(doc, { op: 'delete', id: 'b2' }));
    expect(findNode(next, 'b2')).toBeUndefined();
    expect(next.schemes[0].body.map((b) => b.id)).toEqual(['b1', 'b3', 'b6']);
    expect(next.schemes[1]).toBe(doc.schemes[1]);
    expectRoundTrip(next);
  });

  it('удаление блока с поддеревом удаляет и потомков', () => {
    const doc = fixture('basic.gost');
    const next = okDoc(applyEdit(doc, { op: 'delete', id: 'b3' }));
    expect(findNode(next, 'b4')).toBeUndefined();
    expect(findNode(next, 'b5')).toBeUndefined();
  });

  it('удаление варианта switch', () => {
    const doc = load(
      'алгоритм "A":\n  выбор "k":\n    вариант "1":\n      процесс "a"\n    вариант "2":\n      процесс "c"\n    иначе:\n      процесс "b"\n',
    );
    const next = okDoc(applyEdit(doc, { op: 'delete', id: 'b2' }));
    const sw = next.schemes[0].body[0];
    expect(sw.kind === 'switch' ? sw.cases.map((c) => c.value) : []).toEqual(['2']);
    expectRoundTrip(next);
  });

  it('удаление единственного варианта — EDIT-LAST-CASE (даже при наличии иначе)', () => {
    const doc = load(VARIANT);
    expect(errorCodes(applyEdit(doc, { op: 'delete', id: 'b2' }))).toEqual(['EDIT-LAST-CASE']);
  });

  it('удаление схемы через delete — EDIT-WRONG-KIND', () => {
    expect(errorCodes(applyEdit(fixture('basic.gost'), { op: 'delete', id: 's1' }))).toEqual([
      'EDIT-WRONG-KIND',
    ]);
  });

  it('неизвестный id — EDIT-NOT-FOUND', () => {
    expect(errorCodes(applyEdit(fixture('basic.gost'), { op: 'delete', id: 'zz' }))).toEqual([
      'EDIT-NOT-FOUND',
    ]);
  });
});

describe('move', () => {
  const ABC = 'алгоритм "A":\n  процесс "a"\n  процесс "b"\n  процесс "c"\n';

  /** Порядок id в теле схемы s1 после переноса. */
  const order = (result: EditResult): string[] => okDoc(result).schemes[0].body.map((b) => b.id);
  const toBody = (index: number): SlotRef => ({ ownerId: 's1', field: 'body', index });

  it('to.index — место текущего документа: блок встаёт перед бывшим блоком этого места', () => {
    const doc = load(ABC);
    // B (k = 1) в конец: индекс 3 — длина контейнера
    expect(order(applyEdit(doc, { op: 'move', id: 'b2', to: toBody(3) }))).toEqual([
      'b1',
      'b3',
      'b2',
    ]);
    // B в начало
    expect(order(applyEdit(doc, { op: 'move', id: 'b2', to: toBody(0) }))).toEqual([
      'b2',
      'b1',
      'b3',
    ]);
    // A (k = 0) перед бывшим C (индекс 2)
    expect(order(applyEdit(doc, { op: 'move', id: 'b1', to: toBody(2) }))).toEqual([
      'b2',
      'b1',
      'b3',
    ]);
    expectRoundTrip(okDoc(applyEdit(doc, { op: 'move', id: 'b2', to: toBody(3) })));
  });

  it('слоты k и k + 1 — его же место: успех и тот же объект документа', () => {
    const doc = load(ABC);
    for (const index of [1, 2]) {
      const result = applyEdit(doc, { op: 'move', id: 'b2', to: toBody(index) });
      expect(result).toMatchObject({ ok: true, newIds: [] });
      expect(okDoc(result)).toBe(doc);
    }
  });

  it('индекс больше длины контейнера — EDIT-BAD-SLOT', () => {
    const doc = load(ABC);
    expect(errorCodes(applyEdit(doc, { op: 'move', id: 'b1', to: toBody(4) }))).toEqual([
      'EDIT-BAD-SLOT',
    ]);
  });

  it('перенос продолжить из цикла наружу — MODEL-JUMP-OUTSIDE', () => {
    const doc = load('алгоритм "A":\n  пока "x":\n    продолжить\n  процесс "y"\n');
    const result = applyEdit(doc, {
      op: 'move',
      id: 'b2',
      to: { ownerId: 's1', field: 'body', index: 2 },
    });
    expect(errorCodes(result)).toEqual(['MODEL-JUMP-OUTSIDE']);
  });

  it('перенос процесса в цикл — успех', () => {
    const doc = load('алгоритм "A":\n  процесс "a"\n  пока "x":\n    процесс "b"\n');
    const next = okDoc(
      applyEdit(doc, { op: 'move', id: 'b1', to: { ownerId: 'b2', field: 'body', index: 0 } }),
    );
    expect(findNode(next, 'b2')?.node).toMatchObject({ kind: 'while' });
    expect(next.schemes[0].body.map((b) => b.id)).toEqual(['b2']);
    expectRoundTrip(next);
  });

  it('перенос цикла в собственное тело — EDIT-MOVE-INTO-SELF', () => {
    const doc = load('алгоритм "A":\n  пока "x":\n    процесс "a"\n');
    expect(
      errorCodes(
        applyEdit(doc, { op: 'move', id: 'b1', to: { ownerId: 'b1', field: 'body', index: 0 } }),
      ),
    ).toEqual(['EDIT-MOVE-INTO-SELF']);
  });

  it('перенос во вложенный в себя блок — EDIT-MOVE-INTO-SELF', () => {
    const doc = load(WHILE_TWO);
    expect(
      errorCodes(
        applyEdit(doc, { op: 'move', id: 'b1', to: { ownerId: 'b3', field: 'body', index: 0 } }),
      ),
    ).toEqual(['EDIT-MOVE-INTO-SELF']);
  });

  it('перенос варианта — EDIT-WRONG-KIND', () => {
    const doc = load(VARIANT);
    expect(
      errorCodes(
        applyEdit(doc, { op: 'move', id: 'b2', to: { ownerId: 's1', field: 'body', index: 0 } }),
      ),
    ).toEqual(['EDIT-WRONG-KIND']);
  });

  it('несуществующий контейнер назначения — EDIT-BAD-SLOT', () => {
    expect(
      errorCodes(
        applyEdit(fixture('basic.gost'), {
          op: 'move',
          id: 'b2',
          to: { ownerId: 'zz', field: 'body', index: 0 },
        }),
      ),
    ).toEqual(['EDIT-BAD-SLOT']);
  });

  it('перенос в другую схему — успех, вторая схема изменена', () => {
    const doc = fixture('basic.gost');
    const next = okDoc(
      applyEdit(doc, { op: 'move', id: 'b2', to: { ownerId: 's2', field: 'body', index: 0 } }),
    );
    expect(next.schemes[1].body.map((b) => b.id)).toEqual(['b2', 'b7', 'b9']);
    expect(next.schemes[0].body.map((b) => b.id)).toEqual(['b1', 'b3', 'b6']);
    expectRoundTrip(next);
  });
});

describe('setText', () => {
  it('у if меняется условие', () => {
    const next = okDoc(
      applyEdit(fixture('basic.gost'), { op: 'setText', id: 'b4', text: 'x > 0' }),
    );
    expect(findNode(next, 'b4')?.node).toMatchObject({ kind: 'if', cond: 'x > 0' });
    expectRoundTrip(next);
  });

  it('у процесса меняется текст', () => {
    const next = okDoc(
      applyEdit(fixture('basic.gost'), { op: 'setText', id: 'b2', text: 'k = 1' }),
    );
    expect(findNode(next, 'b2')?.node).toMatchObject({ kind: 'process', text: 'k = 1' });
  });

  it('у for меняется заголовок, у switch — выражение, у варианта — значение, у схемы — имя', () => {
    const doc = load(VARIANT);
    const base = okDoc(
      applyEdit(load('алгоритм "A":\n  для "i":\n    процесс "a"\n'), {
        op: 'setText',
        id: 'b1',
        text: 'i = 0, n',
      }),
    );
    expect(findNode(base, 'b1')?.node).toMatchObject({ header: 'i = 0, n' });
    const sw = okDoc(applyEdit(doc, { op: 'setText', id: 'b1', text: 'j' }));
    expect(findNode(sw, 'b1')?.node).toMatchObject({ expr: 'j' });
    const variant = okDoc(applyEdit(doc, { op: 'setText', id: 'b2', text: '7' }));
    expect(findNode(variant, 'b2')?.node).toMatchObject({ value: '7' });
    const scheme = okDoc(applyEdit(doc, { op: 'setText', id: 's1', text: 'Новая' }));
    expect(scheme.schemes[0].name).toBe('Новая');
  });

  it('у return текст меняется; пустая строка убирает поле text', () => {
    const doc = fixture('basic.gost');
    const changed = okDoc(applyEdit(doc, { op: 'setText', id: 'b8', text: 'два' }));
    expect(findNode(changed, 'b8')?.node).toMatchObject({ kind: 'return', text: 'два' });
    const removed = okDoc(applyEdit(doc, { op: 'setText', id: 'b9', text: '' }));
    expect(findNode(removed, 'b9')?.node).toMatchObject({ kind: 'return' });
    expect(findNode(removed, 'b9')?.node).not.toHaveProperty('text');
    expectRoundTrip(removed);
  });

  it('у break текста нет — EDIT-WRONG-KIND', () => {
    const doc = load(
      'алгоритм "A":\n  пока "x":\n    если "c":\n      прервать\n    процесс "y"\n',
    );
    expect(errorCodes(applyEdit(doc, { op: 'setText', id: 'b3', text: 'x' }))).toEqual([
      'EDIT-WRONG-KIND',
    ]);
  });

  it('пустой текст процесса — MODEL-EMPTY-TEXT', () => {
    expect(
      errorCodes(applyEdit(fixture('basic.gost'), { op: 'setText', id: 'b2', text: '' })),
    ).toEqual(['MODEL-EMPTY-TEXT']);
  });
});

describe('setAttr', () => {
  it('комментарий задаётся строкой и убирается null/false (поле отсутствует)', () => {
    const doc = fixture('basic.gost');
    const set = okDoc(applyEdit(doc, { op: 'setAttr', id: 'b2', attr: 'comment', value: 'новое' }));
    expect(findNode(set, 'b2')?.node).toMatchObject({ comment: 'новое' });
    const removed = okDoc(
      applyEdit(doc, { op: 'setAttr', id: 'b2', attr: 'comment', value: null }),
    );
    expect(findNode(removed, 'b2')?.node).not.toHaveProperty('comment');
    const falsy = okDoc(applyEdit(doc, { op: 'setAttr', id: 'b2', attr: 'comment', value: false }));
    expect(findNode(falsy, 'b2')?.node).not.toHaveProperty('comment');
    expectRoundTrip(removed);
  });

  it('комментарий у схемы и булево значение для строкового атрибута — EDIT-WRONG-KIND', () => {
    const doc = fixture('basic.gost');
    expect(
      errorCodes(applyEdit(doc, { op: 'setAttr', id: 's1', attr: 'comment', value: 'x' })),
    ).toEqual(['EDIT-WRONG-KIND']);
    expect(
      errorCodes(applyEdit(doc, { op: 'setAttr', id: 'b2', attr: 'comment', value: true })),
    ).toEqual(['EDIT-WRONG-KIND']);
  });

  it('разрыв листа: true ставит, false убирает поле', () => {
    const doc = fixture('basic.gost');
    const set = okDoc(applyEdit(doc, { op: 'setAttr', id: 'b2', attr: 'pageBreak', value: true }));
    expect(findNode(set, 'b2')?.node).toMatchObject({ pageBreak: true });
    const cleared = okDoc(
      applyEdit(set, { op: 'setAttr', id: 'b2', attr: 'pageBreak', value: false }),
    );
    expect(findNode(cleared, 'b2')?.node).not.toHaveProperty('pageBreak');
  });

  it('инвертировать — только у if', () => {
    const doc = fixture('basic.gost');
    const inverted = okDoc(
      applyEdit(doc, { op: 'setAttr', id: 'b4', attr: 'invert', value: true }),
    );
    expect(findNode(inverted, 'b4')?.node).toMatchObject({ invert: true });
    expect(
      errorCodes(applyEdit(doc, { op: 'setAttr', id: 'b2', attr: 'invert', value: true })),
    ).toEqual(['EDIT-WRONG-KIND']);
  });

  it('далее — только у варианта switch', () => {
    const doc = load(VARIANT);
    const set = okDoc(
      applyEdit(doc, { op: 'setAttr', id: 'b2', attr: 'fallthrough', value: true }),
    );
    expect(findNode(set, 'b2')?.node).toMatchObject({ fallthrough: true });
    expect(
      errorCodes(applyEdit(doc, { op: 'setAttr', id: 'b3', attr: 'fallthrough', value: true })),
    ).toEqual(['EDIT-WRONG-KIND']);
  });

  it('начало и конец — только у схемы, null убирает', () => {
    const doc = fixture('basic.gost');
    const start = okDoc(
      applyEdit(doc, { op: 'setAttr', id: 's1', attr: 'startText', value: 'Старт' }),
    );
    expect(start.schemes[0].startText).toBe('Старт');
    const end = okDoc(applyEdit(doc, { op: 'setAttr', id: 's2', attr: 'endText', value: null }));
    expect(end.schemes[1]).not.toHaveProperty('endText');
    expect(
      errorCodes(applyEdit(doc, { op: 'setAttr', id: 'b2', attr: 'startText', value: 'x' })),
    ).toEqual(['EDIT-WRONG-KIND']);
  });

  it('комментарий у break — MODEL-COMMENT-UNSUPPORTED', () => {
    const doc = load(
      'алгоритм "A":\n  пока "x":\n    если "c":\n      прервать\n    процесс "y"\n',
    );
    expect(
      errorCodes(applyEdit(doc, { op: 'setAttr', id: 'b3', attr: 'comment', value: 'x' })),
    ).toEqual(['MODEL-COMMENT-UNSUPPORTED']);
  });
});

describe('setElse и setDefault', () => {
  it('setElse true добавляет пустую ветку, round trip печатает пусто', () => {
    const next = okDoc(
      applyEdit(fixture('basic.gost'), { op: 'setElse', id: 'b4', present: true }),
    );
    expect(findNode(next, 'b4')?.node).toMatchObject({ else: [] });
    expectRoundTrip(next);
  });

  it('setElse false убирает пустую ветку (поле отсутствует)', () => {
    const doc = fixture('basic.gost');
    const withElse = okDoc(applyEdit(doc, { op: 'setElse', id: 'b4', present: true }));
    const without = okDoc(applyEdit(withElse, { op: 'setElse', id: 'b4', present: false }));
    expect(findNode(without, 'b4')?.node).not.toHaveProperty('else');
  });

  it('setElse false при непустой ветке отклоняется — EDIT-WRONG-KIND', () => {
    const doc = load('алгоритм "A":\n  если "c":\n    процесс "a"\n  иначе:\n    процесс "b"\n');
    expect(errorCodes(applyEdit(doc, { op: 'setElse', id: 'b1', present: false }))).toEqual([
      'EDIT-WRONG-KIND',
    ]);
  });

  it('setElse у не-if — EDIT-WRONG-KIND', () => {
    expect(
      errorCodes(applyEdit(fixture('basic.gost'), { op: 'setElse', id: 'b2', present: true })),
    ).toEqual(['EDIT-WRONG-KIND']);
  });

  it('setDefault добавляет и убирает пустой default у switch', () => {
    const doc = load('алгоритм "A":\n  выбор "k":\n    вариант "1":\n      процесс "a"\n');
    const withDefault = okDoc(applyEdit(doc, { op: 'setDefault', id: 'b1', present: true }));
    expect(withDefault.schemes[0].body[0]).toMatchObject({ default: [] });
    expectRoundTrip(withDefault);
    const without = okDoc(applyEdit(withDefault, { op: 'setDefault', id: 'b1', present: false }));
    expect(without.schemes[0].body[0]).not.toHaveProperty('default');
  });

  it('setDefault false при непустом default отклоняется; setDefault у не-switch — EDIT-WRONG-KIND', () => {
    expect(
      errorCodes(applyEdit(load(VARIANT), { op: 'setDefault', id: 'b1', present: false })),
    ).toEqual(['EDIT-WRONG-KIND']);
    expect(
      errorCodes(applyEdit(fixture('basic.gost'), { op: 'setDefault', id: 'b4', present: true })),
    ).toEqual(['EDIT-WRONG-KIND']);
  });
});

describe('insertCase', () => {
  it('вставка варианта по индексу с новым id', () => {
    const next = okDoc(
      applyEdit(load(VARIANT), { op: 'insertCase', switchId: 'b1', index: 0, value: '0' }),
    );
    const sw = next.schemes[0].body[0];
    expect(sw.kind === 'switch' ? sw.cases.map((c) => [c.id, c.value]) : []).toEqual([
      ['b5', '0'],
      ['b2', '1'],
    ]);
    expectRoundTrip(next);
  });

  it('newIds содержит id варианта', () => {
    expect(
      newIdsOf(
        applyEdit(load(VARIANT), { op: 'insertCase', switchId: 'b1', index: 1, value: '2' }),
      ),
    ).toEqual(['b5']);
  });

  it('индекс вне диапазона — EDIT-BAD-SLOT; не switch — EDIT-WRONG-KIND; нет узла — EDIT-NOT-FOUND', () => {
    const doc = load(VARIANT);
    expect(
      errorCodes(applyEdit(doc, { op: 'insertCase', switchId: 'b1', index: 2, value: '2' })),
    ).toEqual(['EDIT-BAD-SLOT']);
    expect(
      errorCodes(
        applyEdit(fixture('basic.gost'), {
          op: 'insertCase',
          switchId: 'b2',
          index: 0,
          value: '2',
        }),
      ),
    ).toEqual(['EDIT-WRONG-KIND']);
    expect(
      errorCodes(applyEdit(doc, { op: 'insertCase', switchId: 'zz', index: 0, value: '2' })),
    ).toEqual(['EDIT-NOT-FOUND']);
  });
});

describe('setSetting и setTitle', () => {
  it('настройка меняется, список схем — та же ссылка', () => {
    const doc = fixture('basic.gost');
    const next = okDoc(applyEdit(doc, { op: 'setSetting', key: 'loops', value: 'classic' }));
    expect(next.settings.loops).toBe('classic');
    expect(next.settings.notation).toBe(doc.settings.notation);
    expect(next.schemes).toBe(doc.schemes);
    expectRoundTrip(next);
  });

  it('недопустимое значение настройки — EDIT-WRONG-KIND', () => {
    expect(
      errorCodes(
        applyEdit(fixture('basic.gost'), {
          op: 'setSetting',
          key: 'loops',
          value: 'nope' as unknown as 'classic',
        }),
      ),
    ).toEqual(['EDIT-WRONG-KIND']);
  });

  it('заголовок задаётся строкой, null убирает поле title', () => {
    const doc = fixture('basic.gost');
    const renamed = okDoc(applyEdit(doc, { op: 'setTitle', title: 'Новое' }));
    expect(renamed.title).toBe('Новое');
    const cleared = okDoc(applyEdit(doc, { op: 'setTitle', title: null }));
    expect(cleared).not.toHaveProperty('title');
    expectRoundTrip(cleared);
  });
});

describe('insertScheme и deleteScheme', () => {
  it('вставка схемы по индексу: id s3, соседние схемы — те же объекты', () => {
    const doc = fixture('basic.gost');
    const result = applyEdit(doc, { op: 'insertScheme', index: 1, kind: 'function', name: 'g' });
    expect(newIdsOf(result)).toEqual(['s3']);
    const next = okDoc(result);
    expect(next.schemes.map((s) => s.id)).toEqual(['s1', 's3', 's2']);
    expect(next.schemes[0]).toBe(doc.schemes[0]);
    expect(next.schemes[2]).toBe(doc.schemes[1]);
    expectRoundTrip(next);
  });

  it('индекс схемы вне диапазона — EDIT-BAD-SLOT', () => {
    expect(
      errorCodes(
        applyEdit(fixture('basic.gost'), {
          op: 'insertScheme',
          index: 5,
          kind: 'algorithm',
          name: 'x',
        }),
      ),
    ).toEqual(['EDIT-BAD-SLOT']);
  });

  it('удаление схемы', () => {
    const doc = fixture('basic.gost');
    const next = okDoc(applyEdit(doc, { op: 'deleteScheme', id: 's1' }));
    expect(next.schemes.map((s) => s.id)).toEqual(['s2']);
    expect(next.schemes[0]).toBe(doc.schemes[1]);
  });

  it('удаление последней схемы — EDIT-LAST-SCHEME', () => {
    expect(
      errorCodes(
        applyEdit(load('алгоритм "A":\n  процесс "x"\n'), { op: 'deleteScheme', id: 's1' }),
      ),
    ).toEqual(['EDIT-LAST-SCHEME']);
  });

  it('deleteScheme у блока — EDIT-WRONG-KIND', () => {
    expect(errorCodes(applyEdit(fixture('basic.gost'), { op: 'deleteScheme', id: 'b2' }))).toEqual([
      'EDIT-WRONG-KIND',
    ]);
  });
});

describe('id', () => {
  it('после операций id уникальны и существующие узлы сохраняют вид', () => {
    const doc = fixture('basic.gost');
    const next = okDoc(
      applyEdit(doc, {
        op: 'insert',
        at: { ownerId: 's1', field: 'body', index: 0 },
        block: { kind: 'switch', expr: 'k', cases: ['1', '2'], withDefault: true },
      }),
    );
    const ids = allIdsOf(next);
    expect(new Set(ids).size).toBe(ids.length);
    expect(findNode(next, 'b2')?.kind).toBe('block');
    expect(findNode(next, 's2')?.kind).toBe('scheme');
  });
});

describe('findNode, pathOf, nodeAtPath', () => {
  it('поиск блока возвращает место в контейнере', () => {
    const doc = fixture('basic.gost');
    expect(findNode(doc, 's1')).toEqual({ kind: 'scheme', schemeId: 's1', node: doc.schemes[0] });
    expect(findNode(doc, 'b5')).toMatchObject({
      kind: 'block',
      schemeId: 's1',
      parent: { ownerId: 'b4', field: 'then', index: 0 },
    });
    expect(findNode(doc, 'b2')).toMatchObject({
      parent: { ownerId: 's1', field: 'body', index: 1 },
    });
    expect(findNode(doc, 'zz')).toBeUndefined();
  });

  it('вариант switch: kind case и switchId', () => {
    expect(findNode(load(VARIANT), 'b2')).toMatchObject({ kind: 'case', switchId: 'b1' });
  });

  it('pathOf и nodeAtPath: порядок детей — then, затем else; cases, затем default', () => {
    const doc = fixture('basic.gost');
    expect(pathOf(doc, 'b5')).toEqual([0, 2, 0, 0]);
    expect(pathOf(doc, 's2')).toEqual([1]);
    expect(pathOf(doc, 'b9')).toEqual([1, 1]);
    expect(pathOf(doc, 'zz')).toBeUndefined();
    expect(nodeAtPath(doc, [0, 2, 0, 0])).toBe('b5');
    expect(nodeAtPath(doc, [1])).toBe('s2');
    expect(nodeAtPath(doc, [])).toBeUndefined();
    expect(nodeAtPath(doc, [0, 99])).toBeUndefined();
  });

  it('у switch сначала варианты, затем блоки default', () => {
    const doc = load(VARIANT);
    expect(pathOf(doc, 'b2')).toEqual([0, 0, 0]);
    expect(pathOf(doc, 'b3')).toEqual([0, 0, 0, 0]);
    expect(pathOf(doc, 'b4')).toEqual([0, 0, 1]);
    expect(nodeAtPath(doc, [0, 0, 1])).toBe('b4');
  });

  it('nodeAtPath(pathOf(id)) === id для всех узлов', () => {
    for (const doc of [fixture('basic.gost'), load(VARIANT), fixture('all-constructs.gost')]) {
      for (const id of allIdsOf(doc)) {
        expect(nodeAtPath(doc, pathOf(doc, id) ?? [])).toBe(id);
      }
    }
  });
});

describe('allSlots', () => {
  it('канонический пример раздела 3.3: точный список в порядке обхода', () => {
    expect(allSlots(fixture('basic.gost'), 's1')).toEqual([
      { ownerId: 's1', field: 'body', index: 0 },
      { ownerId: 's1', field: 'body', index: 1 },
      { ownerId: 's1', field: 'body', index: 2 },
      { ownerId: 'b3', field: 'body', index: 0 },
      { ownerId: 'b4', field: 'then', index: 0 },
      { ownerId: 'b4', field: 'then', index: 1 },
      { ownerId: 'b3', field: 'body', index: 1 },
      { ownerId: 's1', field: 'body', index: 3 },
      { ownerId: 's1', field: 'body', index: 4 },
    ]);
  });

  it('вторая схема: вход и вложенная ветка then', () => {
    expect(allSlots(fixture('basic.gost'), 's2')).toEqual([
      { ownerId: 's2', field: 'body', index: 0 },
      { ownerId: 'b7', field: 'then', index: 0 },
      { ownerId: 'b7', field: 'then', index: 1 },
      { ownerId: 's2', field: 'body', index: 1 },
      { ownerId: 's2', field: 'body', index: 2 },
    ]);
  });

  it('switch: места вариантов, затем default; неизвестная схема — пусто', () => {
    expect(allSlots(load(VARIANT), 's1')).toEqual([
      { ownerId: 's1', field: 'body', index: 0 },
      { ownerId: 'b2', field: 'body', index: 0 },
      { ownerId: 'b2', field: 'body', index: 1 },
      { ownerId: 'b1', field: 'default', index: 0 },
      { ownerId: 'b1', field: 'default', index: 1 },
      { ownerId: 's1', field: 'body', index: 1 },
    ]);
    expect(allSlots(fixture('basic.gost'), 'zz')).toEqual([]);
  });
});

describe('validMoveTargets', () => {
  it('прервать в цикле: только места внутри цикла, без мест схемы', () => {
    // b4 — прервать внутри if; цикл заканчивается продолжить, поэтому он допустим.
    const doc = load(
      'алгоритм "A":\n  пока "x":\n    если "c":\n      процесс "p"\n      прервать\n    процесс "b"\n    если "d":\n      процесс "q"\n    продолжить\n',
    );
    // Места в нумерации текущего документа: своё место — k (1) и k + 1 (2), плюс конец if d.
    expect(validMoveTargets(doc, 'b4')).toEqual([
      { ownerId: 'b2', field: 'then', index: 1 },
      { ownerId: 'b2', field: 'then', index: 2 },
      { ownerId: 'b6', field: 'then', index: 1 },
    ]);
  });

  it('неизвестный id и схема — пусто', () => {
    const doc = fixture('basic.gost');
    expect(validMoveTargets(doc, 'zz')).toEqual([]);
    expect(validMoveTargets(doc, 's1')).toEqual([]);
  });

  it('каждое место из результата — успешный move', () => {
    const doc = fixture('basic.gost');
    for (const to of validMoveTargets(doc, 'b2')) {
      expect(applyEdit(doc, { op: 'move', id: 'b2', to }).ok).toBe(true);
    }
  });
});

describe('сообщения и неизменяемость', () => {
  it('сообщения ошибок — на русском', () => {
    const doc = fixture('basic.gost');
    const failing = [
      applyEdit(doc, { op: 'delete', id: 'zz' }),
      applyEdit(doc, { op: 'delete', id: 's1' }),
      applyEdit(doc, {
        op: 'insert',
        at: { ownerId: 'zz', field: 'body', index: 0 },
        block: { kind: 'break' },
      }),
      applyEdit(doc, {
        op: 'insert',
        at: { ownerId: 's1', field: 'body', index: 0 },
        block: { kind: 'break' },
      }),
    ];
    for (const result of failing) {
      if (result.ok) throw new Error('ожидалась ошибка');
      for (const d of result.diagnostics) expect(d.message).toMatch(/[а-яё]/i);
    }
  });

  it('входной документ не меняется ни при успешной, ни при отклонённой операции', () => {
    const doc = fixture('basic.gost');
    const before = JSON.stringify(doc);
    applyEdit(doc, { op: 'delete', id: 'b2' });
    applyEdit(doc, {
      op: 'insert',
      at: { ownerId: 's1', field: 'body', index: 0 },
      block: { kind: 'break' },
    });
    applyEdit(doc, { op: 'setAttr', id: 'b2', attr: 'comment', value: null });
    expect(JSON.stringify(doc)).toBe(before);
  });
});

function allIdsOf(doc: GostDocument): string[] {
  const ids: string[] = [];
  const walkBlocks = (blocks: GostDocument['schemes'][number]['body']): void => {
    for (const block of blocks) {
      ids.push(block.id);
      switch (block.kind) {
        case 'if':
          walkBlocks(block.then);
          if (block.else !== undefined) walkBlocks(block.else);
          break;
        case 'for':
        case 'while':
        case 'do-while':
          walkBlocks(block.body);
          break;
        case 'switch':
          for (const variant of block.cases) {
            ids.push(variant.id);
            walkBlocks(variant.body);
          }
          if (block.default !== undefined) walkBlocks(block.default);
          break;
        default:
          break;
      }
    }
  };
  for (const scheme of doc.schemes) {
    ids.push(scheme.id);
    walkBlocks(scheme.body);
  }
  return ids;
}
