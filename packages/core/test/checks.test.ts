import { describe, expect, it } from 'vitest';
import {
  RULES,
  checkLayout,
  gostMeasurer,
  profileFor,
  type Diagnostic,
  type Layout,
  type PlacedSymbol,
  type Polyline,
  type TextLabel,
} from '../src/index';

const RULE = {
  size: 'GOST-4.1.3-SIZE',
  ortho: 'GOST-4.2-ORTHO',
  lineEndpoints: 'GOST-LINE-ENDPOINTS',
  flowConnected: 'GOST-FLOW-CONNECTED',
  arrow: 'GOST-4.2.1-ARROW',
  cross: 'GOST-4.2.2-CROSS',
  symbolOverlap: 'GOST-SYMBOL-OVERLAP',
  lineThrough: 'GOST-LINE-THROUGH-SYMBOL',
  merge: 'GOST-4.2.3-MERGE',
  labels: 'GOST-4.3.1-LABELS',
  labelOverlap: 'GOST-LABEL-OVERLAP',
  connectors: 'GOST-3.4.1-CONNECTORS',
  start: 'GOST-3.4.2-START',
  textFit: 'GOST-TEXT-FIT',
} as const;

function codesOf(diagnostics: Diagnostic[]): string[] {
  return diagnostics.map((d) => d.code);
}

function diagnosticsWith(layout: Layout, code: string): Diagnostic[] {
  return checkLayout(layout).filter((d) => d.code === code);
}

function symbol(layout: Layout, id: string): PlacedSymbol {
  const found = layout.symbols.find((s) => s.id === id);
  if (found === undefined) throw new Error(`нет символа ${id}`);
  return found;
}

function polyline(layout: Layout, id: string): Polyline {
  const found = layout.lines.find((l) => l.id === id);
  if (found === undefined) throw new Error(`нет линии ${id}`);
  return found;
}

function line(
  id: string,
  points: [number, number][],
  options: Partial<Omit<Polyline, 'id' | 'points'>> = {},
): Polyline {
  return {
    id,
    points: points.map(([x, y]) => ({ x, y })),
    arrow: false,
    role: 'flow',
    startsOn: 'free',
    endsOn: 'free',
    ...options,
  };
}

/** Раскладка только из линий (для проверок пересечений). */
function linesOnly(lines: Polyline[]): Layout {
  return {
    schemeId: 's1',
    a: 15,
    b: 22.5,
    fontSize: 3.5,
    width: 100,
    height: 100,
    symbols: [],
    lines,
    labels: [],
    diagnostics: [],
    slots: [],
  };
}

/**
 * Валидная раскладка: «Начало» → процесс → ромб с двумя ветками, сходящимися ниже → «Конец».
 * Координаты вычислены из профиля размеров a = 15 (раздел 6, 7.3).
 */
function validLayout(): Layout {
  const p = profileFor(15);
  const { a, b, vGap, mergeOffset, terminatorH, hStub } = p;
  const cx = 40;
  const half = b / 2;
  const xL = cx - (half + hStub); // левая колонка
  const xR = cx + (half + hStub); // правая колонка

  const startTop = 0;
  const procTop = startTop + terminatorH + vGap; // 15
  const decTop = procTop + a + vGap; // 37.5
  const decMid = decTop + a / 2; // 45
  const colTop = decTop + a + vGap; // 60
  const colBottom = colTop + a; // 75
  const yM = colBottom + vGap / 2; // 78.75
  const endTop = yM + 2 * mergeOffset + vGap; // 93.75

  return {
    schemeId: 's1',
    a,
    b,
    fontSize: 3.5,
    width: xR + half,
    height: endTop + terminatorH,
    symbols: [
      {
        id: 'start',
        kind: 'terminator',
        x: cx - half,
        y: startTop,
        w: b,
        h: terminatorH,
        textLines: ['Start'],
        fontSize: 3.5,
      },
      {
        id: 'sym-b1',
        blockId: 'b1',
        kind: 'process',
        x: cx - half,
        y: procTop,
        w: b,
        h: a,
        textLines: ['x := 0'],
        fontSize: 3.5,
      },
      {
        id: 'sym-b2',
        blockId: 'b2',
        kind: 'decision',
        x: cx - half,
        y: decTop,
        w: b,
        h: a,
        textLines: ['x > 0'],
        fontSize: 3.5,
        expectedExitLabels: 2,
      },
      {
        id: 'sym-b3',
        blockId: 'b3',
        kind: 'process',
        x: xL - half,
        y: colTop,
        w: b,
        h: a,
        textLines: ['y := 1'],
        fontSize: 3.5,
      },
      {
        id: 'sym-b4',
        blockId: 'b4',
        kind: 'process',
        x: xR - half,
        y: colTop,
        w: b,
        h: a,
        textLines: ['y := 2'],
        fontSize: 3.5,
      },
      {
        id: 'end',
        kind: 'terminator',
        x: cx - half,
        y: endTop,
        w: b,
        h: terminatorH,
        textLines: ['End'],
        fontSize: 3.5,
      },
    ],
    lines: [
      line(
        'l-start',
        [
          [cx, startTop + terminatorH],
          [cx, procTop],
        ],
        { startsOn: 'symbol', endsOn: 'symbol' },
      ),
      line(
        'l-a',
        [
          [cx, procTop + a],
          [cx, decTop],
        ],
        { startsOn: 'symbol', endsOn: 'symbol' },
      ),
      line(
        'l-yes',
        [
          [cx - half, decMid],
          [xL, decMid],
          [xL, colTop],
        ],
        { arrow: false, startsOn: 'symbol', endsOn: 'symbol' },
      ),
      line(
        'l-no',
        [
          [cx + half, decMid],
          [xR, decMid],
          [xR, colTop],
        ],
        { startsOn: 'symbol', endsOn: 'symbol' },
      ),
      line(
        'l-b3',
        [
          [xL, colBottom],
          [xL, yM + mergeOffset],
          [cx, yM + mergeOffset],
          [cx, yM + 2 * mergeOffset],
        ],
        { startsOn: 'symbol', endsOn: 'free' },
      ),
      line(
        'l-b4',
        [
          [xR, colBottom],
          [xR, yM + mergeOffset],
          [cx, yM + mergeOffset],
        ],
        { arrow: false, startsOn: 'symbol', endsOn: 'line' },
      ),
      line(
        'l-end',
        [
          [cx, yM + 2 * mergeOffset],
          [cx, endTop],
        ],
        { startsOn: 'free', endsOn: 'symbol' },
      ),
    ],
    labels: [
      {
        text: 'да',
        x: cx - half - 1,
        y: decMid - 0.5,
        anchor: 'end',
        fontSize: 3.5,
        forSymbolId: 'sym-b2',
        role: 'exit',
      },
      {
        text: 'нет',
        x: cx + half + 1,
        y: decMid - 0.5,
        anchor: 'start',
        fontSize: 3.5,
        forSymbolId: 'sym-b2',
        role: 'exit',
      },
    ],
    diagnostics: [],
    slots: [],
  };
}

