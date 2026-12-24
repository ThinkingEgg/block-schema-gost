import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  profileFor,
  toMath,
  gostMeasurer,
  type Block,
  type DocumentSettings,
  type Profile,
  type Scheme,
  type TextMeasurer,
} from '../src/index';
import {
  blockSymbolText,
  loopLimitTexts,
  schemeEndText,
  schemeStartText,
} from '../src/text/display';
import { t, type StringKey } from '../src/text/strings';
import { innerSpan } from '../src/geometry/shapes';
import type { SymbolKind } from '../src/geometry/types';
import {
  commentSize,
  textBlockHeight,
  wrapForced,
  wrapInShape,
  wrapToWidth,
} from '../src/text/wrap';

const RU = DEFAULT_SETTINGS;
const EN: DocumentSettings = { ...DEFAULT_SETTINGS, language: 'en' };
const ALGO: Scheme = { id: 's1', kind: 'algorithm', name: 'Main', body: [] };
const FUNC: Scheme = { id: 's2', kind: 'function', name: 'f(n)', body: [] };

describe('t (словарь подписей, 4.1)', () => {
  const cases: [StringKey, string, string][] = [
    ['start', 'Начало', 'Start'],
    ['end', 'Конец', 'End'],
    ['yes', 'да', 'yes'],
    ['no', 'нет', 'no'],
    ['otherwise', 'иначе', 'otherwise'],
    ['input', 'Ввод', 'Input'],
    ['output', 'Вывод', 'Output'],
    ['return', 'Возврат', 'Return'],
    ['loop', 'Цикл', 'Loop'],
    ['while', 'пока', 'while'],
  ];
  it.each(cases)('%s: ru и en', (key, ru, en) => {
    expect(t(key, 'ru')).toBe(ru);
    expect(t(key, 'en')).toBe(en);
  });
});

