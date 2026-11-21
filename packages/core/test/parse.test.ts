import { describe, expect, it } from 'vitest';
import type { Block, GostDocument, IfBlock } from '../src/index';
import { fixtureSource, parseError, parseOk } from './helpers';

function collectIds(doc: GostDocument): string[] {
  const ids: string[] = [];
  const walk = (blocks: Block[]): void => {
    for (const block of blocks) {
      ids.push(block.id);
      switch (block.kind) {
        case 'if':
          walk(block.then);
          if (block.else !== undefined) walk(block.else);
          break;
        case 'for':
        case 'while':
        case 'do-while':
          walk(block.body);
          break;
        case 'switch':
          for (const c of block.cases) {
            ids.push(c.id);
            walk(c.body);
          }
          if (block.default !== undefined) walk(block.default);
          break;
      }
    }
  };
  for (const scheme of doc.schemes) {
    ids.push(scheme.id);
    walk(scheme.body);
  }
  return ids;
}

describe('примеры из спецификации', () => {
  it('канонический пример разбирается без диагностик и с нужными полями', () => {
    const doc = parseOk(fixtureSource('basic.gost'));
    expect(doc.title).toBe('Лабораторная работа 1');
    expect(doc.settings).toEqual({
      notation: 'math',
      loops: 'loop-limit',
      returnStyle: 'line',
      size: 'auto',
      language: 'ru',
    });
    expect(doc.schemes[0]).toEqual({
      id: 's1',
      kind: 'algorithm',
      name: 'Поиск максимума',
      body: expect.any(Array),
    });
    expect(doc.schemes[0]!.body[0]).toEqual({ id: 'b1', kind: 'input', text: 'a, n' });
    expect(doc.schemes[0]!.body[1]).toEqual({
      id: 'b2',
      kind: 'process',
      text: 'max = a[0]',
      comment: 'начальное значение',
    });
    expect(doc.schemes[1]!.endText).toBe('Выход');
  });

  it('смешение русских и английских слов в одном файле', () => {
    const doc = parseOk('алгоритм "A":\n  если "x":\n    process "y"\n');
    expect(doc.schemes[0]!.body[0]).toMatchObject({ kind: 'if', cond: 'x' });
  });

  it('пустое тело цикла дает пустой массив', () => {
    const doc = parseOk('алгоритм "A":\n  пока "x":\n    пусто\n');
    expect(doc.schemes[0]!.body[0]).toEqual({ id: 'b1', kind: 'while', cond: 'x', body: [] });
  });

  it('иначе если сворачивается в else с одним IfBlock', () => {
    const doc = parseOk(
      'алгоритм "A":\n  если "c":\n    процесс "x"\n  иначе если "d":\n    процесс "y"\n',
    );
    const ifBlock = doc.schemes[0]!.body[0] as IfBlock;
    expect(ifBlock.else).toEqual([
      {
        id: 'b3',
        kind: 'if',
        cond: 'd',
        then: [{ id: 'b4', kind: 'process', text: 'y' }],
      },
    ]);
  });

  it('пустая строка без схем — ошибка', () => {
    expect(parseError('').code).toBe('DSL-EXPECTED');
  });

  it('модельная ошибка прервать вне цикла', () => {
    const error = parseError('алгоритм "A":\n  прервать\n');
    expect(error.code).toBe('MODEL-JUMP-OUTSIDE');
  });

  it('недостижимый блок после вернуть', () => {
    const error = parseError('алгоритм "A":\n  вернуть\n  процесс "x"\n');
    expect(error.code).toBe('MODEL-UNREACHABLE');
  });
});

describe('назначение ID', () => {
  it('сквозной счетчик b, варианты до своих блоков, иначе если после then-ветки', () => {
    const doc = parseOk(
      [
        'алгоритм "A":',
        '  если "c1":',
        '    процесс "p1"',
        '    выбор "x":',
        '      вариант "1" [далее]:',
        '        процесс "p2"',
        '      вариант "2":',
        '        процесс "p3"',
        '      иначе:',
        '        процесс "p4"',
        '  иначе если "c2":',
        '    процесс "p5"',
        '  иначе:',
        '    процесс "p6"',
        '',
        'функция "g":',
        '  процесс "q"',
        '',
      ].join('\n'),
    );
    expect(collectIds(doc)).toEqual([
      's1',
      'b1',
      'b2',
      'b3',
      'b4',
      'b5',
      'b6',
      'b7',
      'b8',
      'b9',
      'b10',
      'b11',
      's2',
      'b12',
    ]);
    const ifBlock = doc.schemes[0]!.body[0] as IfBlock;
    const sw = ifBlock.then[1];
    expect(sw).toMatchObject({ kind: 'switch', id: 'b3' });
    if (sw?.kind === 'switch') {
      expect(sw.cases.map((c) => c.id)).toEqual(['b4', 'b6']);
      expect(sw.default?.[0]?.id).toBe('b8');
    }
  });
});