describe('RULES', () => {
  it('14 правил в порядке раздела 9', () => {
    expect(RULES.map((r) => r.id)).toEqual([
      'GOST-4.1.3-SIZE',
      'GOST-4.2-ORTHO',
      'GOST-LINE-ENDPOINTS',
      'GOST-FLOW-CONNECTED',
      'GOST-4.2.1-ARROW',
      'GOST-4.2.2-CROSS',
      'GOST-SYMBOL-OVERLAP',
      'GOST-LINE-THROUGH-SYMBOL',
      'GOST-4.2.3-MERGE',
      'GOST-4.3.1-LABELS',
      'GOST-3.4.1-CONNECTORS',
      'GOST-3.4.2-START',
      'GOST-LABEL-OVERLAP',
      'GOST-TEXT-FIT',
    ]);
  });

  it('у каждого правила есть пункт и заголовок', () => {
    for (const rule of RULES) {
      expect(rule.clause).toMatch(/^\d+(\.\d+)*$/);
      expect(rule.title.length).toBeGreaterThan(0);
    }
  });

  it('checkLayout по умолчанию использует gostMeasurer', () => {
    const layout = validLayout();
    expect(checkLayout(layout)).toEqual(checkLayout(layout, gostMeasurer));
  });
});

describe('валидная раскладка', () => {
  it('не даёт ни одной диагностики', () => {
    expect(checkLayout(validLayout())).toEqual([]);
  });
});

describe('GOST-4.1.3-SIZE', () => {
  it('нарушено: символ шире b', () => {
    const layout = validLayout();
    symbol(layout, 'sym-b1').w = 21;
    const found = diagnosticsWith(layout, RULE.size);
    expect(found).toHaveLength(1);
    expect(found[0]?.blockId).toBe('b1');
    expect(found[0]?.severity).toBe('error');
  });

  it('нарушено: ширина b не равна 1.5·a', () => {
    const layout = validLayout();
    layout.b = 20;
    expect(codesOf(checkLayout(layout))).toContain(RULE.size);
  });

  it('соблюдено: размеры по ГОСТ', () => {
    expect(codesOf(checkLayout(validLayout()))).not.toContain(RULE.size);
  });
});