describe('toMath (нотация, 4.3)', () => {
  it('примеры из спецификации', () => {
    expect(toMath('x += 1', 'ru')).toBe('x := x + 1');
    expect(toMath('a[i] != 0 && !done', 'ru')).toBe('a[i] ≠ 0 и не done');
    expect(toMath('print("a=b")', 'ru')).toBe('print("a=b")');
    expect(toMath('i++', 'en')).toBe('i := i + 1');
    expect(toMath('x >= 0 and y', 'en')).toBe('x ≥ 0 and y');
  });

  it('шаг 1: инкремент и декремент, префиксная и постфиксная формы', () => {
    expect(toMath('i++', 'ru')).toBe('i := i + 1');
    expect(toMath('++i', 'ru')).toBe('i := i + 1');
    expect(toMath('x--', 'ru')).toBe('x := x - 1');
    expect(toMath('--x', 'ru')).toBe('x := x - 1');
    expect(toMath('a[i]++', 'ru')).toBe('a[i] := a[i] + 1');
  });

  it('шаг 1: составное присваивание для + - * / %', () => {
    expect(toMath('x += y', 'ru')).toBe('x := x + y');
    expect(toMath('x -= 2', 'ru')).toBe('x := x - 2');
    expect(toMath('x *= y', 'ru')).toBe('x := x * y');
    expect(toMath('x /= 2', 'ru')).toBe('x := x / 2');
    expect(toMath('x %= 3', 'ru')).toBe('x := x mod 3');
    expect(toMath('a[i] += 1', 'en')).toBe('a[i] := a[i] + 1');
  });

  it('шаг 1 не трогает сравнения и обычное присваивание с операцией справа', () => {
    expect(toMath('x == -1', 'ru')).toBe('x = -1');
    expect(toMath('x = y + 1', 'ru')).toBe('x := y + 1');
  });

  it('шаг 2: == → =, != → ≠, <= → ≤, >= → ≥', () => {
    expect(toMath('a == b', 'ru')).toBe('a = b');
    expect(toMath('a != b', 'ru')).toBe('a ≠ b');
    expect(toMath('a <= b', 'ru')).toBe('a ≤ b');
    expect(toMath('a >= b', 'ru')).toBe('a ≥ b');
  });

  it('шаг 2: && и || по языку', () => {
    expect(toMath('a && b', 'ru')).toBe('a и b');
    expect(toMath('a && b', 'en')).toBe('a and b');
    expect(toMath('a || b', 'ru')).toBe('a или b');
    expect(toMath('a || b', 'en')).toBe('a or b');
  });

  it('шаг 2: ! не перед = → не / not', () => {
    expect(toMath('!done', 'ru')).toBe('не done');
    expect(toMath('!done', 'en')).toBe('not done');
    expect(toMath('a != b', 'en')).toBe('a ≠ b');
  });

  it('шаг 2: одиночный = → :=, уже существующее := не меняется', () => {
    expect(toMath('x = 1', 'ru')).toBe('x := 1');
    expect(toMath('x := 1', 'ru')).toBe('x := 1');
  });

  it('шаг 2: // → div, % → mod', () => {
    expect(toMath('a // b', 'ru')).toBe('a div b');
    expect(toMath('a%b', 'en')).toBe('a mod b');
  });

  it('шаг 3: слова целиком and/or/not только для ru', () => {
    expect(toMath('a and b or not c', 'ru')).toBe('a и b или не c');
    expect(toMath('a and b or not c', 'en')).toBe('a and b or not c');
  });

  it('шаг 3: слова не заменяются внутри идентификаторов', () => {
    expect(toMath('brand or is_true', 'ru')).toBe('brand или is_true');
    expect(toMath('andy', 'ru')).toBe('andy');
  });

  it('шаг 3: True/False по языку', () => {
    expect(toMath('x == True', 'ru')).toBe('x = истина');
    expect(toMath('x == true', 'ru')).toBe('x = истина');
    expect(toMath('x == False', 'ru')).toBe('x = ложь');
    expect(toMath('x == false', 'ru')).toBe('x = ложь');
    expect(toMath('x == True', 'en')).toBe('x = true');
    expect(toMath('x == False', 'en')).toBe('x = false');
  });

  it('кавычки: подстроки в двойных и одинарных кавычках не меняются', () => {
    expect(toMath('print("a == b && c")', 'ru')).toBe('print("a == b && c")');
    expect(toMath("s = 'x != y'", 'ru')).toBe("s := 'x != y'");
    expect(toMath('s = "and or"', 'ru')).toBe('s := "and or"');
  });

  it('кавычки: пробелы внутри кавычек не схлопываются', () => {
    expect(toMath('x == "a  b"', 'ru')).toBe('x = "a  b"');
  });

  it('кавычки: экранированная кавычка не закрывает подстроку', () => {
    expect(toMath('print("a\\"b") and x', 'ru')).toBe('print("a\\"b") и x');
  });

  it('кавычки: незакрытая кавычка защищает хвост строки', () => {
    expect(toMath('say "hi and x', 'ru')).toBe('say "hi and x');
  });

  it('шаг 4: повторные пробелы схлопываются, края обрезаются', () => {
    expect(toMath('x   ==   1', 'ru')).toBe('x = 1');
    expect(toMath('   a   ', 'ru')).toBe('a');
    expect(toMath('a  and   b', 'ru')).toBe('a и b');
  });

  it('пустая строка остаётся пустой', () => {
    expect(toMath('', 'ru')).toBe('');
  });
});

