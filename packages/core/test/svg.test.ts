import { describe, expect, it } from 'vitest';
import { renderSvg, type Layout, type Polyline } from '../src/index';
import { profileFor } from '../src/geometry/profile';
import { outlinePath } from '../src/geometry/shapes';

/** Ручной Layout: символ каждого вида, стрелки, штриховая выноска и подписи. */
function sampleLayout(): Layout {
  const f = 3.5;
  return {
    schemeId: 's1',
    a: 15,
    b: 22.5,
    fontSize: f,
    width: 120,
    height: 100,
    symbols: [
      {
        id: 'start',
        kind: 'terminator',
        x: 10,
        y: 0,
        w: 22.5,
        h: 7.5,
        textLines: ['Начало'],
        fontSize: f,
      },
      {
        id: 'sym-b1',
        kind: 'process',
        blockId: 'b1',
        x: 10,
        y: 12.5,
        w: 22.5,
        h: 15,
        textLines: ['x<&"\'y := 1'],
        fontSize: f,
      },
      {
        id: 'sym-b2',
        kind: 'decision',
        blockId: 'b2',
        x: 10,
        y: 35,
        w: 22.5,
        h: 15,
        textLines: ['x > 0'],
        fontSize: f,
        expectedExitLabels: 2,
      },
      {
        id: 'sym-b3',
        kind: 'predefined',
        blockId: 'b3',
        x: 10,
        y: 57.5,
        w: 22.5,
        h: 15,
        textLines: ['f(n)'],
        fontSize: f,
      },
      {
        id: 'sym-b4',
        kind: 'data',
        blockId: 'b4',
        x: 10,
        y: 80,
        w: 22.5,
        h: 15,
        textLines: ['Ввод a, n'],
        fontSize: f,
      },
      {
        id: 'sym-b5',
        kind: 'preparation',
        blockId: 'b5',
        x: 50,
        y: 35,
        w: 22.5,
        h: 15,
        textLines: ['i := 1'],
        fontSize: f,
      },
      {
        id: 'sym-b6',
        kind: 'loop-open',
        blockId: 'b6',
        x: 50,
        y: 57.5,
        w: 22.5,
        h: 15,
        textLines: ['Цикл 1', 'пока x > 0'],
        fontSize: f,
      },
      {
        id: 'sym-b7',
        kind: 'loop-close',
        blockId: 'b7',
        x: 50,
        y: 80,
        w: 22.5,
        h: 15,
        textLines: ['Цикл 1'],
        fontSize: f,
      },
      {
        id: 'conn-1-src',
        kind: 'connector',
        x: 80,
        y: 40,
        w: 7.5,
        h: 7.5,
        textLines: ['1'],
        fontSize: f,
      },
      {
        id: 'conn-1-dst',
        kind: 'connector',
        x: 80,
        y: 60,
        w: 7.5,
        h: 7.5,
        textLines: ['1'],
        fontSize: f,
      },
      {
        id: 'cmt-b1',
        kind: 'comment',
        blockId: 'b1',
        x: 40,
        y: 12.5,
        w: 20,
        h: 8.5,
        textLines: ['комментарий'],
        fontSize: f,
      },
    ],
    lines: [
      {
        id: 'l1',
        points: [
          { x: 21.25, y: 7.5 },
          { x: 21.25, y: 12.5 },
        ],
        arrow: true,
        role: 'flow',
        startsOn: 'symbol',
        endsOn: 'symbol',
      },
      {
        id: 'l2',
        points: [
          { x: 21.25, y: 27.5 },
          { x: 21.25, y: 35 },
        ],
        arrow: true,
        role: 'flow',
        startsOn: 'symbol',
        endsOn: 'symbol',
      },
      {
        id: 'cl1',
        points: [
          { x: 32.5, y: 20 },
          { x: 40, y: 20 },
        ],
        arrow: false,
        role: 'comment',
        startsOn: 'symbol',
        endsOn: 'symbol',
      },
      {
        id: 'l3',
        points: [
          { x: 70, y: 42.5 },
          { x: 50, y: 42.5 },
        ],
        arrow: true,
        role: 'flow',
        startsOn: 'symbol',
        endsOn: 'symbol',
      },
      {
        id: 'l4',
        points: [
          { x: 60, y: 45 },
          { x: 60, y: 50 },
          { x: 70, y: 50 },
          { x: 70, y: 70 },
        ],
        arrow: true,
        role: 'flow',
        startsOn: 'free',
        endsOn: 'line',
      },
    ],
    labels: [
      {
        text: 'да',
        x: 33,
        y: 41.5,
        anchor: 'start',
        fontSize: f,
        forSymbolId: 'sym-b2',
        role: 'exit',
      },
      {
        text: 'нет',
        x: 9,
        y: 41.5,
        anchor: 'end',
        fontSize: f,
        forSymbolId: 'sym-b2',
        role: 'exit',
      },
      {
        text: 'вариант 1',
        x: 33,
        y: 48,
        anchor: 'start',
        fontSize: 2.5,
        forSymbolId: 'sym-b2',
        role: 'case',
      },
    ],
    diagnostics: [],
    slots: [],
  };
}