describe('GOST-4.2-ORTHO', () => {
  it('нарушено: диагональный отрезок', () => {
    const layout = linesOnly([
      line('d', [
        [0, 0],
        [5, 5],
      ]),
    ]);
    expect(codesOf(checkLayout(layout))).toContain(RULE.ortho);
  });

  it('нарушено: нулевой отрезок и линия из одной точки', () => {
    const zero = linesOnly([
      line('z', [
        [0, 0],
        [0, 0],
        [0, 5],
      ]),
    ]);
    expect(codesOf(checkLayout(zero))).toContain(RULE.ortho);
    const single = linesOnly([line('s', [[0, 0]])]);
    expect(codesOf(checkLayout(single))).toContain(RULE.ortho);
  });

  it('нарушено: соседние отрезки продолжают друг друга по одной оси (лишняя точка)', () => {
    const layout = linesOnly([
      line('c', [
        [0, 0],
        [5, 0],
        [10, 0],
      ]),
      line('v', [
        [50, 0],
        [50, 5],
        [50, 10],
      ]),
    ]);
    const found = diagnosticsWith(layout, RULE.ortho);
    expect(found).toHaveLength(2);
    expect(found.every((d) => d.message.includes('продолжение'))).toBe(true);
  });

  it('нарушено: отрезки идут назад по одной прямой (возврат)', () => {
    const layout = linesOnly([
      line('r', [
        [0, 0],
        [0, 5],
        [0, 2],
      ]),
      line('h', [
        [20, 0],
        [25, 0],
        [22, 0],
      ]),
    ]);
    const found = diagnosticsWith(layout, RULE.ortho);
    expect(found).toHaveLength(2);
    expect(found.every((d) => d.message.includes('возврат'))).toBe(true);
  });

  it('соблюдено: горизонтальные и вертикальные отрезки', () => {
    const layout = linesOnly([
      line('o', [
        [0, 0],
        [0, 5],
        [5, 5],
      ]),
    ]);
    expect(codesOf(checkLayout(layout))).not.toContain(RULE.ortho);
  });
});

describe('GOST-4.2.1-ARROW', () => {
  it('нарушено: линия справа налево без стрелки', () => {
    const layout = linesOnly([
      line('l-yes', [
        [30, 0],
        [10, 0],
      ]),
    ]);
    const found = diagnosticsWith(layout, RULE.arrow);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('l-yes');
  });

  it('соблюдено: линия вниз и вправо без стрелки', () => {
    expect(codesOf(checkLayout(validLayout()))).not.toContain(RULE.arrow);
  });

  it('соблюдено: выноска комментария исключена из проверки', () => {
    const layout = linesOnly([
      line(
        'cmt',
        [
          [30, 0],
          [10, 0],
        ],
        { role: 'comment' },
      ),
    ]);
    expect(codesOf(checkLayout(layout))).not.toContain(RULE.arrow);
  });

  it('соблюдено: поворот влево и вниз без наконечника на слиянии с вертикалью', () => {
    const layout = linesOnly([
      line('trunk', [
        [0, 0],
        [0, 20],
      ]),
      line(
        'merge',
        [
          [10, 10],
          [10, 15],
          [0, 15],
        ],
        { endsOn: 'line' },
      ),
    ]);
    const found = diagnosticsWith(layout, RULE.arrow);
    expect(found.some((d) => d.message.includes('merge'))).toBe(false);
  });

  it('нарушено: лишний наконечник на повороте вниз в слияние', () => {
    const layout = validLayout();
    polyline(layout, 'l-b4').arrow = true;
    const found = diagnosticsWith(layout, RULE.arrow);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('l-b4');
    expect(found[0]?.message).toContain('лишняя');
  });

  it('соблюдено: обратный ход цикла вверх и вправо со стрелкой', () => {
    const layout = linesOnly([
      line(
        'back',
        [
          [0, 20],
          [0, 25],
          [-10, 25],
          [-10, 5],
          [-5, 5],
        ],
        { arrow: true, endsOn: 'symbol' },
      ),
    ]);
    expect(codesOf(checkLayout(layout))).not.toContain(RULE.arrow);
  });
});

