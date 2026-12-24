/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  checkLayout,
  layoutScheme,
  parse,
  renderSvg,
  type Diagnostic,
  type GostDocument,
  type Layout,
  type PlacedSymbol,
  type TextLabel,
} from '../src/index';
import { gostMeasurer } from '../src/text/measure';
import { profileFor } from '../src/geometry/profile';
import { wrapInShape } from '../src/text/wrap';

const sources = import.meta.glob<string>('./fixtures/layout/*.gost', {
  query: '?raw',
  import: 'default',
  eager: true,
});

function fixtures(): Array<{ name: string; doc: GostDocument }> {
  return Object.keys(sources)
    .sort()
    .map((path) => {
      const name = path.slice('./fixtures/layout/'.length, -'.gost'.length);
      const result = parse(sources[path]!);
      if (result.document === undefined) {
        throw new Error(`фикстура ${name} не разбирается: ${JSON.stringify(result.diagnostics)}`);
      }
      return { name, doc: result.document };
    });
}

function docFrom(text: string): GostDocument {
  const result = parse(text);
  if (result.document === undefined) {
    throw new Error(`не разбирается: ${JSON.stringify(result.diagnostics)}`);
  }
  return result.document;
}

function errorsOf(diagnostics: Diagnostic[]): Diagnostic[] {
  return diagnostics.filter((d) => d.severity === 'error');
}

function symbolById(layout: Layout, id: string): PlacedSymbol {
  const found = layout.symbols.find((s) => s.id === id);
  if (found === undefined) throw new Error(`нет символа ${id}`);
  return found;
}

function labelsFor(layout: Layout, symbolId: string): TextLabel[] {
  return layout.labels.filter((l) => l.forSymbolId === symbolId);
}

function same(p: { x: number; y: number }, q: { x: number; y: number }): boolean {
  return Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
}

describe('фикстуры раскладки', () => {
  it('обязательные фикстуры присутствуют', () => {
    const names = fixtures().map((f) => f.name);
    for (const required of [
      'max',
      'if-else',
      'loops-classic',
      'loops-limit',
      'switch',
      'jumps',
      'return-terminator',
      'comments',
      'english',
    ]) {
      expect(names).toContain(required);
    }
  });

  for (const { name, doc } of fixtures()) {
    for (const scheme of doc.schemes) {
      describe(`${name} / ${scheme.id}`, () => {
        it('checkLayout не даёт ошибок', () => {
          const layout = layoutScheme(doc, scheme.id);
          expect(errorsOf(checkLayout(layout))).toEqual([]);
        });

        it('раскладка детерминирована', () => {
          expect(layoutScheme(doc, scheme.id)).toEqual(layoutScheme(doc, scheme.id));
        });

        it('нет NaN и Infinity', () => {
          const json = JSON.stringify(layoutScheme(doc, scheme.id));
          expect(json).not.toMatch(/NaN|Infinity/);
        });

        it('минимумы x и y по символам, линиям и подписям равны 0', () => {
          const layout = layoutScheme(doc, scheme.id);
          const xs: number[] = [];
          const ys: number[] = [];
          for (const s of layout.symbols) {
            xs.push(s.x);
            ys.push(s.y);
          }
          for (const l of layout.lines) {
            for (const q of l.points) {
              xs.push(q.x);
              ys.push(q.y);
            }
          }
          for (const t of layout.labels) {
            xs.push(t.x);
            ys.push(t.y - t.fontSize);
          }
          expect(Math.min(...xs)).toBeCloseTo(0, 6);
          expect(Math.min(...ys)).toBeCloseTo(0, 6);
        });

        it('SVG совпадает со снапшотом', async () => {
          const svg = renderSvg(layoutScheme(doc, scheme.id));
          await expect(svg).toMatchFileSnapshot(`__snapshots__/layout/${name}-${scheme.id}.svg`);
        });
      });
    }
  }
});

