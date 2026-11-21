import { describe, expect, it } from 'vitest';
import { FONT_SIZES, SIZE_STEPS, profileFor } from '../src/geometry/profile';
import {
  anchors,
  extraPaths,
  fmtNum,
  innerSpan,
  outlinePath,
  symbolSize,
} from '../src/geometry/shapes';
import type { PlacedSymbol, SymbolKind } from '../src/geometry/types';

const ALL_KINDS: SymbolKind[] = [
  'terminator',
  'process',
  'predefined',
  'data',
  'decision',
  'preparation',
  'loop-open',
  'loop-close',
  'connector',
  'comment',
];

function sym(kind: SymbolKind, x: number, y: number, w: number, h: number): PlacedSymbol {
  return { id: `${kind}-test`, kind, x, y, w, h, textLines: [], fontSize: 3.5 };
}

describe('profileFor (6)', () => {
  const p = profileFor(15);

  it('константы выражены через a', () => {
    expect(p.a).toBe(15);
    expect(p.b).toBe(22.5);
    expect(profileFor(20).b).toBe(30);
    expect(profileFor(20).vGap).toBe(10);
    expect(p.terminatorH).toBe(7.5);
    expect(p.connectorD).toBe(7.5);
    expect(p.predefinedInset).toBe(2.25);
    expect(p.dataSkew).toBe(3.75);
    expect(p.preparationInset).toBe(3.75);
    expect(p.loopCut).toBe(3.75);
    expect(p.vGap).toBe(7.5);
    expect(p.hGap).toBe(7.5);
    expect(p.hStub).toBe(7.5);
    expect(p.mergeOffset).toBe(3.75);
    expect(p.commentMaxTextWidth).toBe(45);
  });

  it('фиксированные величины не зависят от a', () => {
    expect(p.lineWidth).toBe(0.5);
    expect(p.thinLineWidth).toBe(0.25);
    expect(p.dash).toEqual([3, 1.5]);
    expect(p.arrowLength).toBe(3);
    expect(p.arrowHalfWidth).toBe(1);
    expect(p.pad).toBe(1);
    expect(p.lineStep).toBe(1.7);
    expect(p.commentBracket).toBe(2);
  });

  it('списки размеров', () => {
    expect(SIZE_STEPS).toEqual([15, 20]);
    expect(FONT_SIZES).toEqual([3.5, 2.5]);
  });
});

describe('symbolSize (6)', () => {
  const p = profileFor(15);

  it.each<[Exclude<SymbolKind, 'comment'>, number, number]>([
    ['process', 22.5, 15],
    ['predefined', 22.5, 15],
    ['data', 22.5, 15],
    ['decision', 22.5, 15],
    ['preparation', 22.5, 15],
    ['loop-open', 22.5, 15],
    ['loop-close', 22.5, 15],
    ['terminator', 22.5, 7.5],
    ['connector', 7.5, 7.5],
  ])('%s: w × h = %d × %d', (kind, w, h) => {
    expect(symbolSize(kind, p)).toEqual({ w, h });
  });
});

describe('anchors (6)', () => {
  it('точки подключения символа с габаритом (10, 20, 22.5, 15)', () => {
    expect(anchors({ x: 10, y: 20, w: 22.5, h: 15 })).toEqual({
      top: { x: 21.25, y: 20 },
      bottom: { x: 21.25, y: 35 },
      left: { x: 10, y: 27.5 },
      right: { x: 32.5, y: 27.5 },
    });
  });

  it.each(ALL_KINDS)('для kind %s возвращает четыре точки', (kind) => {
    const s = sym(kind, 0, 0, 10, 4);
    const a = anchors(s);
    expect(a.top).toEqual({ x: 5, y: 0 });
    expect(a.bottom).toEqual({ x: 5, y: 4 });
    expect(a.left).toEqual({ x: 0, y: 2 });
    expect(a.right).toEqual({ x: 10, y: 2 });
  });

  it('данные с профилем: боковые точки на наклонных сторонах (dataSkew/2 внутрь)', () => {
    const p = profileFor(15);
    // skew = 3.75: левая (10 + 1.875, 27.5), правая (32.5 − 1.875, 27.5).
    expect(anchors({ x: 10, y: 20, w: 22.5, h: 15, kind: 'data' }, p)).toEqual({
      top: { x: 21.25, y: 20 },
      bottom: { x: 21.25, y: 35 },
      left: { x: 11.875, y: 27.5 },
      right: { x: 30.625, y: 27.5 },
    });
  });

  it('данные без профиля — по габариту (совместимость)', () => {
    expect(anchors({ x: 10, y: 20, w: 22.5, h: 15, kind: 'data' })).toEqual({
      top: { x: 21.25, y: 20 },
      bottom: { x: 21.25, y: 35 },
      left: { x: 10, y: 27.5 },
      right: { x: 32.5, y: 27.5 },
    });
  });

  it('у остальных фигур профиль не меняет точки', () => {
    const p = profileFor(15);
    expect(anchors({ x: 10, y: 20, w: 22.5, h: 15, kind: 'process' }, p)).toEqual(
      anchors({ x: 10, y: 20, w: 22.5, h: 15 }),
    );
  });
});