describe('GOST-4.2.2-CROSS', () => {
  it('допустимо: конец линии с endsOn "line" на чужой линии (a)', () => {
    const layout = linesOnly([
      line(
        'p',
        [
          [0, 0],
          [0, 5],
        ],
        { endsOn: 'line' },
      ),
      line('q', [
        [-5, 5],
        [5, 5],
      ]),
    ]);
    expect(codesOf(checkLayout(layout))).not.toContain(RULE.cross);
  });

  it('допустимо: конец чужой линии с endsOn "line" на этой линии (a, наоборот)', () => {
    const layout = linesOnly([
      line('p', [
        [-5, 5],
        [5, 5],
      ]),
      line(
        'q',
        [
          [0, 0],
          [0, 5],
        ],
        { endsOn: 'line' },
      ),
    ]);
    expect(codesOf(checkLayout(layout))).not.toContain(RULE.cross);
  });

  it('допустимо: начало линии с startsOn "line" на чужой линии (b)', () => {
    const layout = linesOnly([
      line(
        'p',
        [
          [0, 5],
          [0, 10],
        ],
        { startsOn: 'line' },
      ),
      line('q', [
        [-5, 5],
        [5, 5],
      ]),
    ]);
    expect(codesOf(checkLayout(layout))).not.toContain(RULE.cross);
  });

  it('допустимо: начало чужой линии с startsOn "line" на этой линии (b, наоборот)', () => {
    const layout = linesOnly([
      line('p', [
        [-5, 5],
        [5, 5],
      ]),
      line(
        'q',
        [
          [0, 5],
          [0, 10],
        ],
        { startsOn: 'line' },
      ),
    ]);
    expect(codesOf(checkLayout(layout))).not.toContain(RULE.cross);
  });

  it('допустимо: продолжение, конец одной совпадает с началом другой (c)', () => {
    const forward = linesOnly([
      line('p', [
        [0, 0],
        [0, 5],
      ]),
      line('q', [
        [0, 5],
        [5, 5],
      ]),
    ]);
    expect(codesOf(checkLayout(forward))).not.toContain(RULE.cross);
    const backward = linesOnly([
      line('p', [
        [0, 5],
        [5, 5],
      ]),
      line('q', [
        [0, 0],
        [0, 5],
      ]),
    ]);
    expect(codesOf(checkLayout(backward))).not.toContain(RULE.cross);
  });

  it('нарушено: крест «+» без слияния', () => {
    const layout = linesOnly([
      line('p', [
        [-5, 0],
        [5, 0],
      ]),
      line('q', [
        [0, -5],
        [0, 5],
      ]),
    ]);
    const found = diagnosticsWith(layout, RULE.cross);
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('error');
  });

  it('нарушено: T-образное касание без endsOn "line"', () => {
    const layout = linesOnly([
      line('p', [
        [0, 0],
        [0, 5],
      ]),
      line('q', [
        [-5, 5],
        [5, 5],
      ]),
    ]);
    expect(codesOf(checkLayout(layout))).toContain(RULE.cross);
  });

  it('нарушено: наложение на отрезке положительной длины', () => {
    const layout = linesOnly([
      line('p', [
        [0, 0],
        [10, 0],
      ]),
      line('q', [
        [5, 0],
        [15, 0],
      ]),
    ]);
    expect(codesOf(checkLayout(layout))).toContain(RULE.cross);
  });

  it('нарушено: линия пересекает саму себя', () => {
    const layout = linesOnly([
      line('self', [
        [0, 0],
        [10, 0],
        [10, 10],
        [5, 10],
        [5, -5],
      ]),
    ]);
    const found = diagnosticsWith(layout, RULE.cross);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('self');
  });

  it('касание в вершине ломаной сообщается один раз', () => {
    // Вершина (0, 5) линии p касается конца q; оба отрезка p проходят через неё.
    const layout = linesOnly([
      line('p', [
        [0, 0],
        [0, 5],
        [5, 5],
      ]),
      line('q', [
        [-5, 5],
        [0, 5],
      ]),
    ]);
    expect(diagnosticsWith(layout, RULE.cross)).toHaveLength(1);
  });
});

describe('GOST-SYMBOL-OVERLAP', () => {
  it('нарушено: символы перекрываются по обеим осям', () => {
    const layout = validLayout();
    symbol(layout, 'sym-b4').x = 25;
    expect(codesOf(checkLayout(layout))).toContain(RULE.symbolOverlap);
  });

  it('соблюдено: символы касаются ребром', () => {
    const layout = validLayout();
    symbol(layout, 'sym-b4').x = 32.5;
    expect(codesOf(checkLayout(layout))).not.toContain(RULE.symbolOverlap);
  });
});

describe('GOST-LINE-THROUGH-SYMBOL', () => {
  it('нарушено: линия проходит через внутренность символа', () => {
    const layout = validLayout();
    layout.lines.push(
      line('through', [
        [20, 22],
        [60, 22],
      ]),
    );
    const found = diagnosticsWith(layout, RULE.lineThrough);
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]?.message).toContain('sym-b1');
  });

  it('соблюдено: линии заканчиваются на границе символа', () => {
    expect(codesOf(checkLayout(validLayout()))).not.toContain(RULE.lineThrough);
  });
});

describe('GOST-4.2.3-MERGE', () => {
  it('нарушено: две линии со слиянием заканчиваются в одной точке', () => {
    const layout = validLayout();
    layout.lines.push(
      line(
        'extra',
        [
          [30, 82.5],
          [40, 82.5],
        ],
        { endsOn: 'line' },
      ),
    );
    expect(codesOf(checkLayout(layout))).toContain(RULE.merge);
  });

  it('соблюдено: слияние одно, остальные линии заканчиваются иначе', () => {
    expect(codesOf(checkLayout(validLayout()))).not.toContain(RULE.merge);
  });
});

describe('GOST-4.3.1-LABELS', () => {
  it('нарушено: у ромба не хватает подписи выхода', () => {
    const layout = validLayout();
    layout.labels = layout.labels.slice(0, 1);
    const found = diagnosticsWith(layout, RULE.labels);
    expect(found).toHaveLength(1);
    expect(found[0]?.blockId).toBe('b2');
  });

  it('нарушено: не задано число подписей выходов', () => {
    const layout = validLayout();
    delete symbol(layout, 'sym-b2').expectedExitLabels;
    expect(codesOf(checkLayout(layout))).toContain(RULE.labels);
  });

  it('соблюдено: две подписи у ромба', () => {
    expect(codesOf(checkLayout(validLayout()))).not.toContain(RULE.labels);
  });
});