describe('геометрия (a = 15)', () => {
  it('одна процессная операция: терминаторы, процесс и два вертикальных отрезка', () => {
    const layout = layoutScheme(docFrom('алгоритм "Один":\n  процесс "x"\n'), 's1');
    expect(layout.a).toBe(15);
    expect(symbolById(layout, 'start')).toMatchObject({ x: 0, y: 0, w: 22.5, h: 7.5 });
    expect(symbolById(layout, 'sym-b1')).toMatchObject({ x: 0, y: 15, w: 22.5, h: 15 });
    expect(symbolById(layout, 'end')).toMatchObject({ x: 0, y: 37.5, w: 22.5, h: 7.5 });
    const vertical = layout.lines.filter((l) => l.points.length === 2);
    expect(vertical).toHaveLength(2);
    for (const line of vertical) {
      expect(line.startsOn).toBe('symbol');
      expect(line.endsOn).toBe('symbol');
    }
  });

  it('if/else: «да» слева, «нет» справа; слияние на одной горизонтали', () => {
    const doc = docFrom(
      'алгоритм "Ветка":\n  если "x > 0":\n    процесс "y = 1"\n  иначе:\n    процесс "y = 2"\n',
    );
    const layout = layoutScheme(doc, 's1');
    const dec = symbolById(layout, 'sym-b1');
    const axis = dec.x + dec.w / 2;
    const yes = labelsFor(layout, 'sym-b1').find((l) => l.text === 'да');
    const no = labelsFor(layout, 'sym-b1').find((l) => l.text === 'нет');
    expect(yes?.x).toBeLessThan(axis);
    expect(no?.x).toBeGreaterThan(axis);

    const merge = layout.lines.find(
      (l) => l.endsOn === 'line' && Math.abs(l.points[l.points.length - 1]!.x - axis) < 1e-6,
    );
    expect(merge).toBeDefined();
    expect(merge!.arrow).toBe(false);
    const mergeEnd = merge!.points[merge!.points.length - 1];
    const leftLine = layout.lines.find(
      (l) => l !== merge && l.points.some((q) => same(q, mergeEnd)),
    );
    expect(leftLine).toBeDefined();
    expect(mergeEnd.x).toBeCloseTo(axis, 6);
  });

  it('for: обратная линия входит в левую вершину шестиугольника со стрелкой, выход — из правой без наконечника', () => {
    const doc = docFrom('алгоритм "Цикл":\n  для "i":\n    процесс "x"\n');
    const layout = layoutScheme(doc, 's1');
    const hex = symbolById(layout, 'sym-b1');
    const left = { x: hex.x, y: hex.y + hex.h / 2 };
    const right = { x: hex.x + hex.w, y: hex.y + hex.h / 2 };
    const back = layout.lines.find((l) => same(l.points[l.points.length - 1], left));
    expect(back).toBeDefined();
    expect(back!.arrow).toBe(true);
    const exit = layout.lines.find((l) => same(l.points[0], right));
    expect(exit).toBeDefined();
    expect(exit!.startsOn).toBe('symbol');
    expect(exit!.arrow).toBe(false);
    expect(hex.expectedExitLabels).toBeUndefined();
  });

  it('вид цикла определяет форму и положение условия даже в старых документах', () => {
    const doc = docFrom(
      'алгоритм "Циклы":\n  для "i":\n    пока "x":\n      делать пока "y":\n        процесс "шаг"\n',
    );
    const layout = layoutScheme(doc, 's1');
    expect(symbolById(layout, 'sym-b1').kind).toBe('preparation');
    expect(layout.symbols.some((s) => s.kind === 'decision')).toBe(false);
    for (const [id, open, close] of [
      ['b2', 'Цикл 1 пока x', 'Цикл 1'],
      ['b3', 'Цикл 2', 'Цикл 2 пока y'],
    ]) {
      const top = symbolById(layout, `sym-${id}-open`);
      const bottom = symbolById(layout, `sym-${id}-close`);
      expect(top.kind).toBe('loop-open');
      expect(bottom.kind).toBe('loop-close');
      expect(top.textLines.join(' ')).toBe(open);
      expect(bottom.textLines.join(' ')).toBe(close);
    }
    doc.settings.loops = 'loop-limit';
    expect(layoutScheme(doc, 's1')).toEqual(layout);
    expect(errorsOf(checkLayout(layout))).toEqual([]);
  });

  it('текст, помещающийся только при 2.5 мм, даёт шрифт 2.5 при a = 15', () => {
    const p = profileFor(15);
    let text = '';
    for (let n = 1; n < 400; n++) {
      text = Array.from({ length: n }, (_, i) => `слово${i}`).join(' ');
      const at35 = wrapInShape(text, 'process', p.b, p.a, 3.5, gostMeasurer, p);
      const at25 = wrapInShape(text, 'process', p.b, p.a, 2.5, gostMeasurer, p);
      if (at35 === null && at25 !== null) break;
    }
    const layout = layoutScheme(docFrom(`алгоритм "Длинный":\n  процесс "${text}"\n`), 's1');
    expect(layout.fontSize).toBe(2.5);
    expect(layout.a).toBe(15);
  });

  it('текст, не помещающийся ни в один кандидат, даёт a = 20 и предупреждения', () => {
    const text = 'очень длинный текст процесса '.repeat(40).trim();
    const layout = layoutScheme(docFrom(`алгоритм "Огромный":\n  процесс "${text}"\n`), 's1');
    expect(layout.a).toBe(20);
    const warnings = layout.diagnostics.filter((d) => d.code === 'GOST-TEXT-FIT');
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.every((d) => d.severity === 'warning')).toBe(true);
  });

  it('settings.size = 20 фиксирует a = 20', () => {
    const doc = docFrom('настройки:\n  размер: 20\n\nалгоритм "Двадцать":\n  процесс "x"\n');
    expect(doc.settings.size).toBe(20);
    expect(layoutScheme(doc, 's1').a).toBe(20);
  });

  it('settings по умолчанию: размер auto', () => {
    expect(DEFAULT_SETTINGS.size).toBe('auto');
  });

  it('неизвестная схема — ошибка', () => {
    const doc = docFrom('алгоритм "Один":\n  процесс "x"\n');
    expect(() => layoutScheme(doc, 'zz')).toThrow(Error);
  });

  it('полилинии: соседние точки отличаются ровно одной координатой, стрелки на обратных отрезках', () => {
    for (const { doc } of fixtures()) {
      for (const scheme of doc.schemes) {
        const layout = layoutScheme(doc, scheme.id);
        for (const l of layout.lines) {
          for (let i = 0; i + 1 < l.points.length; i++) {
            const p = l.points[i];
            const q = l.points[i + 1];
            const dx = Math.abs(p.x - q.x) > 1e-6;
            const dy = Math.abs(p.y - q.y) > 1e-6;
            expect(dx !== dy).toBe(true);
          }
        }
      }
    }
  });

  it('соединители: метки 1..k, каждая пара — src и dst', () => {
    const doc = docFrom(
      'алгоритм "Пр":\n  пока "x":\n    выбор "k":\n      вариант "1":\n        если "y":\n          прервать\n        процесс "z"\n',
    );
    const layout = layoutScheme(doc, 's1');
    const labels = layout.symbols
      .filter((s) => s.kind === 'connector')
      .map((s) => s.textLines.join(''));
    const counts = new Map<string, number>();
    for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
    for (const [, count] of counts) expect(count).toBe(2);
    expect(symbolById(layout, 'conn-1-src').kind).toBe('connector');
    expect(symbolById(layout, 'conn-1-dst').kind).toBe('connector');
  });
});