const KINDS = [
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
] as const;

/** Все числа в выводе (целые и дробные), без знака. */
function numbersIn(svg: string): string[] {
  return svg.match(/-?\d*\.?\d+/g) ?? [];
}

describe('renderSvg', () => {
  const svg = renderSvg(sampleLayout());

  it('совпадает с файловым снапшотом', async () => {
    await expect(renderSvg(sampleLayout())).toMatchFileSnapshot('__snapshots__/sample.svg');
  });

  it('корень: width/height в мм, viewBox с отступом 5 мм по умолчанию', () => {
    // Ширина 120 + 2·5 = 130; высота 100 + 2·5 = 110.
    expect(svg.split('\n')[0]).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="130mm" height="110mm" viewBox="-5 -5 130 110">',
    );
  });

  it('опция padding меняет отступ', () => {
    const padded = renderSvg(sampleLayout(), { padding: 2 });
    expect(padded.split('\n')[0]).toContain('width="124mm" height="104mm" viewBox="-2 -2 124 104"');
  });

  it('не более 3 знаков после запятой и без хвостовых нулей', () => {
    for (const n of numbersIn(svg)) {
      const decimals = n.split('.')[1] ?? '';
      expect(decimals.length).toBeLessThanOrEqual(3);
      if (decimals.length > 0) expect(decimals.endsWith('0')).toBe(false);
    }
  });

  it('-0 выводится как 0', () => {
    const layout = sampleLayout();
    layout.lines.push({
      id: 'neg',
      points: [
        { x: -0.0001, y: 1 },
        { x: -0.0001, y: 4 },
      ],
      arrow: false,
      role: 'flow',
      startsOn: 'free',
      endsOn: 'free',
    });
    const out = renderSvg(layout);
    expect(out).toContain('points="0,1 0,4"');
    expect(out).not.toMatch(/(^|[^\d.])-0(?![\d.])/);
  });

  it('текст экранируется: < & " \' → XML-сущности', () => {
    expect(svg).toContain('x&lt;&amp;&quot;&apos;y := 1');
    expect(svg).not.toContain('x<&');
  });

  it('один и тот же Layout даёт идентичную строку', () => {
    expect(renderSvg(sampleLayout())).toBe(svg);
  });

  it('вывод не заканчивается переводом строки', () => {
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg.endsWith('\n')).toBe(false);
  });

  it('символы каждого вида нарисованы своим контуром из shapes.ts', () => {
    const p = profileFor(15);
    const layout = sampleLayout();
    for (const kind of KINDS) {
      const s = layout.symbols.find((x) => x.kind === kind);
      expect(s, `нет символа ${kind}`).toBeDefined();
      expect(svg).toContain(`d="${outlinePath(s!, p)}"`);
    }
  });

  it('текст символа центрируется по горизонтали и по блоку', () => {
    // process: x = 10 + 22.5/2 = 21.25; cy = 20; один знак: baseline = 20 − 1.75 + 3.5 = 21.75.
    expect(svg).toContain('<text x="21.25" y="21.75" ');
    expect(svg).toContain('text-anchor="middle">x&lt;&amp;&quot;&apos;y := 1</text>');
    // loop-open, два знака: cy = 65; baseline = 65 − 4.725 + 3.5 = 63.775; шаг 5.95.
    expect(svg).toContain('<text x="61.25" y="63.775" ');
    expect(svg).toContain('<text x="61.25" y="69.725" ');
  });

  it('комментарий: текст выровнен влево от скобки + pad', () => {
    // x = 40 + bracket 2 + pad 1 = 43; cy = 12.5 + 4.25 = 16.75; baseline = 16.75 − 1.75 + 3.5 = 18.5.
    expect(svg).toContain('<text x="43" y="18.5" ');
    expect(svg).toContain('text-anchor="start">комментарий</text>');
  });

  it('номер соединителя: подпись по центру окружности', () => {
    // conn-1-src: x = 80 + 7.5/2 = 83.75; cy = 40 + 3.75 = 43.75; baseline = 43.75 − 1.75 + 3.5 = 45.5.
    // conn-1-dst: cy = 60 + 3.75 = 63.75; baseline = 65.5.
    expect(svg).toMatch(/<text x="83\.75" y="45\.5" [^>]*text-anchor="middle">1<\/text>/);
    expect(svg).toMatch(/<text x="83\.75" y="65\.5" [^>]*text-anchor="middle">1<\/text>/);
  });

  it('стрелка — отдельная полилиния из трёх точек; остриё в конце линии', () => {
    // Линия l2 вниз, конец (21.25, 35): остриё (21.25, 35), задние точки на 3 мм назад: y = 32, x = 21.25 ± 1.
    expect(svg).toContain(
      '<polyline points="20.25,32 21.25,35 22.25,32" fill="none" stroke="#000" stroke-width="0.5" stroke-linejoin="round"/>',
    );
    // Линия l3 влево, конец (50, 42.5): остриё (50, 42.5), задние точки x = 53, y = 42.5 ± 1.
    expect(svg).toContain(
      '<polyline points="53,41.5 50,42.5 53,43.5" fill="none" stroke="#000" stroke-width="0.5" stroke-linejoin="round"/>',
    );
  });

  it('выноска комментария штриховая и тонкая', () => {
    expect(svg).toContain(
      '<polyline points="32.5,20 40,20" fill="none" stroke="#000" stroke-width="0.25" stroke-dasharray="3 1.5"/>',
    );
  });

  it('подписи выходов и вариантов с anchor и font-style', () => {
    expect(svg).toContain(
      '<text x="33" y="41.5" font-family="\'GOST type B\', \'GOST Type BU\', \'ISOCPEUR\', sans-serif" font-size="3.5" font-style="italic" text-anchor="start">да</text>',
    );
    expect(svg).toContain('text-anchor="end">нет</text>');
    expect(svg).toContain(
      'font-size="2.5" font-style="italic" text-anchor="start">вариант 1</text>',
    );
  });

  it('порядок: символы, затем линии, затем подписи', () => {
    const iSymbol = svg.indexOf('<path');
    const iLine = svg.indexOf('<polyline');
    const iLabel = svg.indexOf('>да</text>');
    expect(iSymbol).toBeGreaterThan(0);
    expect(iLine).toBeGreaterThan(iSymbol);
    expect(iLabel).toBeGreaterThan(iLine);
  });

  it('структура: каждый элемент закрыт, известные теги, атрибуты в кавычках', () => {
    const paths = svg.match(/<path\b/g) ?? [];
    expect(svg.match(/<path\b[^>]*\/>/g)?.length).toBe(paths.length);
    const polylines = svg.match(/<polyline\b/g) ?? [];
    expect(svg.match(/<polyline\b[^>]*\/>/g)?.length).toBe(polylines.length);
    const texts = svg.match(/<text\b/g) ?? [];
    expect(svg.match(/<text\b[^>]*>[^<]*<\/text>/g)?.length).toBe(texts.length);
    expect(svg.match(/<svg\b/g)?.length).toBe(1);
    expect(svg).not.toMatch(/<(?!\/?(?:svg|path|polyline|text)[\s>/])/);

    const tags = svg.match(/<[^>]*>/g) ?? [];
    for (const tag of tags) {
      const withoutAttrs = tag.replace(/[\w-]+="[^"]*"/g, '');
      expect(withoutAttrs).toMatch(/^<\/?[a-z]+\s*\/?>$|^<[a-z]+\s*\/>$|^<[a-z]+\s*>$/);
    }
  });
});