describe('GOST-3.4.1-CONNECTORS', () => {
  function connector(id: string, text: string[], x: number, y: number): PlacedSymbol {
    return { id, kind: 'connector', x, y, w: 7.5, h: 7.5, textLines: text, fontSize: 3.5 };
  }

  it('соблюдено: метка встречается у двух соединителей', () => {
    const layout = validLayout();
    layout.symbols.push(
      connector('conn-1-src', ['1'], 100, 10),
      connector('conn-1-dst', ['1'], 100, 60),
    );
    expect(codesOf(checkLayout(layout))).not.toContain(RULE.connectors);
  });

  it('нарушено: метка встречается у одного соединителя', () => {
    const layout = validLayout();
    layout.symbols.push(connector('conn-2-src', ['2'], 100, 10));
    expect(codesOf(checkLayout(layout))).toContain(RULE.connectors);
  });

  it('нарушено: пустая метка соединителя', () => {
    const layout = validLayout();
    layout.symbols.push(connector('conn-3-src', [], 100, 10), connector('conn-3-dst', [], 100, 60));
    expect(codesOf(checkLayout(layout))).toContain(RULE.connectors);
  });
});

describe('GOST-3.4.2-START', () => {
  it('соблюдено: один терминатор с id start', () => {
    expect(codesOf(checkLayout(validLayout()))).not.toContain(RULE.start);
  });

  it('нарушено: нет символа start', () => {
    const layout = validLayout();
    symbol(layout, 'start').id = 'begin';
    expect(codesOf(checkLayout(layout))).toContain(RULE.start);
  });

  it('нарушено: символ start не терминатор', () => {
    const layout = validLayout();
    symbol(layout, 'start').kind = 'process';
    expect(codesOf(checkLayout(layout))).toContain(RULE.start);
  });
});

describe('GOST-TEXT-FIT', () => {
  it('нарушено по ширине: строка шире innerSpan, диагностика — предупреждение', () => {
    const layout = validLayout();
    symbol(layout, 'sym-b1').textLines = ['очень длинный текст процесса, который не помещается'];
    const found = diagnosticsWith(layout, RULE.textFit);
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('warning');
    expect(found[0]?.blockId).toBe('b1');
  });

  it('нарушено по высоте: блок из четырёх строк не входит в ромб', () => {
    const layout = validLayout();
    symbol(layout, 'sym-b2').textLines = ['x > 0', 'x > 0', 'x > 0', 'x > 0'];
    expect(codesOf(checkLayout(layout))).toContain(RULE.textFit);
  });

  it('нарушено у комментария: строка шире w − bracket − 2pad', () => {
    const layout = validLayout();
    layout.symbols.push({
      id: 'cmt-b1',
      kind: 'comment',
      x: 60,
      y: 0,
      w: 20,
      h: 8,
      textLines: ['очень длинный комментарий, который не помещается в скобку'],
      fontSize: 3.5,
    });
    expect(codesOf(checkLayout(layout))).toContain(RULE.textFit);
  });

  it('соблюдено: все тексты помещаются', () => {
    expect(codesOf(checkLayout(validLayout()))).not.toContain(RULE.textFit);
  });
});

/** Символ-прямоугольник для проверок связей; по умолчанию 22.5 × 15 (процесс). */
function box(
  id: string,
  x: number,
  y: number,
  kind: PlacedSymbol['kind'] = 'process',
  w = 22.5,
  h = 15,
): PlacedSymbol {
  return { id, kind, x, y, w, h, textLines: [], fontSize: 3.5 };
}

/** Два символа по вертикали: s1 — низ в (11.25, 15), s2 — верх в (11.25, 40). */
function twoBoxes(lines: Polyline[], extra: PlacedSymbol[] = []): Layout {
  return { ...linesOnly(lines), symbols: [box('s1', 0, 0), box('s2', 0, 40), ...extra] };
}

function endpointDiags(layout: Layout): Diagnostic[] {
  return diagnosticsWith(layout, RULE.lineEndpoints);
}

/** Диагностики GOST-FLOW-CONNECTED, относящиеся к символу с данным id. */
function flowDiags(layout: Layout, symbolId: string): Diagnostic[] {
  return diagnosticsWith(layout, RULE.flowConnected).filter((d) =>
    d.message.includes(`«${symbolId}»`),
  );
}

function connectorAt(id: string, x: number, y: number): PlacedSymbol {
  return { ...box(id, x, y, 'connector', 7.5, 7.5), textLines: ['1'] };
}

