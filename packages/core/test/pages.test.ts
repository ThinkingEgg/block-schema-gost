import { describe, expect, it } from 'vitest';
import {
  PaginationError,
  checkLayout,
  gostMeasurer,
  layoutScheme,
  paginateScheme,
  parse,
  profileFor,
  renderSvg,
  type Layout,
  type PlacedSymbol,
  type Scheme,
} from '../src/index';

const EPS = 1e-6;

function layoutFor(text: string, schemeId = 's1'): { scheme: Scheme; layout: Layout } {
  const parsed = parse(text);
  expect(parsed.diagnostics).toEqual([]);
  const doc = parsed.document!;
  const scheme = doc.schemes.find((s) => s.id === schemeId)!;
  return { scheme, layout: layoutScheme(doc, schemeId) };
}

function errors(page: Layout, pageIndex: number) {
  return checkLayout(page)
    .filter((d) => d.severity === 'error')
    .filter((d) => d.code !== 'GOST-3.4.1-CONNECTORS')
    .filter((d) => !(pageIndex > 0 && d.code === 'GOST-3.4.2-START'));
}

function checkPageGeometry(pages: readonly Layout[], width: number, height: number): void {
  for (const page of pages) {
    expect(page.width).toBe(width);
    expect(page.height).toBe(height);
    for (const s of page.symbols) {
      expect(s.x).toBeGreaterThanOrEqual(-EPS);
      expect(s.y).toBeGreaterThanOrEqual(-EPS);
      expect(s.x + s.w).toBeLessThanOrEqual(width + EPS);
      expect(s.y + s.h).toBeLessThanOrEqual(height + EPS);
    }
    for (const line of page.lines) {
      expect(line.points.length).toBeGreaterThanOrEqual(2);
      for (const q of line.points) {
        expect(q.x).toBeGreaterThanOrEqual(-EPS);
        expect(q.x).toBeLessThanOrEqual(width + EPS);
        expect(q.y).toBeGreaterThanOrEqual(-EPS);
        expect(q.y).toBeLessThanOrEqual(height + EPS);
      }
    }
    for (const label of page.labels) {
      const w = gostMeasurer.width(label.text, label.fontSize);
      const x0 =
        label.anchor === 'start'
          ? label.x
          : label.anchor === 'middle'
            ? label.x - w / 2
            : label.x - w;
      const x1 =
        label.anchor === 'start'
          ? label.x + w
          : label.anchor === 'middle'
            ? label.x + w / 2
            : label.x;
      expect(x0).toBeGreaterThanOrEqual(-EPS);
      expect(x1).toBeLessThanOrEqual(width + EPS);
      expect(label.y - label.fontSize).toBeGreaterThanOrEqual(-EPS);
      expect(label.y).toBeLessThanOrEqual(height + EPS);
    }
    const svg = renderSvg(page, { padding: 0 });
    expect(svg).toContain(`width="${String(width).replace(/\.0+$/, '')}mm"`);
    expect(svg).toContain(`height="${String(height).replace(/\.0+$/, '')}mm"`);
    expect(svg).toContain(`viewBox="0 0 `);
  }
}

function assertNoSymbolOverlap(page: Layout): void {
  for (let i = 0; i < page.symbols.length; i++) {
    for (let j = i + 1; j < page.symbols.length; j++) {
      const a = page.symbols[i]!;
      const b = page.symbols[j]!;
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(ox > EPS && oy > EPS, `перекрытие ${a.id} и ${b.id}`).toBe(false);
    }
  }
}

function assertConnectorBlockGaps(pages: readonly Layout[], vGap: number): void {
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex]!;
    const blocks = page.symbols.filter(
      (s) => s.id === 'start' || s.id === 'end' || s.blockId !== undefined,
    );
    const connectors = page.symbols.filter(
      (s) =>
        s.kind === 'connector' &&
        s.id.startsWith('conn-') &&
        (s.id.includes('-src') || s.id.includes('-dst')),
    );
    for (const connector of connectors) {
      const overlapX = (a: PlacedSymbol, b: PlacedSymbol): boolean =>
        Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > EPS;
      const top = connector.y;
      const bottom = connector.y + connector.h;
      const below = blocks.filter((s) => overlapX(s, connector) && s.y >= bottom - EPS);
      if (below.length > 0) {
        const nextTop = Math.min(...below.map((s) => s.y));
        expect(
          nextTop - bottom,
          `лист ${pageIndex + 1}: соединитель ${connector.id} прижат к следующему блоку`,
        ).toBeGreaterThanOrEqual(vGap - EPS);
      }
      const above = blocks.filter((s) => overlapX(s, connector) && s.y + s.h <= top + EPS);
      if (above.length > 0) {
        const prevBottom = Math.max(...above.map((s) => s.y + s.h));
        expect(
          top - prevBottom,
          `лист ${pageIndex + 1}: соединитель ${connector.id} прижат к предыдущему блоку`,
        ).toBeGreaterThanOrEqual(vGap - EPS);
      }
    }
  }
}