describe('blockSymbolText (4.2)', () => {
  it('ввод и вывод: префикс не проходит нотацию', () => {
    expect(blockSymbolText({ kind: 'input', text: 'a, n', id: 'b1' }, RU, ALGO)).toBe('Ввод a, n');
    expect(blockSymbolText({ kind: 'input', text: 'a, n', id: 'b1' }, EN, ALGO)).toBe('Input a, n');
    expect(blockSymbolText({ kind: 'input', text: 'i++', id: 'b1' }, RU, ALGO)).toBe(
      'Ввод i := i + 1',
    );
    expect(blockSymbolText({ kind: 'output', text: 'x', id: 'b1' }, RU, ALGO)).toBe('Вывод x');
  });

  it('return с текстом в режиме line и terminator — «Возврат <текст>»', () => {
    const ret: Block = { kind: 'return', id: 'b1', text: 'x' };
    expect(blockSymbolText(ret, RU, FUNC)).toBe('Возврат x');
    expect(blockSymbolText(ret, { ...RU, returnStyle: 'terminator' }, FUNC)).toBe('Возврат x');
  });

  it('return без текста: line → null, terminator → endText схемы', () => {
    const ret: Block = { kind: 'return', id: 'b1' };
    expect(blockSymbolText(ret, RU, ALGO)).toBeNull();
    const terminator = { ...RU, returnStyle: 'terminator' as const };
    expect(blockSymbolText(ret, terminator, { ...ALGO, endText: 'Выход' })).toBe('Выход');
    expect(blockSymbolText(ret, terminator, ALGO)).toBe('Конец');
  });

  it('break и continue — null', () => {
    expect(blockSymbolText({ kind: 'break', id: 'b1' }, RU, ALGO)).toBeNull();
    expect(blockSymbolText({ kind: 'continue', id: 'b1' }, RU, ALGO)).toBeNull();
  });

  it('процесс, вызов и условия проходят нотацию; notation: code — без нотации', () => {
    expect(blockSymbolText({ kind: 'process', id: 'b1', text: 'i++' }, RU, ALGO)).toBe(
      'i := i + 1',
    );
    expect(blockSymbolText({ kind: 'call', id: 'b1', text: 'f(x)' }, RU, ALGO)).toBe('f(x)');
    expect(blockSymbolText({ kind: 'if', id: 'b1', cond: 'x != 0', then: [] }, RU, ALGO)).toBe(
      'x ≠ 0',
    );
    expect(blockSymbolText({ kind: 'switch', id: 'b1', expr: 'k', cases: [] }, RU, ALGO)).toBe('k');
    expect(
      blockSymbolText(
        { kind: 'process', id: 'b1', text: 'i++' },
        { ...RU, notation: 'code' },
        ALGO,
      ),
    ).toBe('i++');
  });

  it('одиночный заголовок есть только у for независимо от старой настройки', () => {
    const forBlock: Block = { kind: 'for', id: 'b1', header: 'i = 1, n - 1', body: [] };
    const whileBlock: Block = { kind: 'while', id: 'b1', cond: 'x > 0', body: [] };
    const doBlock: Block = { kind: 'do-while', id: 'b1', cond: 'x > 0', body: [] };
    expect(blockSymbolText(forBlock, RU, ALGO)).toBe('i := 1, n - 1');
    expect(blockSymbolText(whileBlock, RU, ALGO)).toBeNull();
    expect(blockSymbolText(doBlock, RU, ALGO)).toBeNull();
    const limit = { ...RU, loops: 'loop-limit' as const };
    expect(blockSymbolText(forBlock, limit, ALGO)).toBe('i := 1, n - 1');
    expect(blockSymbolText(whileBlock, limit, ALGO)).toBeNull();
    expect(blockSymbolText(doBlock, limit, ALGO)).toBeNull();
  });
});

describe('schemeStartText / schemeEndText', () => {
  it('начало: функция — имя, алгоритм — «Начало»', () => {
    expect(schemeStartText(FUNC, RU)).toBe('f(n)');
    expect(schemeStartText(ALGO, RU)).toBe('Начало');
    expect(schemeStartText(ALGO, EN)).toBe('Start');
  });

  it('начало: атрибут startText имеет приоритет', () => {
    expect(schemeStartText({ ...FUNC, startText: 'Вход' }, RU)).toBe('Вход');
    expect(schemeStartText({ ...ALGO, startText: 'Go' }, EN)).toBe('Go');
  });

  it('конец: endText или «Конец» / «End»', () => {
    expect(schemeEndText(ALGO, RU)).toBe('Конец');
    expect(schemeEndText(ALGO, EN)).toBe('End');
    expect(schemeEndText({ ...ALGO, endText: 'Выход' }, RU)).toBe('Выход');
  });
});