describe('GOST-LINE-ENDPOINTS', () => {
  const base: [number, number][] = [
    [11.25, 15],
    [11.25, 40],
  ];

  it('нарушено: начало startsOn "symbol" не совпадает с точкой подключения', () => {
    const layout = twoBoxes([
      line(
        'L',
        [
          [11.25, 16],
          [11.25, 40],
        ],
        { startsOn: 'symbol', endsOn: 'symbol' },
      ),
    ]);
    const found = endpointDiags(layout);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('«L»');
  });

  it('нарушено: конец endsOn "symbol" не совпадает с точкой подключения', () => {
    const layout = twoBoxes([
      line(
        'L',
        [
          [11.25, 15],
          [11.25, 39],
        ],
        { startsOn: 'symbol', endsOn: 'symbol' },
      ),
    ]);
    expect(endpointDiags(layout)).toHaveLength(1);
  });

  it('нарушено: startsOn "line", но начало не лежит на другой линии', () => {
    const layout = twoBoxes([line('L', base, { startsOn: 'line', endsOn: 'symbol' })]);
    expect(endpointDiags(layout)).toHaveLength(1);
  });

  it('нарушено: endsOn "line", но конец не лежит на другой линии', () => {
    const layout = twoBoxes([line('L', base, { startsOn: 'symbol', endsOn: 'line' })]);
    expect(endpointDiags(layout)).toHaveLength(1);
  });

  it('нарушено: endsOn "free", но свободное продолжение не начинается в этой точке', () => {
    const layout = twoBoxes([line('L', base, { startsOn: 'symbol', endsOn: 'free' })]);
    const found = endpointDiags(layout);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('свободный конец');
  });

  it('нарушено: startsOn "free", но в этой точке никто не заканчивается свободно', () => {
    const layout = twoBoxes([line('L', base, { startsOn: 'free', endsOn: 'symbol' })]);
    const found = endpointDiags(layout);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('свободное начало');
  });

  it('соблюдено: ответвление начинается на отрезке другой линии (startsOn "line")', () => {
    const main = line('M', base, { startsOn: 'symbol', endsOn: 'symbol' });
    const branch = line(
      'B',
      [
        [11.25, 25],
        [30, 25],
      ],
      { startsOn: 'line', endsOn: 'symbol' },
    );
    const layout = twoBoxes([main, branch], [box('s3', 30, 17.5)]);
    expect(endpointDiags(layout)).toEqual([]);
  });

  it('соблюдено: линия сливается с отрезком другой линии (endsOn "line")', () => {
    const main = line('M', base, { startsOn: 'symbol', endsOn: 'symbol' });
    const merging = line(
      'N',
      [
        [30, 25],
        [11.25, 25],
      ],
      { arrow: true, startsOn: 'symbol', endsOn: 'line' },
    );
    const layout = twoBoxes([main, merging], [box('s3', 30, 17.5)]);
    expect(endpointDiags(layout)).toEqual([]);
  });

  it('соблюдено: валидная раскладка (включая свободные пары концов)', () => {
    expect(endpointDiags(validLayout())).toEqual([]);
  });
});