describe('синтаксические ошибки DSL', () => {
  const cases: [string, string, string, number][] = [
    ['DSL-TAB', 'алгоритм "A":\n\tпроцесс "x"\n', 'DSL-TAB', 2],
    ['DSL-COMMENT', '# заметка\nалгоритм "A":\n  процесс "x"\n', 'DSL-COMMENT', 1],
    ['DSL-UNKNOWN-KEYWORD', 'алгоритм "A":\n  хрень "x"\n', 'DSL-UNKNOWN-KEYWORD', 2],
    ['DSL-UNTERMINATED-STRING', 'алгоритм "A":\n  процесс "x\n', 'DSL-UNTERMINATED-STRING', 2],
    [
      'DSL-INDENT (несогласованный спуск)',
      'алгоритм "A":\n    процесс "x"\n  процесс "y"\n',
      'DSL-INDENT',
      3,
    ],
    [
      'DSL-INDENT (неожиданный отступ)',
      'алгоритм "A":\n  процесс "x"\n    процесс "y"\n',
      'DSL-INDENT',
      3,
    ],
    ['DSL-EXPECTED (нет двоеточия)', 'алгоритм "A"\n  процесс "x"\n', 'DSL-EXPECTED', 1],
    ['DSL-EXPECTED (нет строки)', 'алгоритм "A":\n  процесс\n', 'DSL-EXPECTED', 2],
    ['DSL-EXPECTED (неверный escape)', 'алгоритм "A":\n  процесс "a\\qb"\n', 'DSL-EXPECTED', 2],
    ['DSL-UNKNOWN-ATTRIBUTE', 'алгоритм "A":\n  процесс "x" [фигня]\n', 'DSL-UNKNOWN-ATTRIBUTE', 2],
    [
      'DSL-ATTRIBUTE-NOT-ALLOWED (инвертировать у процесса)',
      'алгоритм "A":\n  процесс "x" [инвертировать]\n',
      'DSL-ATTRIBUTE-NOT-ALLOWED',
      2,
    ],
    [
      'DSL-ATTRIBUTE-NOT-ALLOWED (далее вне вариант)',
      'алгоритм "A":\n  процесс "x" [далее]\n',
      'DSL-ATTRIBUTE-NOT-ALLOWED',
      2,
    ],
    [
      'DSL-UNKNOWN-SETTING',
      'настройки:\n  фигня: 1\nалгоритм "A":\n  процесс "x"\n',
      'DSL-UNKNOWN-SETTING',
      2,
    ],
    [
      'DSL-BAD-SETTING-VALUE',
      'настройки:\n  размер: 12\nалгоритм "A":\n  процесс "x"\n',
      'DSL-BAD-SETTING-VALUE',
      2,
    ],
    [
      'DSL-EMPTY-BODY-MISUSE',
      'алгоритм "A":\n  пусто\n  процесс "x"\n',
      'DSL-EMPTY-BODY-MISUSE',
      2,
    ],
  ];

  it.each(cases)('%s', (_name, text, code, line) => {
    const error = parseError(text);
    expect(error.code).toBe(code);
    expect(error.line).toBe(line);
    expect(error.column).toBeGreaterThanOrEqual(1);
  });

  it('табуляция в отступе указывает на первый символ строки', () => {
    expect(parseError('алгоритм "A":\n\tпроцесс "x"\n')).toMatchObject({
      code: 'DSL-TAB',
      line: 2,
      column: 1,
    });
  });

  it('комментарий подсказывает атрибут', () => {
    expect(parseError('# заметка\nалгоритм "A":\n  процесс "x"\n').message).toContain(
      '[комментарий "…"]',
    );
  });

  it('допускаются пустые строки и отступ из 4 пробелов', () => {
    parseOk('алгоритм "A":\n\n    процесс "x"\n\n');
  });
});

describe('UTF-8 BOM', () => {
  it('ведущий U+FEFF игнорируется, документ разбирается', () => {
    const doc = parseOk('\uFEFFалгоритм "A":\n  процесс "x"\n');
    expect(doc.schemes[0]).toMatchObject({ id: 's1', kind: 'algorithm', name: 'A' });
  });

  it('ведущий U+FEFF не сдвигает колонки первой строки', () => {
    expect(parseError('\uFEFFхрень "x"\n')).toMatchObject({
      code: 'DSL-UNKNOWN-KEYWORD',
      line: 1,
      column: 1,
    });
  });

  it('второй U+FEFF в начале текста — ошибка', () => {
    expect(parseError('\uFEFF\uFEFFалгоритм "A":\n  процесс "x"\n')).toMatchObject({
      code: 'DSL-EXPECTED',
      line: 1,
      column: 1,
    });
  });

  it('U+FEFF в середине строки — ошибка', () => {
    expect(parseError('алгоритм "A":\n  процесс "x"\uFEFF\n')).toMatchObject({
      code: 'DSL-EXPECTED',
      line: 2,
    });
  });

  it('U+FEFF после отступа — ошибка', () => {
    expect(parseError('алгоритм "A":\n  \uFEFFпроцесс "x"\n')).toMatchObject({
      code: 'DSL-EXPECTED',
      line: 2,
      column: 3,
    });
  });
});