describe('outlinePath (6)', () => {
  const p = profileFor(15);
  // Символ размера b × a в точке (10, 20).
  const at = (kind: SymbolKind, w = 22.5, h = 15) => outlinePath(sym(kind, 10, 20, w, h), p);

  it('process: прямоугольник по часовой стрелке от левого верхнего угла', () => {
    expect(at('process')).toBe('M 10 20 L 32.5 20 L 32.5 35 L 10 35 Z');
  });

  it('decision: ромб по серединам сторон', () => {
    expect(at('decision')).toBe('M 21.25 20 L 32.5 27.5 L 21.25 35 L 10 27.5 Z');
  });

  it('preparation: шестиугольник со срезом 0.25a', () => {
    expect(at('preparation')).toBe(
      'M 13.75 20 L 28.75 20 L 32.5 27.5 L 28.75 35 L 13.75 35 L 10 27.5 Z',
    );
  });

  it('comment: незамкнутая скобка «[» (без Z)', () => {
    expect(at('comment', 20, 10)).toBe('M 12 20 L 10 20 L 10 30 L 12 30');
  });

  it('predefined: тот же прямоугольник', () => {
    expect(at('predefined')).toBe('M 10 20 L 32.5 20 L 32.5 35 L 10 35 Z');
  });

  it('data: верхняя сторона смещена вправо на 0.25a', () => {
    expect(at('data')).toBe('M 13.75 20 L 32.5 20 L 28.75 35 L 10 35 Z');
  });

  it('loop-open: верхние углы срезаны на loopCut', () => {
    expect(at('loop-open')).toBe(
      'M 13.75 20 L 28.75 20 L 32.5 23.75 L 32.5 35 L 10 35 L 10 23.75 Z',
    );
  });

  it('loop-close: нижние углы срезаны на loopCut', () => {
    expect(at('loop-close')).toBe(
      'M 10 20 L 32.5 20 L 32.5 31.25 L 28.75 35 L 13.75 35 L 10 31.25 Z',
    );
  });

  it('terminator: прямоугольник со скруглёнными торцами радиуса h/2', () => {
    expect(at('terminator', 22.5, 7.5)).toBe(
      'M 13.75 20 L 28.75 20 A 3.75 3.75 0 0 1 28.75 27.5 L 13.75 27.5 A 3.75 3.75 0 0 1 13.75 20 Z',
    );
  });

  it('connector: окружность, вписанная в габарит', () => {
    expect(at('connector', 7.5, 7.5)).toBe(
      'M 10 23.75 A 3.75 3.75 0 0 1 17.5 23.75 A 3.75 3.75 0 0 1 10 23.75 Z',
    );
  });

  it.each(ALL_KINDS)('для kind %s путь начинается с M и не содержит NaN', (kind) => {
    const d = at(kind, 22.5, kind === 'terminator' ? 7.5 : 15);
    expect(d.startsWith('M ')).toBe(true);
    expect(d).not.toContain('NaN');
  });

  it('незамкнутые контуры — только комментарий', () => {
    for (const kind of ALL_KINDS) {
      const closed = at(kind, 22.5, 15).endsWith(' Z');
      expect(closed).toBe(kind !== 'comment');
    }
  });
});