describe('GOST-FLOW-CONNECTED', () => {
  it('соблюдено: все символы валидной раскладки соединены по правилам', () => {
    expect(diagnosticsWith(validLayout(), RULE.flowConnected)).toEqual([]);
  });

  it('start: нет исходящей линии', () => {
    const layout = validLayout();
    layout.lines = layout.lines.filter((l) => l.id !== 'l-start');
    const found = flowDiags(layout, 'start');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('error');
  });

  it('start: две исходящие линии', () => {
    const layout = validLayout();
    layout.lines.push(
      line(
        'x-out',
        [
          [51.25, 3.75],
          [60, 3.75],
        ],
        { startsOn: 'symbol' },
      ),
    );
    expect(flowDiags(layout, 'start')).toHaveLength(1);
  });

  it('терминатор: нет входящей линии', () => {
    const layout = validLayout();
    layout.lines = layout.lines.filter((l) => l.id !== 'l-end');
    expect(flowDiags(layout, 'end')).toHaveLength(1);
  });

  it('терминатор: есть исходящая линия', () => {
    const layout = validLayout();
    layout.lines.push(
      line(
        'e-out',
        [
          [28.75, 97.5],
          [10, 97.5],
        ],
        { arrow: true, startsOn: 'symbol' },
      ),
    );
    expect(flowDiags(layout, 'end')).toHaveLength(1);
  });

  it('соединитель без линий', () => {
    const layout = validLayout();
    layout.symbols.push(connectorAt('conn-1-src', 100, 10));
    expect(flowDiags(layout, 'conn-1-src')).toHaveLength(1);
  });

  it('соединитель: одновременно входящая и исходящая линии', () => {
    const layout = validLayout();
    layout.symbols.push(connectorAt('conn-1-src', 100, 10));
    layout.lines.push(
      line(
        'c-in',
        [
          [51.25, 22.5],
          [75, 22.5],
          [75, 13.75],
          [100, 13.75],
        ],
        { arrow: true, startsOn: 'symbol', endsOn: 'symbol' },
      ),
      line(
        'c-out',
        [
          [107.5, 13.75],
          [120, 13.75],
          [120, 30],
        ],
        { startsOn: 'symbol' },
      ),
    );
    expect(flowDiags(layout, 'conn-1-src')).toHaveLength(1);
  });

  it('соединитель: только входящая линия — допустимо', () => {
    const layout = validLayout();
    layout.symbols.push(connectorAt('conn-1-src', 100, 10));
    layout.lines.push(
      line(
        'c-in',
        [
          [51.25, 22.5],
          [75, 22.5],
          [75, 13.75],
          [100, 13.75],
        ],
        { arrow: true, startsOn: 'symbol', endsOn: 'symbol' },
      ),
    );
    expect(flowDiags(layout, 'conn-1-src')).toEqual([]);
  });

  it('соединитель: только исходящая линия — допустимо', () => {
    const layout = validLayout();
    layout.symbols.push(connectorAt('conn-1-src', 100, 10));
    layout.lines.push(
      line(
        'c-out',
        [
          [107.5, 13.75],
          [120, 13.75],
          [120, 97.5],
          [51.25, 97.5],
        ],
        { arrow: true, startsOn: 'symbol', endsOn: 'symbol' },
      ),
    );
    expect(flowDiags(layout, 'conn-1-src')).toEqual([]);
  });

  it('комментарий без выноски', () => {
    const layout = validLayout();
    layout.symbols.push(box('cmt-b1', 60, 18.5, 'comment', 20, 8));
    expect(flowDiags(layout, 'cmt-b1')).toHaveLength(1);
  });

  it('комментарий: выноска есть, но у символа есть линия потока', () => {
    const layout = validLayout();
    layout.symbols.push(box('cmt-b1', 60, 18.5, 'comment', 20, 8));
    layout.lines.push(
      line(
        'cmt-l',
        [
          [51.25, 22.5],
          [60, 22.5],
        ],
        { role: 'comment', startsOn: 'symbol', endsOn: 'symbol' },
      ),
      line(
        'cmt-f',
        [
          [60, 22.5],
          [60, 40],
        ],
        { startsOn: 'symbol', endsOn: 'free' },
      ),
    );
    expect(flowDiags(layout, 'cmt-b1')).toHaveLength(1);
  });

  it('комментарий: только выноска, оканчивающаяся в левой точке — допустимо', () => {
    const layout = validLayout();
    layout.symbols.push(box('cmt-b1', 60, 18.5, 'comment', 20, 8));
    layout.lines.push(
      line(
        'cmt-l',
        [
          [51.25, 22.5],
          [60, 22.5],
        ],
        { role: 'comment', startsOn: 'symbol', endsOn: 'symbol' },
      ),
    );
    expect(flowDiags(layout, 'cmt-b1')).toEqual([]);
  });

  it('процесс: нет исходящей линии', () => {
    const layout = validLayout();
    layout.lines = layout.lines.filter((l) => l.id !== 'l-b3');
    const found = flowDiags(layout, 'sym-b3');
    expect(found).toHaveLength(1);
    expect(found[0]?.blockId).toBe('b3');
  });

  it('процесс: нет входящей линии', () => {
    const layout = validLayout();
    layout.lines = layout.lines.filter((l) => l.id !== 'l-yes');
    expect(flowDiags(layout, 'sym-b3')).toHaveLength(1);
  });
});

describe('GOST-LABEL-OVERLAP', () => {
  function labelDiags(layout: Layout): Diagnostic[] {
    return diagnosticsWith(layout, RULE.labelOverlap);
  }

  function labelNamed(layout: Layout, text: string): TextLabel {
    const found = layout.labels.find((l) => l.text === text);
    if (found === undefined) throw new Error(`нет подписи ${text}`);
    return found;
  }

  function label(
    text: string,
    x: number,
    y: number,
    anchor: TextLabel['anchor'],
    forSymbolId = 'x',
  ): TextLabel {
    return { text, x, y, anchor, fontSize: 3.5, forSymbolId, role: 'exit' };
  }

  function labelsOnly(labels: TextLabel[]): Layout {
    return { ...linesOnly([]), labels };
  }

  // Подпись «да» у левой вершины ромба: ширина 4.2 мм, прямоугольник x ∈ [23.55, 27.75], y ∈ [41, 44.5].

  it('нарушено: подпись перекрывает символ ромба', () => {
    const layout = validLayout();
    labelNamed(layout, 'да').x = 30; // anchor 'end': прямоугольник заходит в ромб x ∈ [28.75, 51.25]
    const found = labelDiags(layout);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('«да»');
    expect(found[0]?.message).toContain('sym-b2');
    expect(found[0]?.blockId).toBe('b2');
  });

  it('соблюдено: подпись касается символа ребром', () => {
    const layout = validLayout();
    labelNamed(layout, 'да').x = 28.75; // правая грань прямоугольника совпадает с левой гранью ромба
    expect(labelDiags(layout)).toEqual([]);
  });

  it('нарушено: через подпись проходит линия', () => {
    const layout = validLayout();
    layout.lines.push(
      line('through', [
        [53, 42],
        [70, 42],
      ]),
    );
    const found = labelDiags(layout);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('«нет»');
    expect(found[0]?.message).toContain('«through»');
  });

  it('соблюдено: линия касается подписи по базовой линии', () => {
    const layout = validLayout();
    layout.lines.push(
      line('edge', [
        [53, 44.5],
        [70, 44.5],
      ]),
    );
    expect(labelDiags(layout)).toEqual([]);
  });

  it('нарушено: две подписи перекрываются по площади', () => {
    const layout = labelsOnly([label('ab', 0, 0, 'start'), label('cd', 1, 0, 'start')]);
    const found = labelDiags(layout);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('«ab»');
    expect(found[0]?.message).toContain('«cd»');
  });

  it('соблюдено: подписи примыкают друг к другу', () => {
    const w = gostMeasurer.width('ab', 3.5);
    const layout = labelsOnly([label('ab', 0, 0, 'start'), label('cd', w, 0, 'start')]);
    expect(labelDiags(layout)).toEqual([]);
  });

  it('соблюдено: подписи выходов ромба по 7.3 (над горизонталью, в 1 мм от вершины)', () => {
    const layout = validLayout();
    const yes = labelNamed(layout, 'да');
    const no = labelNamed(layout, 'нет');
    // Вершины ромба — (28.75, 45) слева и (51.25, 45) справа; базовая линия на 0.5 мм выше линии.
    expect(yes.anchor).toBe('end');
    expect(yes.x).toBe(27.75);
    expect(no.anchor).toBe('start');
    expect(no.x).toBe(52.25);
    expect(yes.y).toBe(44.5);
    expect(no.y).toBe(44.5);
    expect(labelDiags(layout)).toEqual([]);
  });

  it('соблюдено: валидная раскладка без пересечений подписей', () => {
    expect(labelDiags(validLayout())).toEqual([]);
  });
});

