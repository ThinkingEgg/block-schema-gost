import { describe, expect, it } from 'vitest';
import {
  checkLayout,
  layoutScheme,
  paginateScheme,
  parse,
  type Diagnostic,
  type GostDocument,
  type Layout,
  type PlacedSymbol,
  type Polyline,
} from '../src/index';

function docFrom(text: string): GostDocument {
  const result = parse(text);
  if (result.document === undefined) {
    throw new Error(`не разбирается: ${JSON.stringify(result.diagnostics)}`);
  }
  return result.document;
}

function same(p: { x: number; y: number }, q: { x: number; y: number }): boolean {
  return Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
}

function symbolById(layout: Layout, id: string): PlacedSymbol {
  const found = layout.symbols.find((s) => s.id === id);
  if (found === undefined) throw new Error(`нет символа ${id}`);
  return found;
}

function arrowErrors(layout: Layout): Diagnostic[] {
  return checkLayout(layout).filter((d) => d.code === 'GOST-4.2.1-ARROW');
}

function endsOnLineAt(layout: Layout, x: number): Polyline | undefined {
  return layout.lines.find((l) => {
    if (l.role !== 'flow' || l.endsOn !== 'line') return false;
    const end = l.points[l.points.length - 1]!;
    return Math.abs(end.x - x) < 1e-6;
  });
}

describe('наконечники на повороте вниз', () => {
  it('if/else: на входе сверху в левый блок и правом слиянии нет стрелок', () => {
    const layout = layoutScheme(
      docFrom(
        'алгоритм "Ветка":\n  если "x > 0":\n    процесс "y = 1"\n  иначе:\n    процесс "y = 2"\n',
      ),
      's1',
    );
    const dec = symbolById(layout, 'sym-b1');
    const axis = dec.x + dec.w / 2;
    const merge = endsOnLineAt(layout, axis);
    expect(merge).toBeDefined();
    expect(merge!.arrow).toBe(false);

    const left = layout.lines.find((l) => same(l.points[0]!, { x: dec.x, y: dec.y + dec.h / 2 }));
    expect(left).toBeDefined();
    expect(left!.arrow).toBe(false);
    expect(arrowErrors(layout)).toEqual([]);
  });

  it('if без else: обход справа сливается вниз без стрелки', () => {
    const layout = layoutScheme(
      docFrom('алгоритм "Обход":\n  если "x > 0":\n    процесс "y = 1"\n'),
      's1',
    );
    const dec = symbolById(layout, 'sym-b1');
    const right = { x: dec.x + dec.w, y: dec.y + dec.h / 2 };
    const bypass = layout.lines.find((l) => same(l.points[0]!, right));
    expect(bypass).toBeDefined();
    expect(bypass!.endsOn).toBe('line');
    expect(bypass!.arrow).toBe(false);
    expect(arrowErrors(layout)).toEqual([]);
  });

  it('инвертированный if без else: тело справа сливается вниз без стрелки', () => {
    const layout = layoutScheme(
      docFrom('алгоритм "Инверсия":\n  если "x > 0" [инвертировать]:\n    процесс "y = 1"\n'),
      's1',
    );
    const dec = symbolById(layout, 'sym-b1');
    const axis = dec.x + dec.w / 2;
    const merge = endsOnLineAt(layout, axis);
    expect(merge).toBeDefined();
    expect(merge!.arrow).toBe(false);
    expect(arrowErrors(layout)).toEqual([]);
  });

  it('switch: слияние правой колонки вниз без стрелки', () => {
    const layout = layoutScheme(
      docFrom(
        [
          'алгоритм "Выбор":',
          '  выбор "x":',
          '    вариант "1":',
          '      процесс "a"',
          '    вариант "2":',
          '      процесс "b"',
          '    иначе:',
          '      процесс "c"',
          '',
        ].join('\n'),
      ),
      's1',
    );
    const dec = symbolById(layout, 'sym-b1');
    const merge = endsOnLineAt(layout, dec.x + dec.w / 2);
    expect(merge).toBeDefined();
    expect(merge!.arrow).toBe(false);
    expect(arrowErrors(layout)).toEqual([]);
  });

  it('for: выход справа без наконечника, обратный ход к шестиугольнику со стрелкой', () => {
    const layout = layoutScheme(docFrom('алгоритм "Цикл":\n  для "i":\n    процесс "x"\n'), 's1');
    const hex = symbolById(layout, 'sym-b1');
    const left = { x: hex.x, y: hex.y + hex.h / 2 };
    const right = { x: hex.x + hex.w, y: hex.y + hex.h / 2 };
    const back = layout.lines.find((l) => same(l.points[l.points.length - 1]!, left));
    expect(back).toBeDefined();
    expect(back!.arrow).toBe(true);
    const exit = layout.lines.find((l) => same(l.points[0]!, right));
    expect(exit).toBeDefined();
    expect(exit!.arrow).toBe(false);
    expect(arrowErrors(layout)).toEqual([]);
  });

  it('continue влево к линии возврата сохраняет стрелку', () => {
    const layout = layoutScheme(
      docFrom(
        [
          'алгоритм "Продолжить":',
          '  для "i = 0, n":',
          '    если "i > 3":',
          '      продолжить',
          '',
        ].join('\n'),
      ),
      's1',
    );
    const dec = layout.symbols.find((s) => s.textLines.join(' ') === 'i > 3')!;
    const leftVertex = { x: dec.x, y: dec.y + dec.h / 2 };
    const route = layout.lines.find((l) => same(l.points[0]!, leftVertex));
    expect(route).toBeDefined();
    expect(route!.endsOn).toBe('line');
    expect(route!.arrow).toBe(true);
    expect(arrowErrors(layout)).toEqual([]);
  });
});