function newConnectorPairs(pages: readonly Layout[]) {
  const map = new Map<string, Array<{ page: number; symbol: PlacedSymbol }>>();
  pages.forEach((page, pageIndex) => {
    for (const s of page.symbols) {
      if (s.kind !== 'connector' || !s.id.startsWith('conn-')) continue;
      if (!s.id.includes('-src') && !s.id.includes('-dst')) continue;
      const key = s.textLines.join('');
      const list = map.get(key) ?? [];
      list.push({ page: pageIndex, symbol: s });
      map.set(key, list);
    }
  });
  return map;
}

const longChainDsl = (() => {
  const lines = ['алгоритм "Длинная цепочка":'];
  for (let i = 1; i <= 24; i++) lines.push(`  процесс "шаг ${i}"`);
  return `${lines.join('\n')}\n`;
})();

describe('paginateScheme — базовая разбивка', () => {
  it('одна страница: размеры листа, координаты без изменений, исходный Layout не мутируется', () => {
    const { scheme, layout } = layoutFor(
      'алгоритм "Один":\n  ввод "x"\n  процесс "y = x + 1"\n  вывод "y"\n',
    );
    const before = JSON.stringify(layout);
    const pages = paginateScheme(scheme, layout, { width: 210, height: 500, firstPage: 1 });
    expect(pages).toHaveLength(1);
    expect(pages[0]!.width).toBe(210);
    expect(pages[0]!.height).toBe(500);
    expect(pages[0]!.symbols).toEqual(layout.symbols);
    expect(pages[0]!.lines).toEqual(layout.lines);
    expect(pages[0]!.labels).toEqual(layout.labels);
    expect(JSON.stringify(layout)).toBe(before);
    expect(errors(pages[0]!, 0)).toEqual([]);
  });

  it('длинная реальная DSL-схема разбивается на листы без потерь и с парами соединителей', () => {
    const { scheme, layout } = layoutFor(longChainDsl);
    const before = JSON.stringify(layout);
    const width = 190;
    const height = 70;
    const firstPage = 5;
    const pages = paginateScheme(scheme, layout, { width, height, firstPage });
    expect(pages.length).toBeGreaterThan(1);
    expect(JSON.stringify(layout)).toBe(before);
    checkPageGeometry(pages, width, height);
    for (let i = 0; i < pages.length; i++) {
      assertNoSymbolOverlap(pages[i]!);
      expect(errors(pages[i]!, i), `ошибки раскладки на листе ${firstPage + i}`).toEqual([]);
    }

    // Все исходные символы сохранены ровно по одному разу.
    const allSymbols = pages.flatMap((p) => p.symbols);
    const originalIds = layout.symbols.map((s) => s.id);
    for (const id of originalIds) {
      expect(allSymbols.filter((s) => s.id === id)).toHaveLength(1);
    }
    // Все новые метки — пары из двух соединителей на соседних листах, с комментариями-ссылками.
    const labels = new Map<string, Array<{ page: number; symbol: PlacedSymbol }>>();
    for (let p = 0; p < pages.length; p++) {
      for (const s of pages[p]!.symbols) {
        if (s.kind !== 'connector') continue;
        if (originalIds.includes(s.id)) continue;
        const key = s.textLines.join('');
        const list = labels.get(key) ?? [];
        list.push({ page: p, symbol: s });
        labels.set(key, list);
      }
    }
    expect(labels.size).toBeGreaterThan(0);
    for (const [key, list] of labels) {
      expect(list, `метка ${key}`).toHaveLength(2);
      const [a, b] = list;
      expect(Math.abs(a!.page - b!.page)).toBe(1);
      const ids = new Set([a!.symbol.id, b!.symbol.id]);
      expect([...ids].some((id) => id.endsWith('-src'))).toBe(true);
      expect([...ids].some((id) => id.endsWith('-dst'))).toBe(true);
    }

    // Комментарии ссылаются на сквозные номера соседних листов.
    const comments = pages.flatMap((p) => p.symbols.filter((s) => s.kind === 'comment'));
    expect(comments.length).toBe(labels.size * 2);
    for (let p = 0; p < pages.length; p++) {
      const pageComments = pages[p]!.symbols.filter((s) => s.kind === 'comment');
      for (const c of pageComments) {
        const text = c.textLines.join(' ');
        const nums = [...text.matchAll(/лист\s+(\d+)/g)].map((m) => Number(m[1]));
        expect(nums.length).toBeGreaterThan(0);
        const n = nums[0]!;
        expect([firstPage + p - 1, firstPage + p + 1]).toContain(n);
      }
    }
  });

  it('регрессия: pageBreak оставляет зазор vGap от входного соединителя до блока нового листа', () => {
    const { scheme, layout } = layoutFor(
      [
        'алгоритм "Разрыв":',
        '  процесс "первый"',
        '  процесс "второй" [разрыв]',
        '  процесс "третий"',
        '',
      ].join('\n'),
    );
    const width = 210;
    const height = 500;
    const vGap = profileFor(layout.a).vGap;
    const pages = paginateScheme(scheme, layout, { width, height, firstPage: 7 });
    expect(pages).toHaveLength(2);
    checkPageGeometry(pages, width, height);
    assertConnectorBlockGaps(pages, vGap);
    const input = pages[1]!.symbols.find(
      (s) => s.kind === 'connector' && s.id.startsWith('conn-') && s.id.endsWith('-dst'),
    );
    const next = pages[1]!.symbols.find((s) => s.blockId === 'b2');
    expect(input).toBeDefined();
    expect(next).toBeDefined();
    expect(next!.y - (input!.y + input!.h)).toBeGreaterThanOrEqual(vGap - EPS);
    for (let i = 0; i < pages.length; i++) {
      assertNoSymbolOverlap(pages[i]!);
      expect(errors(pages[i]!, i)).toEqual([]);
    }
  });

  it('регрессия: автоматические разрывы учитывают vGap и не обрезают соединители', () => {
    const { scheme, layout } = layoutFor(longChainDsl);
    const width = 190;
    const vGap = profileFor(layout.a).vGap;
    // 70 мм — прежний регресс на входе нового листа; 60.5 мм — тесная высота,
    // на которой без планирования vGap соединитель выхода прижимался к предыдущему блоку.
    for (const height of [70, 60.5]) {
      const pages = paginateScheme(scheme, layout, { width, height, firstPage: 5 });
      expect(pages.length).toBeGreaterThan(1);
      checkPageGeometry(pages, width, height);
      assertConnectorBlockGaps(pages, vGap);
      for (let i = 0; i < pages.length; i++) {
        assertNoSymbolOverlap(pages[i]!);
        expect(
          errors(pages[i]!, i),
          `ошибки раскладки при высоте ${height} на листе ${5 + i}`,
        ).toEqual([]);
      }
    }
  });

  it('pageBreak срабатывает даже когда вся схема помещается, нумерация сквозная', () => {
    const { scheme, layout } = layoutFor(
      [
        'алгоритм "Разрыв":',
        '  процесс "первый"',
        '  процесс "второй" [разрыв]',
        '  процесс "третий"',
        '',
      ].join('\n'),
    );
    const pages = paginateScheme(scheme, layout, { width: 210, height: 500, firstPage: 7 });
    expect(pages).toHaveLength(2);
    checkPageGeometry(pages, 210, 500);
    const pagesOfBlock = new Map<string, number[]>();
    pages.forEach((page, idx) => {
      for (const s of page.symbols) {
        if (s.blockId === undefined) continue;
        const list = pagesOfBlock.get(s.blockId) ?? [];
        list.push(idx);
        pagesOfBlock.set(s.blockId, list);
      }
    });
    expect(pagesOfBlock.get('b1')).toEqual([0]);
    expect(pagesOfBlock.get('b2')).toEqual([1]);
    expect(pagesOfBlock.get('b3')).toEqual([1]);
    const comments = pages.flatMap((p) => p.symbols.filter((s) => s.kind === 'comment'));
    expect(comments.length).toBeGreaterThanOrEqual(2);
    const texts = comments.map((c) => c.textLines.join(' '));
    expect(texts.some((t) => /лист\s+8/.test(t))).toBe(true);
    expect(texts.some((t) => /лист\s+7/.test(t))).toBe(true);
    for (let i = 0; i < pages.length; i++) {
      expect(errors(pages[i]!, i)).toEqual([]);
    }
  });

  it('pageBreak перед самым первым блоком не оставляет пустой лист', () => {
    const { scheme, layout } = layoutFor(
      'алгоритм "Первый разрыв":\n  процесс "a" [разрыв]\n  процесс "b"\n',
    );
    const pages = paginateScheme(scheme, layout, { width: 210, height: 500, firstPage: 1 });
    expect(pages).toHaveLength(2);
    expect(pages[0]!.symbols.some((s) => s.id === 'start')).toBe(true);
    expect(pages[0]!.symbols.some((s) => s.blockId === 'b1')).toBe(false);
    expect(pages[1]!.symbols.some((s) => s.blockId === 'b1')).toBe(true);
    const connectors = pages.map((p) => p.symbols.filter((s) => s.kind === 'connector'));
    expect(connectors[0]!.length).toBeGreaterThanOrEqual(1);
    expect(connectors[1]!.length).toBeGreaterThanOrEqual(1);
  });
});