describe('loopLimitTexts (7.5)', () => {
  it('while: верх — имя и условие, низ — имя', () => {
    expect(loopLimitTexts({ kind: 'while', id: 'b1', cond: 'x > 0', body: [] }, 2, RU)).toEqual({
      open: 'Цикл 2\nпока x > 0',
      close: 'Цикл 2',
    });
  });

  it('do-while: условие уходит в низ', () => {
    expect(loopLimitTexts({ kind: 'do-while', id: 'b1', cond: 'x > 0', body: [] }, 1, RU)).toEqual({
      open: 'Цикл 1',
      close: 'Цикл 1\nпока x > 0',
    });
  });

  it('while: верх — имя и условие (с нотацией), низ — имя', () => {
    expect(loopLimitTexts({ kind: 'while', id: 'b1', cond: 'i++', body: [] }, 3, EN)).toEqual({
      open: 'Loop 3\nwhile i := i + 1',
      close: 'Loop 3',
    });
  });

  it('нотация не применяется к «пока» и «Цикл N» при notation: code', () => {
    expect(
      loopLimitTexts({ kind: 'while', id: 'b1', cond: 'x++', body: [] }, 1, {
        ...RU,
        notation: 'code',
      }),
    ).toEqual({ open: 'Цикл 1\nпока x++', close: 'Цикл 1' });
  });
});

describe('gostMeasurer (4.4)', () => {
  // При fontSize = 10 величина d = 1, значения совпадают с таблицей в единицах d.
  const unit = (ch: string): number => gostMeasurer.width(ch, 10);

  it.each<[string, number]>([
    ['А', 6],
    ['Ж', 7],
    ['Ш', 7],
    ['Щ', 7],
    ['Ы', 7],
    ['Ю', 7],
    ['Ф', 7],
    ['M', 7],
    ['W', 7],
    ['A', 6],
    ['Ё', 6],
    ['а', 5],
    ['ж', 6],
    ['ш', 6],
    ['щ', 6],
    ['ы', 6],
    ['ю', 6],
    ['ф', 6],
    ['m', 6],
    ['w', 6],
    ['ё', 5],
    ['x', 5],
    ['i', 1],
    ['l', 1],
    ['j', 1],
    ['!', 1],
    [',', 1],
    ['.', 1],
    [':', 1],
    [';', 1],
    ["'", 1],
    ['|', 1],
    ['0', 5],
    ['9', 5],
    [' ', 2],
    ['(', 4],
    ['+', 4],
    ['≠', 4],
    ['≤', 4],
    ['≥', 4],
  ])('знак %s = %d d', (ch, units) => {
    expect(unit(ch)).toBe(units);
  });

  it('примеры из спецификации (fontSize 3.5, d = 0.35)', () => {
    expect(gostMeasurer.width('аб', 3.5)).toBe(4.2);
    expect(gostMeasurer.width('Ж', 3.5)).toBe(2.45);
    expect(gostMeasurer.width('x y', 3.5)).toBe(5.6);
  });

  it('интервал 2d между знаками, без интервала после последнего; пустая строка — 0', () => {
    expect(gostMeasurer.width('', 3.5)).toBe(0);
    expect(gostMeasurer.width('a', 3.5)).toBe(1.75);
    expect(gostMeasurer.width('ii', 10)).toBe(4);
    expect(gostMeasurer.width('iii', 10)).toBe(7);
  });

  it('ширина пропорциональна размеру шрифта', () => {
    expect(gostMeasurer.width('ab', 2.5)).toBeCloseTo((5 + 5 + 2) * 0.25, 10);
  });
});

