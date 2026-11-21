/// <reference types="vite/client" />
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  layoutScheme,
  parse,
  type Block,
  type GostDocument,
  type Layout,
  type LayoutSlot,
  type Polyline,
} from '../src/index';
import { allSlots } from '../src/edit';
import { terminates } from '../src/model/validate';
import { arbDocument } from './arbitraries';

const sources = import.meta.glob<string>('./fixtures/layout/*.gost', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const EPS = 1e-6;

function fixtures(): Array<{ name: string; doc: GostDocument }> {
  return Object.keys(sources)
    .sort()
    .map((path) => {
      const name = path.slice('./fixtures/layout/'.length, -'.gost'.length);
      const result = parse(sources[path]!);
      if (result.document === undefined) throw new Error(`фикстура ${name} не разбирается`);
      return { name, doc: result.document };
    });
}

function docOf(text: string): GostDocument {
  const result = parse(text);
  if (result.document === undefined)
    throw new Error(`не разбирается: ${JSON.stringify(result.diagnostics)}`);
  return result.document;
}

/** Контейнеры схемы: ownerId|field → блоки (как их перечисляет allSlots). */
function containersOf(doc: GostDocument, schemeId: string): Map<string, Block[]> {
  const out = new Map<string, Block[]>();
  const scheme = doc.schemes.find((s) => s.id === schemeId)!;
  const walk = (owner: string, field: string, blocks: Block[]): void => {
    out.set(`${owner}|${field}`, blocks);
    for (const b of blocks) {
      switch (b.kind) {
        case 'if':
          walk(b.id, 'then', b.then);
          if (b.else !== undefined) walk(b.id, 'else', b.else);
          break;
        case 'for':
        case 'while':
        case 'do-while':
          walk(b.id, 'body', b.body);
          break;
        case 'switch':
          for (const c of b.cases) walk(c.id, 'body', c.body);
          if (b.default !== undefined) walk(b.id, 'default', b.default);
          break;
        default:
          break;
      }
    }
  };
  walk(scheme.id, 'body', scheme.body);
  return out;
}

/** Достижимость ссылки: index < n, либо index = n и последний блок не завершает контейнер. */
function reachable(blocks: Block[], index: number): boolean {
  if (index < blocks.length) return true;
  const last = blocks[blocks.length - 1];
  return last === undefined || !terminates(last);
}

/**
 * Единственный переход в then (вершинная точка вставки). Исключение раздела 7.9: у такого блока нет
 * вертикальной линии, входящей в него, поэтому его точка вставки лежит на горизонтальном отрезке от вершины
 * ромба (принятое решение; геометрия не меняется). Все остальные точки вставки — на вертикальных отрезках.
 * Предикат повторяет условие vertexOf в src/layout/blocks.ts: без else, без invert, без атрибутов у перехода.
 */
function isVertexThen(doc: GostDocument, ownerId: string, field: string): boolean {
  if (field !== 'then') return false;
  let found = false;
  const visit = (blocks: Block[]): void => {
    for (const b of blocks) {
      if (b.id === ownerId && b.kind === 'if') {
        found =
          b.else === undefined &&
          b.invert !== true &&
          b.then.length === 1 &&
          b.then[0].pageBreak !== true &&
          b.then[0].comment === undefined &&
          (b.then[0].kind === 'break' ||
            b.then[0].kind === 'continue' ||
            (b.then[0].kind === 'return' &&
              b.then[0].text === undefined &&
              doc.settings.returnStyle === 'line'));
      }
      if (b.kind === 'if') {
        visit(b.then);
        if (b.else !== undefined) visit(b.else);
      } else if (b.kind === 'for' || b.kind === 'while' || b.kind === 'do-while') visit(b.body);
      else if (b.kind === 'switch') {
        for (const c of b.cases) visit(c.body);
        if (b.default !== undefined) visit(b.default);
      }
    }
  };
  for (const s of doc.schemes) visit(s.body);
  return found;
}

function key(s: { ownerId: string; field: string; index: number }): string {
  return `${s.ownerId}|${s.field}|${s.index}`;
}

function flowSegs(layout: Layout): Array<{ x0: number; y0: number; x1: number; y1: number }> {
  const out: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  for (const l of layout.lines as Polyline[]) {
    if (l.role !== 'flow') continue;
    for (let i = 0; i + 1 < l.points.length; i++) {
      const a = l.points[i];
      const b = l.points[i + 1];
      out.push({
        x0: Math.min(a.x, b.x),
        y0: Math.min(a.y, b.y),
        x1: Math.max(a.x, b.x),
        y1: Math.max(a.y, b.y),
      });
    }
  }
  return out;
}

/** Точка лежит на вертикальном отрезке потока (x совпадает, y внутри отрезка). */
function onVertical(layout: Layout, s: LayoutSlot): boolean {
  return flowSegs(layout).some(
    (g) =>
      Math.abs(g.x0 - g.x1) < EPS &&
      Math.abs(g.x0 - s.x) < EPS &&
      g.y0 - EPS <= s.y &&
      s.y <= g.y1 + EPS,
  );
}

/** Точка лежит на горизонтальном отрезке потока (y совпадает, x внутри отрезка). */
function onHorizontal(layout: Layout, s: LayoutSlot): boolean {
  return flowSegs(layout).some(
    (g) =>
      Math.abs(g.y0 - g.y1) < EPS &&
      Math.abs(g.y0 - s.y) < EPS &&
      g.x0 - EPS <= s.x &&
      s.x <= g.x1 + EPS,
  );
}

/** Свойства для одной схемы: вертикальность (кроме вершинных), расстояние > 1 мм, уникальность, полнота. */
function checkSchemeSlots(doc: GostDocument, schemeId: string): void {
  const layout = layoutScheme(doc, schemeId);
  const slots = layout.slots;
  const keys = slots.map(key);
  expect(new Set(keys).size).toBe(keys.length);
  for (const s of slots) {
    if (isVertexThen(doc, s.ownerId, s.field)) expect(onHorizontal(layout, s), key(s)).toBe(true);
    else expect(onVertical(layout, s), key(s)).toBe(true);
  }
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const d = Math.hypot(slots[i].x - slots[j].x, slots[i].y - slots[j].y);
      expect(d, `${key(slots[i])} и ${key(slots[j])}`).toBeGreaterThan(1);
    }
  }
  // Полнота: ссылки allSlots, достижимые по определению раздела 7.9, — ровно слоты раскладки.
  const containers = containersOf(doc, schemeId);
  const expected = allSlots(doc, schemeId)
    .filter((r) => {
      const blocks = containers.get(`${r.ownerId}|${r.field}`);
      return blocks !== undefined && reachable(blocks, r.index);
    })
    .map(key);
  expect([...keys].sort()).toEqual([...expected].sort());
}

