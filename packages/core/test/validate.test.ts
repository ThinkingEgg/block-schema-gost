import { describe, expect, it } from 'vitest';
import { parse } from '../src/index';

function codes(text: string): string[] {
  const result = parse(text);
  return result.diagnostics.map((d) => d.code);
}

describe('MODEL-JUMP-OUTSIDE', () => {
  it('break вне цикла и switch', () => {
    expect(codes('алгоритм "A":\n  прервать\n')).toEqual(['MODEL-JUMP-OUTSIDE']);
  });

  it('continue внутри switch без цикла', () => {
    expect(codes('алгоритм "A":\n  выбор "k":\n    вариант "1":\n      продолжить\n')).toEqual([
      'MODEL-JUMP-OUTSIDE',
    ]);
  });

  it('continue вне цикла', () => {
    expect(codes('алгоритм "A":\n  продолжить\n')).toEqual(['MODEL-JUMP-OUTSIDE']);
  });

  it('break внутри switch внутри цикла допустим, continue в switch внутри цикла тоже', () => {
    expect(
      codes(
        'алгоритм "A":\n  пока "x":\n    выбор "k":\n      вариант "1":\n        прервать\n      иначе:\n        продолжить\n',
      ),
    ).toEqual([]);
  });
});

describe('MODEL-UNREACHABLE', () => {
  it('блок после return недостижим, blockId — недостижимого блока', () => {
    const result = parse('алгоритм "A":\n  вернуть\n  процесс "x"\n');
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'MODEL-UNREACHABLE',
        blockId: 'b2',
      }),
    ]);
  });

  it('terminates: if с else, обе ветки завершаются — следующий блок недостижим', () => {
    expect(
      codes('алгоритм "A":\n  если "c":\n    вернуть\n  иначе:\n    вернуть\n  процесс "x"\n'),
    ).toEqual(['MODEL-UNREACHABLE']);
  });

  it('terminates: if без else — не завершает', () => {
    expect(codes('алгоритм "A":\n  если "c":\n    вернуть\n  процесс "x"\n')).toEqual([]);
  });

  it('terminates: if с else, одна ветка не завершается — не завершает', () => {
    expect(
      codes('алгоритм "A":\n  если "c":\n    вернуть\n  иначе:\n    процесс "y"\n  процесс "x"\n'),
    ).toEqual([]);
  });

  it('terminates: switch с default, все колонки завершаются — следующий блок недостижим', () => {
    expect(
      codes(
        'алгоритм "A":\n  выбор "k":\n    вариант "1":\n      вернуть\n    иначе:\n      вернуть\n  процесс "x"\n',
      ),
    ).toEqual(['MODEL-UNREACHABLE']);
  });

  it('terminates: switch с завершающим break — не завершает', () => {
    expect(
      codes(
        'алгоритм "A":\n  выбор "k":\n    вариант "1":\n      процесс "a"\n      прервать\n    иначе:\n      процесс "b"\n  процесс "x"\n',
      ),
    ).toEqual([]);
  });

  it('terminates: switch с break внутри if в колонке — не завершает', () => {
    expect(
      codes(
        'алгоритм "A":\n  выбор "k":\n    вариант "1":\n      если "c":\n        прервать\n      иначе:\n        вернуть\n    иначе:\n      вернуть\n  процесс "x"\n',
      ),
    ).toEqual([]);
  });

  it('terminates: switch с fallthrough в завершающую колонку — завершает', () => {
    expect(
      codes(
        'алгоритм "A":\n  выбор "k":\n    вариант "1" [далее]:\n      вернуть\n    иначе:\n      вернуть\n  процесс "x"\n',
      ),
    ).toEqual(['MODEL-UNREACHABLE']);
  });

  it('terminates: switch без default — не завершает', () => {
    expect(
      codes('алгоритм "A":\n  выбор "k":\n    вариант "1":\n      вернуть\n  процесс "x"\n'),
    ).toEqual([]);
  });

  it('terminates: цикл не завершает', () => {
    expect(
      codes('алгоритм "A":\n  пока "x":\n    если "c":\n      вернуть\n  процесс "y"\n'),
    ).toEqual([]);
  });
});

describe('switch: fallthrough и завершаемость', () => {
  it('тело цикла — switch с [далее] в вернуть: MODEL-LOOP-NO-REPEAT', () => {
    expect(
      codes(
        'алгоритм "A":\n  делать пока "c":\n    выбор "k":\n      вариант "1" [далее]:\n        вернуть "1"\n      иначе:\n        вернуть "2"\n',
      ),
    ).toEqual(['MODEL-LOOP-NO-REPEAT']);
  });

  it('[далее] с незавершающим телом: следующая колонка и default завершаются — switch завершается', () => {
    expect(
      codes(
        'алгоритм "A":\n  выбор "k":\n    вариант "1" [далее]:\n      процесс "a"\n    вариант "2":\n      вернуть "2"\n    иначе:\n      вернуть "3"\n  процесс "x"\n',
      ),
    ).toEqual(['MODEL-UNREACHABLE']);
  });

  it('последний вариант с [далее] и незавершающим телом, default завершается — switch завершается', () => {
    expect(
      codes(
        'алгоритм "A":\n  выбор "k":\n    вариант "1":\n      вернуть "1"\n    вариант "2" [далее]:\n      процесс "b"\n    иначе:\n      вернуть "3"\n  процесс "x"\n',
      ),
    ).toEqual(['MODEL-UNREACHABLE']);
  });

  it('[далее] в завершающую колонку, следующая колонка не завершается без [далее] — switch не завершается', () => {
    expect(
      codes(
        'алгоритм "A":\n  выбор "k":\n    вариант "1" [далее]:\n      вернуть "1"\n    вариант "2":\n      процесс "b"\n    иначе:\n      вернуть "3"\n  процесс "x"\n',
      ),
    ).toEqual([]);
  });

  it('[далее] перед незавершающим default — switch не завершается', () => {
    expect(
      codes(
        'алгоритм "A":\n  выбор "k":\n    вариант "1" [далее]:\n      вернуть "1"\n    иначе:\n      процесс "y"\n  процесс "x"\n',
      ),
    ).toEqual([]);
  });

  it('break в колонке с [далее] — switch не завершается', () => {
    expect(
      codes(
        'алгоритм "A":\n  выбор "k":\n    вариант "1" [далее]:\n      прервать\n    вариант "2":\n      вернуть "2"\n    иначе:\n      вернуть "3"\n  процесс "x"\n',
      ),
    ).toEqual([]);
  });
});