describe('textBlockHeight (4.5)', () => {
  it('высота блока: fontSize + (n − 1)·1.7·fontSize; 0 при n = 0', () => {
    expect(textBlockHeight(0, 3.5)).toBe(0);
    expect(textBlockHeight(1, 3.5)).toBe(3.5);
    expect(textBlockHeight(2, 3.5)).toBe(9.45);
    expect(textBlockHeight(3, 3.5)).toBeCloseTo(15.4, 10);
  });
});

/**
 * Проверка полос (раздел 4.5): блок помещается по высоте, и каждая строка k
 * влезает в доступную ширину на более удалённом от центра краю своей полосы.
 */
function assertFitsBands(
  lines: string[],
  kind: SymbolKind,
  w: number,
  h: number,
  fontSize: number,
): void {
  const p = profileFor(15);
  const blockH = textBlockHeight(lines.length, fontSize);
  expect(blockH).toBeLessThanOrEqual(h - 2 * p.pad);
  const top = -blockH / 2;
  const step = p.lineStep * fontSize;
  lines.forEach((line, k) => {
    const y0 = top + k * step;
    const y1 = y0 + fontSize;
    const avail = innerSpan(kind, w, h, Math.max(Math.abs(y0), Math.abs(y1)), p);
    expect(gostMeasurer.width(line, fontSize)).toBeLessThanOrEqual(avail);
  });
}