describe('постраничные линии: наконечники согласованы с раскладкой', () => {
  it('после разбивки на листы у слияний вниз стрелок не появляется', () => {
    const doc = docFrom(
      [
        'алгоритм "Листы":',
        '  если "x > 0":',
        '    процесс "y = 1"',
        '  иначе:',
        '    процесс "y = 2"',
        '  для "i = 0, n":',
        '    процесс "s = s + i"',
        '  процесс "конец" [разрыв]',
        '  процесс "после"',
        '',
      ].join('\n'),
    );
    const scheme = doc.schemes[0]!;
    const layout = layoutScheme(doc, 's1');
    const dec = layout.symbols.find((s) => s.kind === 'decision')!;
    const hex = layout.symbols.find((s) => s.kind === 'preparation')!;
    const merge = endsOnLineAt(layout, dec.x + dec.w / 2)!;
    const exit = layout.lines.find((l) =>
      same(l.points[0]!, { x: hex.x + hex.w, y: hex.y + hex.h / 2 }),
    )!;
    expect(merge.arrow).toBe(false);
    expect(exit.arrow).toBe(false);

    const pages = paginateScheme(scheme, layout, { width: 220, height: 500, firstPage: 1 });
    expect(pages.length).toBeGreaterThan(1);
    const page0 = pages[0]!;
    expect(page0.lines.find((l) => l.id === merge.id)?.arrow).toBe(false);
    expect(page0.lines.find((l) => l.id === exit.id)?.arrow).toBe(false);
    for (let i = 0; i < pages.length; i++) {
      const arrow = pages[i]!.lines.filter((l) => l.role === 'flow' && l.arrow);
      for (const line of arrow) {
        const last = line.points[line.points.length - 1]!;
        const prev = line.points[line.points.length - 2]!;
        const isLeftDownTurn =
          Math.abs(last.y - prev.y) < 1e-6 &&
          last.x < prev.x - 1e-6 &&
          pages[i]!.lines.some((other) =>
            other.points.some((q, j) => {
              const r = other.points[j + 1];
              return (
                r !== undefined &&
                Math.abs(q.x - last.x) < 1e-6 &&
                Math.abs(r.x - last.x) < 1e-6 &&
                q.y <= last.y + 1e-6 &&
                r.y > last.y + 1e-6
              );
            }),
          );
        expect(isLeftDownTurn, `лист ${i + 1}, линия ${line.id}`).toBe(false);
      }
    }
  });
});