describe('MODEL-COMMENT-UNSUPPORTED', () => {
  it('комментарий у if', () => {
    expect(codes('алгоритм "A":\n  если "c" [комментарий "x"]:\n    процесс "y"\n')).toEqual([
      'MODEL-COMMENT-UNSUPPORTED',
    ]);
  });

  it('комментарий у break', () => {
    expect(
      codes('алгоритм "A":\n  пока "c":\n    если "d":\n      прервать [комментарий "x"]\n'),
    ).toEqual(['MODEL-COMMENT-UNSUPPORTED']);
  });

  it('комментарий у return без текста при line-режиме', () => {
    expect(codes('алгоритм "A":\n  вернуть [комментарий "x"]\n')).toEqual([
      'MODEL-COMMENT-UNSUPPORTED',
    ]);
  });

  it('комментарий у return с текстом допустим', () => {
    expect(codes('алгоритм "A":\n  вернуть "1" [комментарий "x"]\n')).toEqual([]);
  });

  it('комментарий у return без текста допустим в режиме terminator', () => {
    expect(
      codes('настройки:\n  возврат: терминатор\nалгоритм "A":\n  вернуть [комментарий "x"]\n'),
    ).toEqual([]);
  });

  it('комментарий у процесса, ввода, вывода и вызова допустим', () => {
    expect(
      codes(
        'алгоритм "A":\n  процесс "a" [комментарий "1"]\n  ввод "b" [комментарий "2"]\n  вывод "c" [комментарий "3"]\n  вызов "d" [комментарий "4"]\n',
      ),
    ).toEqual([]);
  });
});

describe('MODEL-LOOP-NO-REPEAT', () => {
  it('пока: тело завершается break и не содержит continue', () => {
    const result = parse('алгоритм "A":\n  пока "x":\n    прервать\n');
    expect(result).not.toHaveProperty('document');
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'MODEL-LOOP-NO-REPEAT',
        blockId: 'b1',
        message: expect.stringContaining('продолжить'),
      }),
    ]);
  });

  it('пока: тело завершается return', () => {
    expect(codes('алгоритм "A":\n  пока "x":\n    процесс "a"\n    вернуть\n')).toEqual([
      'MODEL-LOOP-NO-REPEAT',
    ]);
  });

  it('пока: continue внутри if в теле — допустимо', () => {
    expect(
      codes('алгоритм "A":\n  пока "x":\n    если "c":\n      продолжить\n    прервать\n'),
    ).toEqual([]);
  });

  it('пока: continue в одной ветке if-else — допустимо', () => {
    expect(
      codes(
        'алгоритм "A":\n  пока "x":\n    если "c":\n      продолжить\n    иначе:\n      вернуть\n',
      ),
    ).toEqual([]);
  });

  it('для: continue прямо в теле — допустимо', () => {
    expect(codes('алгоритм "A":\n  для "i":\n    процесс "a"\n    продолжить\n')).toEqual([]);
  });

  it('делать пока: тело завершается break и не содержит continue', () => {
    expect(codes('алгоритм "A":\n  делать пока "x":\n    прервать\n')).toEqual([
      'MODEL-LOOP-NO-REPEAT',
    ]);
  });

  it('вложенный цикл: ошибка только у внешнего, continue внутреннего его не спасает', () => {
    const result = parse(
      'алгоритм "A":\n  пока "x":\n    пока "y":\n      продолжить\n    прервать\n',
    );
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'MODEL-LOOP-NO-REPEAT', blockId: 'b1' }),
    ]);
  });

  it('continue в обеих колонках switch внутри цикла — допустимо', () => {
    expect(
      codes(
        'алгоритм "A":\n  пока "x":\n    выбор "k":\n      вариант "1":\n        продолжить\n      иначе:\n        продолжить\n',
      ),
    ).toEqual([]);
  });

  it('тело не завершается — ошибки нет', () => {
    expect(codes('алгоритм "A":\n  пока "x":\n    процесс "a"\n')).toEqual([]);
    expect(codes('алгоритм "A":\n  пока "x":\n    если "c":\n      вернуть\n')).toEqual([]);
  });
});

describe('MODEL-EMPTY-TEXT', () => {
  it('пустой текст процесса', () => {
    expect(codes('алгоритм "A":\n  процесс ""\n')).toEqual(['MODEL-EMPTY-TEXT']);
  });

  it('пустое условие if', () => {
    expect(codes('алгоритм "A":\n  если "":\n    процесс "x"\n')).toEqual(['MODEL-EMPTY-TEXT']);
  });

  it('пустое значение варианта', () => {
    expect(codes('алгоритм "A":\n  выбор "k":\n    вариант "":\n      процесс "x"\n')).toEqual([
      'MODEL-EMPTY-TEXT',
    ]);
  });
});
