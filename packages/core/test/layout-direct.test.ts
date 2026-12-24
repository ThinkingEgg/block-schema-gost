/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import {
  layoutScheme,
  parse,
  type GostDocument,
  type Layout,
  type PlacedSymbol,
  type Polyline,
} from '../src/index';

const sources = import.meta.glob<string>('./fixtures/layout/*.gost', {
  query: '?raw',
  import: 'default',
  eager: true,
});

function docOf(name: string): GostDocument {
  const result = parse(sources[`./fixtures/layout/${name}.gost`]!);
  if (result.document === undefined) throw new Error(`фикстура ${name} не разбирается`);
  return result.document;
}

function same(p: { x: number; y: number }, q: { x: number; y: number }): boolean {
  return Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
}

function symbolWith(layout: Layout, text: string): PlacedSymbol {
  const found = layout.symbols.find((s) => s.textLines.join(' ') === text);
  if (found === undefined) throw new Error(`нет символа с текстом «${text}»`);
  return found;
}

/** Линия, идущая от точки, и её конец на вертикали полосы: горизонталь с одним отрезком. */
function routeFrom(layout: Layout, p: { x: number; y: number }): Polyline | undefined {
  return layout.lines.find((l) => l.points.length === 2 && same(l.points[0], p));
}

/** Вертикальный отрезок полосы на x, покрывающий y строго внутри себя. */
function laneCovering(layout: Layout, x: number, y: number): Polyline | undefined {
  return layout.lines.find((l) =>
    l.points.some((q, i) => {
      const r = l.points[i + 1];
      if (r === undefined) return false;
      return (
        Math.abs(q.x - x) < 1e-6 &&
        Math.abs(r.x - x) < 1e-6 &&
        Math.min(q.y, r.y) < y - 1e-6 &&
        Math.max(q.y, r.y) > y + 1e-6
      );
    }),
  );
}

function connectorCount(layout: Layout): number {
  return layout.symbols.filter((s) => s.kind === 'connector').length;
}

describe('эскиз break: «да» из правой вершины в выход цикла', () => {
  const layout = layoutScheme(docOf('sketches'), 's1');
  const dec = symbolWith(layout, 'i > 3');
  const right = { x: dec.x + dec.w, y: dec.y + dec.h / 2 };

  it('без соединителей', () => {
    expect(connectorCount(layout)).toBe(0);
  });

  it('прямая линия из правой вершины: горизонталь, endsOn "line", стрелка', () => {
    const route = routeFrom(layout, right);
    expect(route).toBeDefined();
    expect(route!.startsOn).toBe('symbol');
    expect(route!.endsOn).toBe('line');
    expect(route!.arrow).toBe(true);
    expect(route!.points[1].y).toBeCloseTo(right.y, 6);
  });

  it('конец маршрута — на вертикали выхода цикла (полосы x = конец)', () => {
    const route = routeFrom(layout, right)!;
    const end = route.points[route.points.length - 1];
    expect(laneCovering(layout, end.x, end.y)).toBeDefined();
  });

  it('«да» справа от вершины, «нет» — вниз', () => {
    const yes = layout.labels.find((l) => l.text === 'да' && l.forSymbolId === dec.id);
    const no = layout.labels.find((l) => l.text === 'нет' && l.forSymbolId === dec.id);
    expect(yes!.x).toBeGreaterThan(dec.x + dec.w / 2);
    expect(no!.y).toBeGreaterThan(dec.y + dec.h);
    const down = layout.lines.find((l) =>
      same(l.points[0], { x: dec.x + dec.w / 2, y: dec.y + dec.h }),
    );
    expect(down).toBeDefined();
    expect(down!.points[1].x).toBeCloseTo(dec.x + dec.w / 2, 6);
  });
});

describe('эскиз continue: «да» из левой вершины в линию возврата', () => {
  const layout = layoutScheme(docOf('sketches'), 's2');
  const dec = symbolWith(layout, 'i > 3');
  const left = { x: dec.x, y: dec.y + dec.h / 2 };

  it('без соединителей', () => {
    expect(connectorCount(layout)).toBe(0);
  });

  it('прямая линия из левой вершины: горизонталь влево, стрелка, endsOn "line"', () => {
    const route = routeFrom(layout, left);
    expect(route).toBeDefined();
    expect(route!.endsOn).toBe('line');
    expect(route!.arrow).toBe(true);
    expect(route!.points[1].x).toBeLessThan(left.x);
  });

  it('конец маршрута — на вертикали возврата цикла', () => {
    const route = routeFrom(layout, left)!;
    const end = route.points[route.points.length - 1];
    expect(laneCovering(layout, end.x, end.y)).toBeDefined();
  });

  it('«да» слева от вершины, «нет» — вниз', () => {
    const yes = layout.labels.find((l) => l.text === 'да' && l.forSymbolId === dec.id);
    const no = layout.labels.find((l) => l.text === 'нет' && l.forSymbolId === dec.id);
    expect(yes!.x).toBeLessThan(dec.x + dec.w / 2);
    expect(no!.y).toBeGreaterThan(dec.y + dec.h);
  });
});