describe('paginateScheme — сложные схемы', () => {
  it.each([
    ['для "i = 1, n"', true],
    ['пока "i < n"', false],
    ['делать пока "i < n"', false],
  ] as const)(
    'разрыв внутри %s: обратная линия есть только у цикла с параметром',
    (header, expectedUpward) => {
      const dsl = ['алгоритм "Длинный цикл":', '  ввод "n"', `  ${header}:`];
      for (let i = 1; i <= 12; i++) dsl.push(`    процесс "шаг ${i}"`);
      dsl.push('    процесс "i = i + 1"');
      dsl.push('  вывод "i"');
      dsl.push('');
      const { scheme, layout } = layoutFor(dsl.join('\n'));
      const width = 210;
      // У for в полосе разрыва размещаются сразу три потока с выносками и зазорами.
      const height = expectedUpward ? 130 : 80;
      const pages = paginateScheme(scheme, layout, { width, height, firstPage: 1 });
      expect(pages.length).toBeGreaterThan(2);
      checkPageGeometry(pages, width, height);
      for (let i = 0; i < pages.length; i++) {
        assertNoSymbolOverlap(pages[i]!);
        expect(errors(pages[i]!, i)).toEqual([]);
      }
      const pairs = newConnectorPairs(pages);
      let hasUpward = false;
      for (const [label, list] of pairs) {
        if (list.length !== 2) continue;
        expect(list, `метка ${label}`).toHaveLength(2);
        const src = list.find((x) => x.symbol.id.endsWith('-src'));
        const dst = list.find((x) => x.symbol.id.endsWith('-dst'));
        expect(src).toBeDefined();
        expect(dst).toBeDefined();
        if (src!.page > dst!.page) hasUpward = true;
      }
      expect(pairs.size).toBeGreaterThan(0);
      expect(hasUpward).toBe(expectedUpward);
    },
  );

  it('сложная реальная схема all-constructs: переходы, циклы, switch, комментарии', () => {
    const parsed = parse(`
документ "Все конструкции"
настройки:
  циклы: граница
  возврат: терминатор

алгоритм "Сложная":
  ввод "x, y"
  процесс "x + y" [комментарий "сумма"]
  вызов "helper(x)" [комментарий "вызов"]
  процесс "s = 1"
  если "x > 0" [инвертировать]:
    процесс "x = -x"
  иначе если "x == 0":
    пусто
  иначе:
    процесс "x = 0"
  для "i = 0, n - 1":
    если "a[i] < 0":
      прервать
    иначе:
      продолжить
  выбор "z":
    вариант "1" [далее]:
      процесс "t = 1"
    вариант "2":
      прервать
    иначе:
      процесс "t = 0"
  пока "y > 0":
    процесс "y = y - 1"
  вывод "x"
`);
    expect(parsed.diagnostics).toEqual([]);
    const doc = parsed.document!;
    const scheme = doc.schemes[0]!;
    const layout = layoutScheme(doc, scheme.id);
    const pages = paginateScheme(scheme, layout, { width: 220, height: 90, firstPage: 10 });
    expect(pages.length).toBeGreaterThan(1);
    checkPageGeometry(pages, 220, 90);
    for (let i = 0; i < pages.length; i++) {
      assertNoSymbolOverlap(pages[i]!);
      expect(errors(pages[i]!, i)).toEqual([]);
    }
    const allIds = pages.flatMap((p) => p.symbols.map((s) => s.id));
    for (const s of layout.symbols) {
      expect(allIds.filter((id) => id === s.id)).toHaveLength(1);
    }
    const originalConnectorLabels = new Map<string, number>();
    for (const s of layout.symbols) {
      if (s.kind !== 'connector') continue;
      const key = s.textLines.join('');
      originalConnectorLabels.set(key, (originalConnectorLabels.get(key) ?? 0) + 1);
    }
    const globalCounts = new Map<string, number>();
    for (const page of pages) {
      for (const s of page.symbols) {
        if (s.kind !== 'connector') continue;
        const key = s.textLines.join('');
        globalCounts.set(key, (globalCounts.get(key) ?? 0) + 1);
      }
    }
    for (const [key, count] of globalCounts) expect(count, `метка соединителя ${key}`).toBe(2);
    expect(originalConnectorLabels.size).toBeGreaterThan(0);
  });

  it('pageBreak внутри ветви при возможности режется безопасно', () => {
    const { scheme, layout } = layoutFor(
      [
        'алгоритм "Ветка":',
        '  если "x > 0":',
        '    процесс "a"',
        '    процесс "b" [разрыв]',
        '  иначе:',
        '    процесс "c"',
        '  процесс "d"',
        '',
      ].join('\n'),
    );
    const pages = paginateScheme(scheme, layout, { width: 260, height: 500, firstPage: 1 });
    expect(pages.length).toBeGreaterThanOrEqual(2);
    checkPageGeometry(pages, 260, 500);
    const pageOf = new Map<string, number>();
    pages.forEach((page, idx) => {
      for (const s of page.symbols) {
        if (s.blockId !== undefined && !pageOf.has(s.blockId)) pageOf.set(s.blockId, idx);
      }
    });
    expect(pageOf.get('b1')).toBe(0);
    expect(pageOf.get('b2')).toBe(0);
    expect(pageOf.get('b3')).toBe(1);
    for (let i = 0; i < pages.length; i++) {
      assertNoSymbolOverlap(pages[i]!);
      expect(errors(pages[i]!, i)).toEqual([]);
    }
  });
});