describe('wrapInShape (4.5)', () => {
  const p = profileFor(15);
  const p20 = profileFor(20);
  const TEXTS = [
    'Ввод a, n',
    'наибольший общий делитель двух чисел a и b',
    'x := x + 1 и не done очень длинный текст для переноса в фигуре',
    'f(n-1)+f(n-2)*g(x)/h(y)=z≠w≤v≥u',
    'короткий',
  ];
  // Размеры при a = 20 (b = 30): текст должен помещаться хотя бы для части комбинаций.
  const SHAPES: { kind: SymbolKind; w: number; h: number }[] = [
    { kind: 'process', w: 30, h: 20 },
    { kind: 'decision', w: 30, h: 20 },
    { kind: 'terminator', w: 30, h: 10 },
    { kind: 'data', w: 30, h: 20 },
    { kind: 'preparation', w: 30, h: 20 },
  ];

  for (const shape of SHAPES) {
    for (const text of TEXTS) {
      it(`${shape.kind}: «${text}» — если помещается, строки влезают в полосы`, () => {
        const lines = wrapInShape(text, shape.kind, shape.w, shape.h, 3.5, gostMeasurer, p20);
        // null допустим: текст не помещается в этот символ.
        if (lines === null) return;
        expect(lines.length).toBeGreaterThan(0);
        assertFitsBands(lines, shape.kind, shape.w, shape.h, 3.5);
        // Перенос не теряет знаков: убираем пробелы с обеих сторон и сравниваем.
        expect(lines.join('').replace(/ /g, '')).toBe(text.replace(/ /g, ''));
      });
    }
  }

  it('короткие тексты помещаются в одну строку', () => {
    expect(wrapInShape('короткий', 'decision', 30, 20, 3.5, gostMeasurer, p20)).toEqual([
      'короткий',
    ]);
    expect(wrapInShape('Ввод a, n', 'data', 30, 20, 3.5, gostMeasurer, p20)).toEqual(['Ввод a, n']);
    expect(wrapInShape('короткий', 'process', 30, 20, 3.5, gostMeasurer, p20)).toEqual([
      'короткий',
    ]);
  });

  it('длинный текст переносится по знакам из списка 4.5 на три строки', () => {
    // Доступная ширина процесса при a = 20: 28 мм; высота 20 мм даёт до трёх строк.
    expect(
      wrapInShape('f(n-1)+f(n-2)*g(x)/h(y)=z≠w≤v≥u', 'process', 30, 20, 3.5, gostMeasurer, p20),
    ).toEqual(['f(n-1)+f(n-', '2)*g(x)/h(', 'y)=z≠w≤v≥u']);
  });

  it('терминатор при a = 20: полуокружные торцы оставляют место для «короткий»', () => {
    // h = 10, r = 5: на краю полосы |yRel| = 1.75 доступно ≈ 27.37 мм; «короткий» ≈ 18.9 мм.
    expect(wrapInShape('короткий', 'terminator', 30, 10, 3.5, gostMeasurer, p20)).toEqual([
      'короткий',
    ]);
  });

  it('текст, который не влезает по высоте, — null', () => {
    // h = 4.5 при pad 1 даёт 2.5 мм под текст: одна строка (3.5 мм) не входит.
    expect(wrapInShape('короткий', 'terminator', 30, 4.5, 3.5, gostMeasurer, p20)).toBeNull();
  });

  it('короткий текст в процессе a = 15 помещается в одну строку', () => {
    expect(wrapInShape('Ввод a, n', 'process', 22.5, 15, 3.5, gostMeasurer, p)).toEqual([
      'Ввод a, n',
    ]);
  });

  it('слишком длинное слово без разрывов — null', () => {
    expect(wrapInShape('a'.repeat(60), 'process', 22.5, 15, 3.5, gostMeasurer, p)).toBeNull();
  });

  it('слова переносятся жадно по пробелам, по числу полос', () => {
    // Ширина процесса 12 при p.pad = 1 даёт доступную ширину 10; одно слово ≈ 6.65.
    expect(wrapInShape('aaa bbb ccc', 'process', 12, 20, 3.5, gostMeasurer, p)).toEqual([
      'aaa',
      'bbb',
      'ccc',
    ]);
  });

  it('длинное слово разрывается после знака из списка, строки сбалансированы', () => {
    // Доступная ширина 18 мм, слово ≈ 18.2 мм. Вариант «f(x)+g(» / «x)» даёт максимум ≈ 0.84;
    // «f(x)+» / «g(x)» — ≈ 0.62, это и выбирается.
    expect(wrapInShape('f(x)+g(x)', 'process', 20, 15, 3.5, gostMeasurer, p)).toEqual([
      'f(x)+',
      'g(x)',
    ]);
  });

  it('явный \\n всегда даёт разрыв строки', () => {
    expect(wrapInShape('a\nb', 'process', 22.5, 15, 3.5, gostMeasurer, p)).toEqual(['a', 'b']);
    expect(wrapInShape('ab\ncd', 'process', 22.5, 15, 3.5, gostMeasurer, p)).toEqual(['ab', 'cd']);
  });

  it('текст не помещается по высоте — null', () => {
    // h = 3 при pad 1 даёт 1 мм под текст: даже одна строка (3.5 мм) не входит.
    expect(wrapInShape('a', 'process', 22.5, 3, 3.5, gostMeasurer, p)).toBeNull();
  });

  it('пустой текст — пустой список строк', () => {
    expect(wrapInShape('', 'process', 22.5, 15, 3.5, gostMeasurer, p)).toEqual([]);
  });
});

const FS = 3.5;
/** Измеритель «1 знак = 1 единица»: делает ничьи в минимаксе предсказуемыми. */
const LENGTH: TextMeasurer = { width: (text) => text.length };

/** Ширины полос для n строк: та же формула, что в wrap.ts (раздел 4.5). */
function bandsFor(kind: SymbolKind, w: number, h: number, n: number, p: Profile): number[] {
  const top = -textBlockHeight(n, FS) / 2;
  const step = p.lineStep * FS;
  const widths: number[] = [];
  for (let k = 0; k < n; k++) {
    const y0 = top + k * step;
    const y1 = y0 + FS;
    widths.push(innerSpan(kind, w, h, Math.max(Math.abs(y0), Math.abs(y1)), p));
  }
  return widths;
}