describe('jumps.gost: переходы в условном цикле', () => {
  const layout = layoutScheme(docOf('jumps'), 's1');

  it('`если s > 100: прервать` обходит нижнюю границу справа', () => {
    const dec = symbolWith(layout, 's > 100');
    const close = layout.symbols.find((s) => s.kind === 'loop-close')!;
    const right = { x: dec.x + dec.w, y: dec.y + dec.h / 2 };
    const route = layout.lines.find((l) => same(l.points[0], right))!;
    expect(route.points[1].x).toBeGreaterThan(right.x);
    expect(route.points.at(-1)!.y).toBeGreaterThan(close.y + close.h);
    expect(route.endsOn).toBe('line');
  });

  it('`продолжить` ведёт к парному соединителю перед закрывающей границей', () => {
    const dec = symbolWith(layout, 'n mod 2 = 0');
    const close = layout.symbols.find((s) => s.kind === 'loop-close')!;
    const pair = layout.symbols.filter((s) => s.kind === 'connector' && s.textLines[0] === '1');
    expect(pair).toHaveLength(2);
    expect(pair.every((s) => s.y >= dec.y && s.y < close.y)).toBe(true);
  });

  it('у continue и break из switch разные пары соединителей', () => {
    const labels = layout.symbols
      .filter((s) => s.kind === 'connector')
      .map((s) => s.textLines.join(''));
    expect(labels.sort()).toEqual(['1', '1', '2', '2']);
  });

  it('схема короче, чем при соединителях на всех переходах (551.25 мм)', () => {
    expect(layout.height).toBeLessThan(551.25);
  });
});

/** Внутренние углы линии: точки, кроме первой и последней. */
function cornersOf(route: Polyline): Array<{ x: number; y: number }> {
  return route.points.slice(1, -1);
}

/** Ни одна другая линия не начинается и не заканчивается в углах маршрута (он один целый). */
function expectNoLineAtCorners(layout: Layout, route: Polyline): void {
  for (const c of cornersOf(route)) {
    const touching = layout.lines.filter(
      (l) => l !== route && (same(l.points[0], c) || same(l.points[l.points.length - 1], c)),
    );
    expect(touching).toHaveLength(0);
  }
}

/** ORTHO-чистота: нет нулевых отрезков и нет двух подряд коллинеарных отрезков. */
function expectOrthoClean(route: Polyline): void {
  const pts = route.points;
  for (let i = 0; i + 1 < pts.length; i++) {
    expect(same(pts[i], pts[i + 1])).toBe(false);
  }
  for (let i = 0; i + 2 < pts.length; i++) {
    const [a, b, c] = [pts[i], pts[i + 1], pts[i + 2]];
    const vertical = Math.abs(a.x - b.x) < 1e-6 && Math.abs(b.x - c.x) < 1e-6;
    const horizontal = Math.abs(a.y - b.y) < 1e-6 && Math.abs(b.y - c.y) < 1e-6;
    expect(vertical || horizontal).toBe(false);
  }
}

describe('return: одна линия от «Возврата» до оси над «Концом» (jumps.gost)', () => {
  const layout = layoutScheme(docOf('jumps'), 's1');
  const ret = symbolWith(layout, 'Возврат 0');
  const bottom = { x: ret.x + ret.w / 2, y: ret.y + ret.h };
  const end = layout.symbols.find((s) => s.id === 'end')!;

  it('из нижней точки «Возврата» выходит ровно одна линия', () => {
    expect(layout.lines.filter((l) => same(l.points[0], bottom))).toHaveLength(1);
  });

  it('эта линия — полный маршрут: слияние с осью без наконечника на повороте вниз', () => {
    const route = layout.lines.find((l) => same(l.points[0], bottom))!;
    expect(route.endsOn).toBe('line');
    expect(route.arrow).toBe(false);
    expect(route.points.length).toBeGreaterThanOrEqual(4);
    expectOrthoClean(route);
    expectNoLineAtCorners(layout, route);
  });

  it('конец линии — на оси над «Концом»', () => {
    const route = layout.lines.find((l) => same(l.points[0], bottom))!;
    const last = route.points[route.points.length - 1];
    expect(last.x).toBeCloseTo(end.x + end.w / 2, 6);
    expect(last.y).toBeLessThan(end.y);
  });
});

describe('do-while с одним «если a: прервать»: break — одна линия до оси под циклом', () => {
  const layout = layoutScheme(
    parse('алгоритм "D":\n  делать пока "c":\n    если "a":\n      прервать\n').document!,
    's1',
  );
  const vertex = symbolWith(layout, 'a');
  const dec = symbolWith(layout, 'Цикл 1 пока c');
  const right = { x: vertex.x + vertex.w, y: vertex.y + vertex.h / 2 };

  it('без соединителей', () => {
    expect(layout.symbols.filter((s) => s.kind === 'connector')).toHaveLength(0);
  });

  it('из вершины выходит ровно одна линия, она сливается с осью под циклом без наконечника', () => {
    const starts = layout.lines.filter((l) => same(l.points[0], right));
    expect(starts).toHaveLength(1);
    const route = starts[0];
    expect(route.endsOn).toBe('line');
    expect(route.arrow).toBe(false);
    expectOrthoClean(route);
    expectNoLineAtCorners(layout, route);
    const last = route.points[route.points.length - 1];
    expect(last.x).toBeCloseTo(dec.x + dec.w / 2, 6);
    expect(last.y).toBeGreaterThan(dec.y + dec.h);
  });
});