describe('GOST-LINE-ENDPOINTS: скошенная сторона параллелограмма', () => {
  it('выноска от скошенной правой точки data-символа проходит, от габарита x + w — нет', () => {
    const skew = profileFor(15).dataSkew / 2;
    const dataSym = box('d1', 30, 0, 'data'); // правая скошенная точка: x + w − skew на середине высоты
    const comment = box('cmt-1', 60, 3.5, 'comment', 20, 8); // левая точка: (60, 7.5)
    const leaderFrom = (startX: number): Layout => ({
      ...linesOnly([
        line(
          'leader',
          [
            [startX, 7.5],
            [60, 7.5],
          ],
          { role: 'comment', startsOn: 'symbol', endsOn: 'symbol' },
        ),
      ]),
      symbols: [dataSym, comment],
    });
    expect(endpointDiags(leaderFrom(30 + 22.5 - skew))).toEqual([]);
    expect(endpointDiags(leaderFrom(30 + 22.5))).toHaveLength(1);
  });
});

describe('GOST-LINE-THROUGH-SYMBOL: параллелограмм «Данные»', () => {
  // data 22.5 × 15 в (30, 0): верхняя сторона смещена на skew, точки подключения — на наклонных сторонах.
  const skew = profileFor(15).dataSkew;
  const data = box('d1', 30, 0, 'data');
  const right = 30 + 22.5;

  function throughIn(segments: [number, number][][]): Layout {
    return {
      ...linesOnly(segments.map((pts, i) => line(`s${i}`, pts))),
      symbols: [data],
    };
  }

  function throughDiagsOf(layout: Layout): Diagnostic[] {
    return diagnosticsWith(layout, RULE.lineThrough);
  }

  it('выноска от скошенной правой точки подключения наружу проходит', () => {
    const anchorRight = right - skew / 2; // (50.625, 7.5) — на наклонной стороне
    expect(
      throughDiagsOf(
        throughIn([
          [
            [anchorRight, 7.5],
            [60, 7.5],
          ],
        ]),
      ),
    ).toEqual([]);
  });

  it('горизонталь у верха справа от наклонной стороны (вне параллелограмма) проходит', () => {
    expect(
      throughDiagsOf(
        throughIn([
          [
            [right, 1],
            [right + 5, 1],
          ],
        ]),
      ),
    ).toEqual([]);
  });

  it('горизонталь на y + 1 от x + w − 0.5 заходит в параллелограмм на 0.25 мм и нарушает', () => {
    // На высоте y + 1 наклонная сторона лежит на x + w − skew/15 = x + w − 0.25.
    const found = throughDiagsOf(
      throughIn([
        [
          [right - 0.5, 1],
          [right + 5, 1],
        ],
      ]),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('«d1»');
  });

  it('горизонталь через середину параллелограмма нарушает', () => {
    const found = throughDiagsOf(
      throughIn([
        [
          [33, 7.5],
          [50, 7.5],
        ],
      ]),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('«d1»');
  });

  it('вертикаль по оси, оканчивающаяся в верхней точке подключения, проходит', () => {
    const axis = 30 + 22.5 / 2; // (41.25, 0) — верхняя точка подключения
    expect(
      throughDiagsOf(
        throughIn([
          [
            [axis, -5],
            [axis, 0],
          ],
        ]),
      ),
    ).toEqual([]);
  });

  it('горизонталь от левой скошенной точки подключения наружу проходит', () => {
    const anchorLeft = 30 + skew / 2; // (31.875, 7.5) — на левой наклонной стороне
    expect(
      throughDiagsOf(
        throughIn([
          [
            [anchorLeft, 7.5],
            [25, 7.5],
          ],
        ]),
      ),
    ).toEqual([]);
  });
});