/** Максимум отношений ширина / полоса; Infinity, если строка не влезает или строк не столько же. */
function maxRatio(lines: string[], widths: number[], m: TextMeasurer): number {
  if (lines.length !== widths.length) return Infinity;
  let max = 0;
  for (let i = 0; i < lines.length; i++) {
    const w = m.width(lines[i], FS);
    if (w > widths[i]) return Infinity;
    if (w > 0) max = Math.max(max, w / widths[i]);
  }
  return max;
}

function combinations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const [head, ...tail] = items;
  return [...combinations(tail, k - 1).map((rest) => [head, ...rest]), ...combinations(tail, k)];
}

/** Перебор всех разбиений по пробелам на ровно widths.length строк: оракул для DP. */
function bruteBalanced(
  text: string,
  widths: number[],
  m: TextMeasurer,
): { max: number; lines: string[] } | null {
  const spaces: number[] = [];
  for (let i = 0; i < text.length; i++) if (text[i] === ' ') spaces.push(i);
  let best: { max: number; lines: string[] } | null = null;
  for (const cuts of combinations(spaces, widths.length - 1)) {
    const lines: string[] = [];
    let start = 0;
    for (const c of cuts) {
      lines.push(text.slice(start, c));
      start = c + 1;
    }
    lines.push(text.slice(start));
    const max = maxRatio(lines, widths, m);
    if (max < Infinity && (best === null || max < best.max)) best = { max, lines };
  }
  return best;
}

/**
 * Результат — минимальное число строк, при котором перебор находит разбиение, и оптимальный
 * максимум отношений среди всех разбиений на эти строки.
 */
function expectBalancedOptimal(
  text: string,
  kind: SymbolKind,
  w: number,
  h: number,
  p: Profile,
  lines: string[] | null,
): void {
  expect(lines).not.toBeNull();
  const result = lines ?? [];
  let n = 1;
  let brute = bruteBalanced(text, bandsFor(kind, w, h, n, p), gostMeasurer);
  while (brute === null && n < 20) {
    n++;
    brute = bruteBalanced(text, bandsFor(kind, w, h, n, p), gostMeasurer);
  }
  if (brute === null) throw new Error('перебор не нашёл разбиения');
  expect(result.length).toBe(n);
  expect(maxRatio(result, bandsFor(kind, w, h, n, p), gostMeasurer)).toBeCloseTo(brute.max, 12);
}

describe('wrapInShape: сбалансированный перенос (6)', () => {
  it('i := 1, n - 1 в подготовке a = 15: одна строка не влезает, висячей «1» нет', () => {
    // Текст ≈ 21.0 мм. В центре доступно 20.5 мм, на краю полосы одной строки — 18.75 мм.
    const p = profileFor(15);
    const lines = wrapInShape('i := 1, n - 1', 'preparation', 22.5, 15, FS, gostMeasurer, p);
    expect(lines).toEqual(['i := 1,', 'n - 1']);
    expect(lines?.at(-1)).not.toBe('1');
    expectBalancedOptimal('i := 1, n - 1', 'preparation', 22.5, 15, p, lines);
  });

  it('условие в ромбе a = 20 требует двух строк и делится поровну', () => {
    // Одна строка — 26.6 мм > 22.75 мм на краю полосы. Две полосы по ≈ 13.8 мм.
    const p = profileFor(20);
    const lines = wrapInShape('x > 0 и y < 10', 'decision', 30, 20, FS, gostMeasurer, p);
    expect(lines).toEqual(['x > 0 и', 'y < 10']);
    expectBalancedOptimal('x > 0 и y < 10', 'decision', 30, 20, p, lines);
  });

  it('процесс a = 20: три строки, в отличие от жадного «если x равно» / «делим»', () => {
    const p = profileFor(20);
    const text = 'если x равно нулю то делим';
    const lines = wrapInShape(text, 'process', 30, 20, FS, gostMeasurer, p);
    expect(lines).toEqual(['если x', 'равно нулю', 'то делим']);
    expectBalancedOptimal(text, 'process', 30, 20, p, lines);
  });

  it('при равном максимуме строка не заканчивается одиночным оператором', () => {
    // Доступно 5 знаков (w = 7, pad 1). «aa -» / «bb» и «aa» / «- bb» дают максимум 4/5;
    // второй вариант не заканчивается оператором и не начинает строку коротким токеном.
    expect(wrapInShape('aa - bb', 'process', 7, 12, FS, LENGTH, profileFor(15))).toEqual([
      'aa',
      '- bb',
    ]);
  });

  it('оператор в конце строки допустим, если без него максимум больше', () => {
    // «a +» / «bb»: максимум 3/5. «a» / «+ bb»: 4/5. Минимаксный вариант выбирается первым.
    expect(wrapInShape('a + bb', 'process', 7, 12, FS, LENGTH, profileFor(15))).toEqual([
      'a +',
      'bb',
    ]);
  });
});