describe('точки вставки: фикстуры', () => {
  for (const { name, doc } of fixtures()) {
    for (const scheme of doc.schemes) {
      it(`${name} / ${scheme.id}: слоты на потоке, > 1 мм, уникальны, совпадают с allSlots`, () => {
        checkSchemeSlots(doc, scheme.id);
      });
    }
  }
});

describe('точки вставки: граничные случаи', () => {
  it('пустые ветки и тела: then/else, тело цикла, колонки switch и «иначе» дают слоты', () => {
    const doc = docOf(
      'алгоритм "E":\n  если "a":\n    пусто\n  иначе:\n    процесс "b"\n  для "i":\n    пусто\n  выбор "k":\n    вариант "1":\n      пусто\n    иначе:\n      пусто\n',
    );
    checkSchemeSlots(doc, 's1');
    const keys = layoutScheme(doc, 's1').slots.map(key);
    expect(keys).toContain('b1|then|0');
    expect(keys).toContain('b1|else|0');
    expect(keys).toContain('b1|else|1');
    expect(keys).toContain('b5|body|0');
  });

  it('первый слот тела схемы — между «Начало» и первым блоком', () => {
    const doc = docOf('алгоритм "F":\n  процесс "x"\n');
    const layout = layoutScheme(doc, 's1');
    const slot = layout.slots.find((s) => s.ownerId === 's1' && s.index === 0)!;
    const start = layout.symbols.find((s) => s.id === 'start')!;
    const first = layout.symbols.find((s) => s.blockId === 'b1')!;
    expect(slot.y).toBeGreaterThan(start.y + start.h);
    expect(slot.y).toBeLessThan(first.y);
  });

  it('конец ветки до слияния и слот после слияния — на разных отрезках', () => {
    const doc = docOf(
      'алгоритм "M":\n  если "a":\n    процесс "x"\n  иначе:\n    процесс "y"\n  процесс "z"\n',
    );
    const layout = layoutScheme(doc, 's1');
    const thenEnd = layout.slots.find(
      (s) => s.ownerId === 'b1' && s.field === 'then' && s.index === 1,
    )!;
    const elseEnd = layout.slots.find(
      (s) => s.ownerId === 'b1' && s.field === 'else' && s.index === 1,
    )!;
    const after = layout.slots.find((s) => s.ownerId === 's1' && s.index === 1)!;
    expect(thenEnd).toBeDefined();
    expect(elseEnd).toBeDefined();
    expect(after).toBeDefined();
    expect(after.y).toBeGreaterThan(thenEnd.y);
    expect(after.y).toBeGreaterThan(elseEnd.y);
  });

  it('последний блок-переход: слота в конец контейнера нет', () => {
    const doc = docOf('алгоритм "J":\n  для "i":\n    процесс "x"\n    продолжить\n');
    const keys = layoutScheme(doc, 's1').slots.map(key);
    expect(keys).toContain('b1|body|1');
    expect(keys).not.toContain('b1|body|2');
    checkSchemeSlots(doc, 's1');
  });

  it('switch и loop-limit: слоты в колонках и телах границы цикла', () => {
    const doc = docOf(
      'настройки:\n  циклы: граница\n\nалгоритм "L":\n  выбор "k":\n    вариант "1":\n      процесс "a"\n    иначе:\n      процесс "b"\n  пока "c":\n    процесс "d"\n',
    );
    checkSchemeSlots(doc, 's1');
    const keys = layoutScheme(doc, 's1').slots.map(key);
    expect(keys).toContain('b2|body|1');
    expect(keys).toContain('b5|body|0');
    expect(keys).toContain('b5|body|1');
  });
});

describe('точки вставки: fast-check', () => {
  it('для случайных корректных документов свойства слотов выполняются', () => {
    fc.assert(
      fc.property(arbDocument(), (doc) => {
        for (const s of doc.schemes) checkSchemeSlots(doc, s.id);
      }),
      { numRuns: 150 },
    );
  });
});