interface Pt {
  x: number;
  y: number;
}

/** Все polyline из SVG в порядке появления: точки и остальные атрибуты. */
function polylinesOf(svg: string): { points: Pt[]; attrs: string }[] {
  return [...svg.matchAll(/<polyline points="([^"]+)"([^>]*)\/>/g)].map((m) => ({
    points: m[1].split(' ').map((pair) => {
      const [x, y] = pair.split(',').map(Number);
      return { x, y };
    }),
    attrs: m[2],
  }));
}

/** Пары «стержень → наконечник»: наконечник — polyline с stroke-linejoin, стержень — предыдущая. */
function shaftArrowPairs(svg: string): { shaft: Pt[]; arrow: Pt[]; arrowAttrs: string }[] {
  const all = polylinesOf(svg);
  const pairs: { shaft: Pt[]; arrow: Pt[]; arrowAttrs: string }[] = [];
  all.forEach((el, i) => {
    if (el.attrs.includes('stroke-linejoin')) {
      pairs.push({ shaft: all[i - 1].points, arrow: el.points, arrowAttrs: el.attrs });
    }
  });
  return pairs;
}

function layoutWithLines(lines: Polyline[]): Layout {
  return {
    schemeId: 's',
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

function flowLine(id: string, points: Pt[]): Polyline {
  return {
    id,
    points,
    arrow: true,
    role: 'flow',
    startsOn: 'free',
    endsOn: 'free',
  };
}

describe('наконечник стрелки (round join)', () => {
  it('горизонтальная линия справа налево, конец (10, 5): остриё в конце линии', () => {
    const svg = renderSvg(
      layoutWithLines([
        flowLine('h', [
          { x: 30, y: 5 },
          { x: 10, y: 5 },
        ]),
      ]),
    );
    const [pair] = shaftArrowPairs(svg);
    const [back1, tip, back2] = pair.arrow;
    expect(Math.abs(tip.x - 10)).toBeLessThan(1e-3);
    expect(tip.y).toBe(5);
    expect(back1.x).toBeCloseTo(13, 3);
    expect(back2.x).toBeCloseTo(13, 3);
    expect(back1.y).toBe(4);
    expect(back2.y).toBe(6);
    expect(svg).toContain('points="13,4 10,5 13,6"');
    // Стержень по-прежнему заканчивается в конце линии.
    expect(pair.shaft[pair.shaft.length - 1]).toEqual({ x: 10, y: 5 });
  });

  it('наконечник: stroke-linejoin="round", без stroke-miterlimit, толщина основной линии', () => {
    const svg = renderSvg(
      layoutWithLines([
        flowLine('h', [
          { x: 30, y: 5 },
          { x: 10, y: 5 },
        ]),
      ]),
    );
    expect(svg).toMatch(
      /<polyline points="[^"]+" fill="none" stroke="#000" stroke-width="0\.5" stroke-linejoin="round"\/>/,
    );
    expect(svg).not.toContain('stroke-miterlimit');
  });

  it('во всех направлениях остриё совпадает с концом; round-соединение не выходит за конец линии', () => {
    const lines: Polyline[] = [
      flowLine('right', [
        { x: 10, y: 20 },
        { x: 40, y: 20 },
      ]),
      flowLine('left', [
        { x: 70, y: 30 },
        { x: 50, y: 30 },
      ]),
      flowLine('down', [
        { x: 20, y: 40 },
        { x: 20, y: 60 },
      ]),
      flowLine('up', [
        { x: 60, y: 80 },
        { x: 60, y: 50 },
      ]),
      // Направление берётся по последнему отрезку: здесь вниз.
      flowLine('bent', [
        { x: 80, y: 10 },
        { x: 90, y: 10 },
        { x: 90, y: 30 },
      ]),
    ];
    const pairs = shaftArrowPairs(renderSvg(layoutWithLines(lines)));
    expect(pairs).toHaveLength(lines.length);
    const lineWidth = profileFor(15).lineWidth;
    pairs.forEach((pair) => {
      const shaftEnd = pair.shaft[pair.shaft.length - 1];
      const shaftPrev = pair.shaft[pair.shaft.length - 2];
      const len = Math.hypot(shaftEnd.x - shaftPrev.x, shaftEnd.y - shaftPrev.y);
      const ux = (shaftEnd.x - shaftPrev.x) / len;
      const uy = (shaftEnd.y - shaftPrev.y) / len;
      const tip = pair.arrow[1];
      expect(Math.abs(tip.x - shaftEnd.x)).toBeLessThan(1e-3);
      expect(Math.abs(tip.y - shaftEnd.y)).toBeLessThan(1e-3);
      // Round join: радиус = половина толщины наконечника. Дальний край вдоль u — на этом радиусе от конца.
      const strokeWidth = Number(/stroke-width="([^"]+)"/.exec(pair.arrowAttrs)?.[1]);
      const joinRadius = strokeWidth / 2;
      const outer = { x: tip.x + ux * joinRadius, y: tip.y + uy * joinRadius };
      const extentBeyondEnd = (outer.x - shaftEnd.x) * ux + (outer.y - shaftEnd.y) * uy;
      expect(extentBeyondEnd).toBeLessThanOrEqual(lineWidth / 2 + 1e-9);
      expect(joinRadius).toBeLessThanOrEqual(lineWidth / 2 + 1e-9);
    });
  });
});