describe('paginateScheme — ошибки', () => {
  it('слишком широкая схема — PaginationError с code width', () => {
    const { scheme, layout } = layoutFor(longChainDsl);
    let caught: unknown;
    try {
      paginateScheme(scheme, layout, { width: layout.width - 1, height: 300, firstPage: 1 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PaginationError);
    expect((caught as PaginationError).code).toBe('width');
  });

  it('слишком маленькая высота — PaginationError с code height', () => {
    const { scheme, layout } = layoutFor(longChainDsl);
    let caught: unknown;
    try {
      paginateScheme(scheme, layout, { width: 210, height: 5, firstPage: 1 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PaginationError);
    expect((caught as PaginationError).code).toBe('height');
  });

  it('невозможный pageBreak — PaginationError с code break', () => {
    const longText = 'очень длинный комментарий '.repeat(30).trim();
    const { scheme, layout } = layoutFor(
      [
        'алгоритм "Невозможный разрыв":',
        '  если "x > 0":',
        '    процесс "a"',
        '    процесс "b" [разрыв]',
        '  иначе:',
        `    процесс "c" [комментарий "${longText}"]`,
        '',
      ].join('\n'),
    );
    let caught: unknown;
    try {
      paginateScheme(scheme, layout, { width: 2000, height: 2000, firstPage: 1 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PaginationError);
    expect((caught as PaginationError).code).toBe('break');
  });

  it('невозможная маршрутизация соединителей — PaginationError с code routing', () => {
    const dsl = ['алгоритм "Узкая ширина":', '  для "i = 1, n":'];
    for (let i = 1; i <= 10; i++) dsl.push(`    процесс "шаг ${i}"`);
    dsl.push('');
    const { scheme, layout } = layoutFor(dsl.join('\n'));
    let caught: unknown;
    try {
      paginateScheme(scheme, layout, { width: layout.width, height: 70, firstPage: 1 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PaginationError);
    expect((caught as PaginationError).code).toBe('routing');
  });

  it('PaginationError экспортируется также из pages/index', async () => {
    const pagesModule = await import('../src/pages/index');
    expect(pagesModule.PaginationError).toBe(PaginationError);
    expect(typeof pagesModule.paginateScheme).toBe('function');
  });
});