describe('extraPaths (6)', () => {
  const p = profileFor(15);

  it('predefined: две вертикали на расстоянии 0.1b от боковых сторон', () => {
    expect(extraPaths(sym('predefined', 10, 20, 22.5, 15), p)).toEqual([
      'M 12.25 20 L 12.25 35',
      'M 30.25 20 L 30.25 35',
    ]);
  });

  it.each(ALL_KINDS.filter((k) => k !== 'predefined'))('%s: дополнительных линий нет', (kind) => {
    expect(extraPaths(sym(kind, 10, 20, 22.5, 15), p)).toEqual([]);
  });
});

describe('innerSpan (6)', () => {
  const p = profileFor(15);

  it('ромб: w(1 − 2|yRel|/h) − 2pad', () => {
    expect(innerSpan('decision', 22.5, 15, 0, p)).toBe(20.5);
    expect(innerSpan('decision', 22.5, 15, 3.75, p)).toBe(9.25);
    expect(innerSpan('decision', 22.5, 15, -3.75, p)).toBe(9.25);
  });

  it('process: w − 2pad', () => {
    expect(innerSpan('process', 22.5, 15, 0, p)).toBe(20.5);
  });

  it('predefined и comment', () => {
    expect(innerSpan('predefined', 22.5, 15, 0, p)).toBe(16);
    expect(innerSpan('comment', 20, 10, 0, p)).toBe(16);
  });

  it('терминатор: окружность радиуса h/2 на торцах', () => {
    // a = 15: h = 7.5, r = 3.75. На краю полосы |yRel| = 1.75: 22.5 − 2·(3.75 − √(3.75² − 1.75²)) − 2.
    expect(innerSpan('terminator', 22.5, 7.5, 1.75, p)).toBeCloseTo(19.633, 3);
    expect(innerSpan('terminator', 22.5, 7.5, 0, p)).toBe(20.5);
    // На высоте торца (|yRel| ≥ r) текста нет.
    expect(innerSpan('terminator', 22.5, 7.5, 3.75, p)).toBe(0);
  });

  it('данные: ближняя наклонная сторона смещает край на dataSkew·|yRel|/h', () => {
    // 22.5 − 3.75 − 2·3.75·1.75/15 − 2 = 15.875
    expect(innerSpan('data', 22.5, 15, 1.75, p)).toBeCloseTo(15.875, 10);
    expect(innerSpan('data', 22.5, 15, 0, p)).toBe(16.75);
  });

  it('подготовка: срез по |yRel|', () => {
    expect(innerSpan('preparation', 22.5, 15, 0, p)).toBe(20.5);
    // 22.5 − 7.5 − 2 = 13 на вершинах (|yRel| = h/2)
    expect(innerSpan('preparation', 22.5, 15, 7.5, p)).toBe(13);
  });

  it('граница цикла: срез loopCut по обеим осям', () => {
    expect(innerSpan('loop-open', 22.5, 15, 0, p)).toBe(20.5);
    expect(innerSpan('loop-open', 22.5, 15, 7.5, p)).toBe(13);
    // 22.5 − 2·max(0, 3.75 − (7.5 − 5)) − 2 = 18
    expect(innerSpan('loop-open', 22.5, 15, 5, p)).toBe(18);
    expect(innerSpan('loop-close', 22.5, 15, 7.5, p)).toBe(13);
  });

  it('соединитель: хорда окружности диаметра h', () => {
    expect(innerSpan('connector', 7.5, 7.5, 0, p)).toBe(5.5);
  });

  it('отрицательное значение заменяется нулём', () => {
    expect(innerSpan('process', 1, 15, 0, p)).toBe(0);
    expect(innerSpan('decision', 22.5, 15, 7.5, p)).toBe(0);
  });
});

describe('fmtNum (числа SVG)', () => {
  it.each<[number, string]>([
    [0, '0'],
    [-0, '0'],
    [-0.0001, '0'],
    [2.5, '2.5'],
    [10, '10'],
    [100, '100'],
    [-3.1, '-3.1'],
    [1.23456, '1.235'],
    [0.1 + 0.2, '0.3'],
    [1000.5, '1000.5'],
    [20.0004, '20'],
  ])('fmtNum(%s) = %s', (n, s) => {
    expect(fmtNum(n)).toBe(s);
  });
});