describe('wrapForced: слово, которое не влезает целиком, разрывается по символам', () => {
  it('f(x)+g(x) при ширине 10 мм: разрыв не по операторам', () => {
    // Сбалансированный перенос не находит разбиения (высота 8 мм — одна строка), переход к forced.
    const p = profileFor(15);
    expect(wrapInShape('f(x)+g(x)', 'process', 12, 8, FS, gostMeasurer, p)).toBeNull();
    expect(wrapForced('f(x)+g(x)', 'process', 12, 8, FS, gostMeasurer, p)).toEqual([
      'f(x)',
      '+g(x',
      ')',
    ]);
  });
});

describe('wrapForced и wrapToWidth', () => {
  const p = profileFor(15);

  it('wrapForced: сначала wrapInShape, при неудаче — разрыв по символам', () => {
    const text = 'a'.repeat(60);
    const lines = wrapForced(text, 'process', 22.5, 15, 3.5, gostMeasurer, p);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(text);
    for (const line of lines) {
      expect(gostMeasurer.width(line, 3.5)).toBeLessThanOrEqual(
        innerSpan('process', 22.5, 15, 0, p),
      );
    }
  });

  it('wrapForced возвращает строки, даже если они не помещаются по высоте', () => {
    const text = 'одна очень длинная фраза которая не влезает в маленький символ совсем';
    const lines = wrapForced(text, 'decision', 15, 8, 3.5, gostMeasurer, p);
    expect(lines.length).toBeGreaterThan(2);
  });

  it('wrapForced: явные переносы сохраняются', () => {
    expect(wrapForced('a\nb', 'process', 22.5, 15, 3.5, gostMeasurer, p)).toEqual(['a', 'b']);
  });

  it('wrapToWidth никогда не возвращает null и разрывает слово по символам', () => {
    const lines = wrapToWidth('a'.repeat(30), 10, 3.5, gostMeasurer);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe('a'.repeat(30));
  });

  it('wrapToWidth переносит по словам', () => {
    expect(wrapToWidth('aaa bbb ccc', 10, 3.5, gostMeasurer)).toEqual(['aaa', 'bbb', 'ccc']);
    expect(wrapToWidth('', 10, 3.5, gostMeasurer)).toEqual([]);
  });
});

describe('commentSize (6)', () => {
  it('w = bracket + pad + max ширины строк, h = высота текста + 2', () => {
    const p = profileFor(15);
    const size = commentSize(['abc', 'a'], 3.5, gostMeasurer, p);
    expect(size.w).toBeCloseTo(2 + 1 + gostMeasurer.width('abc', 3.5), 10);
    expect(size.h).toBeCloseTo(textBlockHeight(2, 3.5) + 2, 10);
  });
});
