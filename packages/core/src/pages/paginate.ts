import { profileFor, type Profile } from '../geometry/profile';
import type {
  Layout,
  LayoutSlot,
  PlacedSymbol,
  Point,
  Polyline,
  TextLabel,
} from '../geometry/types';
import type { Block, ContainerField, Diagnostic, Scheme } from '../model/types';
import { gostMeasurer } from '../text/measure';
import { layoutBand, type BandEntry, type BandLayout, type BandPlacement } from './band';
import { PaginationError } from './error';
import { hasBackwardSegment, isExtraArrowAtDownTurn } from '../layout/lines';

/** Допуск сравнения координат, мм. */
const EPS = 1e-6;
/** Минимальный отступ выбранного разреза от границ безопасного промежутка, мм. */
const CUT_MARGIN = 1e-4;
/** Минимальная ширина безопасного промежутка, допускаемого под разрез, мм. */
const MIN_GAP = 1e-3;

export interface PaginateOptions {
  /** Полезная ширина листа, мм. */
  width: number;
  /** Полезная высота листа, мм. */
  height: number;
  /** Сквозной номер первого листа (с 1). */
  firstPage: number;
}

interface BlockPlace {
  block: Block;
  ownerId: string;
  field: ContainerField;
  index: number;
}

interface Obstacle {
  y0: number;
  y1: number;
}

interface RawCrossing {
  x: number;
  direction: 1 | -1;
  lineIndex: number;
}

interface CutInterval {
  index: number;
  lo: number;
  hi: number;
  planHeight: number | null;
}

interface MandatoryRange {
  lo: number;
  hi: number;
}

interface CrossingRecord {
  key: string;
  label: number;
  x: number;
  direction: 1 | -1;
  srcPage: number;
  dstPage: number;
  upperPlacement: BandPlacement;
  lowerPlacement: BandPlacement;
}

interface CutInfo {
  y: number;
  interval: CutInterval;
  upperBand: BandLayout;
  lowerBand: BandLayout;
  records: CrossingRecord[];
}

interface SelectedCut {
  y: number;
  interval: CutInterval;
}

interface ClipPiece {
  points: Point[];
  startsOriginal: boolean;
  endsOriginal: boolean;
}

function near(p: Point, q: Point): boolean {
  return Math.abs(p.x - q.x) <= EPS && Math.abs(p.y - q.y) <= EPS;
}

function sameY(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPS;
}

function cloneLayoutForPage(layout: Layout, width: number, height: number): Layout {
  return {
    schemeId: layout.schemeId,
    a: layout.a,
    b: layout.b,
    fontSize: layout.fontSize,
    width,
    height,
    symbols: layout.symbols.map((s) => ({ ...s, textLines: [...s.textLines] })),
    lines: layout.lines.map((l) => ({ ...l, points: l.points.map((q) => ({ ...q })) })),
    labels: layout.labels.map((l) => ({ ...l })),
    diagnostics: layout.diagnostics.map((d) => ({ ...d })),
    slots: layout.slots.map((s) => ({ ...s })),
  };
}

function collectBlockPlaces(scheme: Scheme): BlockPlace[] {
  const out: BlockPlace[] = [];
  const walk = (blocks: readonly Block[], ownerId: string, field: ContainerField): void => {
    blocks.forEach((block, index) => {
      out.push({ block, ownerId, field, index });
      switch (block.kind) {
        case 'if':
          walk(block.then, block.id, 'then');
          if (block.else !== undefined) walk(block.else, block.id, 'else');
          break;
        case 'for':
        case 'while':
        case 'do-while':
          walk(block.body, block.id, 'body');
          break;
        case 'switch':
          for (const c of block.cases) walk(c.body, c.id, 'body');
          if (block.default !== undefined) walk(block.default, block.id, 'default');
          break;
        default:
          break;
      }
    });
  };
  walk(scheme.body, scheme.id, 'body');
  return out;
}

function buildObstacles(layout: Layout): Obstacle[] {
  const labelsBySymbol = new Map<string, TextLabel[]>();
  for (const l of layout.labels) {
    const list = labelsBySymbol.get(l.forSymbolId);
    if (list === undefined) labelsBySymbol.set(l.forSymbolId, [l]);
    else list.push(l);
  }
  const symbolIds = new Set(layout.symbols.map((s) => s.id));
  const raw: Obstacle[] = [];
  for (const s of layout.symbols) {
    let y0 = s.y;
    let y1 = s.y + s.h;
    for (const l of labelsBySymbol.get(s.id) ?? []) {
      y0 = Math.min(y0, l.y - l.fontSize);
      y1 = Math.max(y1, l.y);
    }
    raw.push({ y0, y1 });
  }
  // Подписи без найденного символа (на всякий случай) тоже нельзя разрезать.
  for (const l of layout.labels) {
    if (!symbolIds.has(l.forSymbolId)) raw.push({ y0: l.y - l.fontSize, y1: l.y });
  }
  raw.sort((a, b) => a.y0 - b.y0 || a.y1 - b.y1);
  const merged: Obstacle[] = [];
  for (const o of raw) {
    if (o.y1 <= o.y0 + EPS) continue;
    const last = merged[merged.length - 1];
    if (last !== undefined && o.y0 <= last.y1 + EPS) {
      last.y1 = Math.max(last.y1, o.y1);
    } else {
      merged.push({ y0: o.y0, y1: o.y1 });
    }
  }
  return merged;
}

function gapBeforeTop(
  merged: readonly Obstacle[],
  top: number,
  totalHeight: number,
): Obstacle | null {
  let prev = 0;
  for (const o of merged) {
    if (o.y0 <= top + EPS && top <= o.y1 + EPS) {
      const gap = { y0: prev, y1: o.y0 };
      return gap.y1 - gap.y0 > MIN_GAP ? gap : null;
    }
    if (o.y0 > top + EPS) {
      const gap = { y0: prev, y1: o.y0 };
      return gap.y1 - gap.y0 > MIN_GAP ? gap : null;
    }
    prev = Math.max(prev, o.y1);
  }
  const gap = { y0: prev, y1: totalHeight };
  return gap.y1 - gap.y0 > MIN_GAP ? gap : null;
}

function gapContaining(
  merged: readonly Obstacle[],
  y: number,
  totalHeight: number,
): Obstacle | null {
  let prev = 0;
  for (const o of merged) {
    if (y <= o.y0 - EPS) {
      return y > prev + EPS && o.y0 - prev > MIN_GAP ? { y0: prev, y1: o.y0 } : null;
    }
    if (y < o.y1 + EPS && y > o.y0 - EPS) return null;
    prev = Math.max(prev, o.y1);
  }
  return y > prev + EPS && totalHeight - prev > MIN_GAP ? { y0: prev, y1: totalHeight } : null;
}

function blockTopOf(layout: Layout, blockId: string): number | undefined {
  let top = Infinity;
  for (const s of layout.symbols) {
    if (s.blockId !== blockId) continue;
    top = Math.min(top, s.y);
    for (const l of layout.labels) {
      if (l.forSymbolId === s.id) top = Math.min(top, l.y - l.fontSize);
    }
  }
  return Number.isFinite(top) ? top : undefined;
}

function verticalSegmentAt(layout: Layout, x: number, y: number): Obstacle | null {
  for (const line of layout.lines) {
    if (line.role !== 'flow') continue;
    for (let i = 0; i + 1 < line.points.length; i++) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      if (Math.abs(a.x - b.x) > EPS || Math.abs(a.x - x) > EPS) continue;
      const lo = Math.min(a.y, b.y);
      const hi = Math.max(a.y, b.y);
      if (y >= lo - EPS && y <= hi + EPS && hi - lo > EPS) return { y0: lo, y1: hi };
    }
  }
  return null;
}

function forcedRangesFor(
  scheme: Scheme,
  layout: Layout,
  merged: readonly Obstacle[],
): MandatoryRange[] {
  const ranges: MandatoryRange[] = [];
  for (const place of collectBlockPlaces(scheme)) {
    if (place.block.pageBreak !== true) continue;
    const { block, ownerId, field, index } = place;
    const slot = layout.slots.find(
      (s) => s.ownerId === ownerId && s.field === field && s.index === index,
    );
    const top = blockTopOf(layout, block.id);
    if (slot !== undefined) {
      const seg = verticalSegmentAt(layout, slot.x, slot.y);
      if (seg !== null) {
        let lo = Math.max(seg.y0, 0);
        let hi = Math.min(seg.y1, layout.height);
        if (top !== undefined) hi = Math.min(hi, top);
        if (hi - lo > MIN_GAP) {
          ranges.push({ lo, hi });
          continue;
        }
      }
      // Горизонтальный слот (особая ветвь) или отрезок не найден: можно резать только
      // в свободном промежутке, содержащем сам слот.
      const gap = gapContaining(merged, slot.y, layout.height);
      if (gap !== null && (top === undefined || slot.y < top - EPS)) {
        const hi = top === undefined ? gap.y1 : Math.min(gap.y1, top);
        const lo = Math.max(gap.y0, 0);
        if (hi - lo > MIN_GAP) {
          ranges.push({ lo, hi });
          continue;
        }
      }
      throw new PaginationError(
        'break',
        `разрыв перед блоком «${block.id}» пересекает символы или подписи: безопасного горизонтального промежутка нет`,
      );
    }
    if (top === undefined) {
      throw new PaginationError(
        'break',
        `не удалось определить положение блока «${block.id}» для принудительного разрыва`,
      );
    }
    const gap = gapBeforeTop(merged, top, layout.height);
    if (gap === null) {
      throw new PaginationError(
        'break',
        `разрыв перед блоком «${block.id}» невозможно провести безопасно`,
      );
    }
    ranges.push({ lo: Math.max(gap.y0, 0), hi: Math.min(gap.y1, top, layout.height) });
  }

  // Объединение пересекающихся/соприкасающихся обязательных диапазонов.
  ranges.sort((a, b) => a.lo - b.lo || a.hi - b.hi);
  const mergedRanges: MandatoryRange[] = [];
  for (const r of ranges) {
    const last = mergedRanges[mergedRanges.length - 1];
    if (last !== undefined && r.lo <= last.hi + EPS) {
      last.hi = Math.max(last.hi, r.hi);
    } else {
      mergedRanges.push({ ...r });
    }
  }
  return mergedRanges;
}

function crossingsAt(layout: Layout, y: number): RawCrossing[] {
  const out: RawCrossing[] = [];
  for (let li = 0; li < layout.lines.length; li++) {
    const line = layout.lines[li]!;
    if (line.role !== 'flow') continue;
    for (let i = 0; i + 1 < line.points.length; i++) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      if (Math.abs(a.x - b.x) > EPS) continue;
      const lo = Math.min(a.y, b.y);
      const hi = Math.max(a.y, b.y);
      if (y > lo + EPS && y < hi - EPS) {
        out.push({ x: a.x, direction: b.y > a.y ? 1 : -1, lineIndex: li });
      }
    }
  }
  out.sort((a, b) => a.x - b.x || a.direction - b.direction || a.lineIndex - b.lineIndex);
  return out;
}

function buildCutIntervals(
  layout: Layout,
  merged: readonly Obstacle[],
  pageWidth: number,
  p: Profile,
  maxDisplay: number,
  xShift: number,
): CutInterval[] {
  const forbidden = [
    ...new Set(layout.lines.flatMap((l) => l.points.map((q) => Number(q.y.toFixed(9))))),
  ].sort((a, b) => a - b);
  const intervals: CutInterval[] = [];
  const planText = `см. лист ${maxDisplay}`;

  const addGap = (loRaw: number, hiRaw: number): void => {
    const lo = Math.max(0, loRaw);
    const hi = Math.min(layout.height, hiRaw);
    if (hi - lo <= MIN_GAP) return;
    const cuts: number[] = [lo];
    for (const y of forbidden) {
      if (y > lo + EPS && y < hi - EPS) cuts.push(y);
    }
    cuts.push(hi);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i]!;
      const b = cuts[i + 1]!;
      if (b - a <= MIN_GAP) continue;
      const yMid = (a + b) / 2;
      const crossings = crossingsAt(layout, yMid);
      let planHeight: number | null;
      if (crossings.length === 0) {
        planHeight = 0;
      } else {
        const entries: BandEntry[] = crossings.map((c, idx) => ({
          key: `c${idx}`,
          x: c.x + xShift,
          commentText: planText,
        }));
        const top = layoutBand(entries, 'top', pageWidth, p, layout.fontSize, gostMeasurer);
        const bottom = layoutBand(entries, 'bottom', pageWidth, p, layout.fontSize, gostMeasurer);
        planHeight = top === null || bottom === null ? null : Math.max(top.height, bottom.height);
      }
      intervals.push({ index: intervals.length, lo: a, hi: b, planHeight });
    }
  };

  let prev = 0;
  for (const o of merged) {
    addGap(prev, o.y0);
    prev = Math.max(prev, o.y1);
  }
  addGap(prev, layout.height);
  return intervals;
}

interface PickResult {
  y: number;
  interval: CutInterval;
}

function pickCut(
  intervals: readonly CutInterval[],
  afterIndex: number,
  minY: number,
  maxY: number,
  start: number,
  topPlan: number,
  pageHeight: number,
): PickResult | null {
  let best: PickResult | null = null;
  for (const interval of intervals) {
    if (interval.index <= afterIndex) continue;
    if (interval.planHeight === null) continue;
    const capacityMax = start + pageHeight - topPlan - interval.planHeight;
    const low = Math.max(interval.lo, minY, start);
    const high = Math.min(interval.hi, maxY, capacityMax);
    if (high - low <= CUT_MARGIN * 2) continue;
    const y = high - CUT_MARGIN;
    if (y <= low + CUT_MARGIN || y <= start + EPS) continue;
    if (best === null || y > best.y) best = { y, interval };
  }
  return best;
}

function intervalsOverlapping(
  intervals: readonly CutInterval[],
  afterIndex: number,
  lo: number,
  hi: number,
): CutInterval[] {
  return intervals.filter(
    (i) => i.index > afterIndex && Math.min(i.hi, hi) - Math.max(i.lo, lo) > MIN_GAP,
  );
}

function partitionPages(
  layoutHeight: number,
  intervals: readonly CutInterval[],
  mandatory: readonly MandatoryRange[],
  pageHeight: number,
): SelectedCut[] {
  const cuts: SelectedCut[] = [];
  let start = 0;
  let topPlan = 0;
  let lastIndex = -1;
  let guard = intervals.length + 10;

  while (guard-- > 0) {
    let nextMandatory: MandatoryRange | undefined;
    for (const r of mandatory) {
      if (start >= r.lo - EPS && start <= r.hi + EPS) continue;
      if (r.hi <= start + EPS) continue;
      nextMandatory = r;
      break;
    }

    if (nextMandatory !== undefined) {
      const range = nextMandatory;
      const candidates = intervalsOverlapping(intervals, lastIndex, range.lo, range.hi);
      if (candidates.length === 0) {
        throw new PaginationError(
          'break',
          'принудительный разрыв листа нельзя провести по безопасному горизонтальному промежутку',
        );
      }
      const usable = candidates.filter((i) => i.planHeight !== null);
      if (usable.length === 0) {
        throw new PaginationError(
          'routing',
          'для принудительного разрыва листа невозможно разместить соединители и комментарии',
        );
      }
      const picked = pickCut(intervals, lastIndex, range.lo, range.hi, start, topPlan, pageHeight);
      if (picked !== null) {
        cuts.push(picked);
        start = picked.y;
        topPlan = picked.interval.planHeight as number;
        lastIndex = picked.interval.index;
        continue;
      }
      // Не влезает до обязательного разрыва — режем раньше, до range.lo.
      const auto = pickCut(intervals, lastIndex, start, range.lo, start, topPlan, pageHeight);
      if (auto !== null) {
        cuts.push(auto);
        start = auto.y;
        topPlan = auto.interval.planHeight as number;
        lastIndex = auto.interval.index;
        continue;
      }
      const before = intervalsOverlapping(intervals, lastIndex, start, range.lo);
      const beforeUsable = before.filter((i) => i.planHeight !== null);
      if (before.length > 0 && beforeUsable.length === 0) {
        throw new PaginationError(
          'routing',
          'невозможно разместить соединители и комментарии на промежуточном разрыве листа',
        );
      }
      throw new PaginationError(
        'height',
        `содержимое не помещается на лист высотой ${pageHeight} мм до принудительного разрыва`,
      );
    }

    if (topPlan + (layoutHeight - start) <= pageHeight + EPS) {
      return cuts;
    }

    const auto = pickCut(intervals, lastIndex, start, layoutHeight, start, topPlan, pageHeight);
    if (auto !== null) {
      cuts.push(auto);
      start = auto.y;
      topPlan = auto.interval.planHeight as number;
      lastIndex = auto.interval.index;
      continue;
    }
    const rest = intervalsOverlapping(intervals, lastIndex, start, layoutHeight);
    const restUsable = rest.filter((i) => i.planHeight !== null);
    const nearUnroutable = rest.some(
      (i) => i.planHeight === null && i.lo < start + pageHeight + EPS,
    );
    if (nearUnroutable || (rest.length > 0 && restUsable.length === 0)) {
      throw new PaginationError(
        'routing',
        'невозможно разместить соединители и комментарии на разрыве листа',
      );
    }
    throw new PaginationError(
      'height',
      `содержимое не помещается на лист высотой ${pageHeight} мм: нет безопасного горизонтального разрыва`,
    );
  }
  throw new PaginationError('height', 'не удалось разбить схему на листы');
}

function clipPolyline(points: readonly Point[], lo: number, hi: number): ClipPiece[] {
  if (points.length === 0) return [];
  const pieces: Array<{ points: Point[] }> = [];
  let cur: Point[] = [];
  const flush = (): void => {
    if (cur.length >= 2) pieces.push({ points: cur });
    cur = [];
  };
  const append = (p: Point): void => {
    if (cur.length === 0) {
      cur.push({ ...p });
      return;
    }
    const last = cur[cur.length - 1]!;
    if (near(last, p)) return;
    cur.push({ ...p });
  };
  const addSegment = (p0: Point, p1: Point): void => {
    if (near(p0, p1)) return;
    if (cur.length > 0) {
      const last = cur[cur.length - 1]!;
      if (!near(last, p0)) flush();
    }
    append(p0);
    append(p1);
  };

  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const moveX = Math.abs(a.x - b.x) > EPS;
    const moveY = Math.abs(a.y - b.y) > EPS;
    if (moveX && moveY) {
      flush();
      continue;
    }
    if (!moveX && !moveY) continue;
    if (!moveY) {
      if (a.y >= lo - EPS && a.y <= hi + EPS) {
        if (cur.length > 0 && !near(cur[cur.length - 1]!, a)) flush();
        append(a);
        append(b);
      } else {
        flush();
      }
      continue;
    }
    // Вертикальный отрезок.
    const ymin = Math.min(a.y, b.y);
    const ymax = Math.max(a.y, b.y);
    const c0 = Math.max(ymin, lo);
    const c1 = Math.min(ymax, hi);
    if (c1 - c0 <= EPS) {
      flush();
      continue;
    }
    let p0: Point;
    let p1: Point;
    if (b.y > a.y) {
      p0 = { x: a.x, y: c0 };
      p1 = { x: a.x, y: c1 };
    } else {
      p0 = { x: a.x, y: c1 };
      p1 = { x: a.x, y: c0 };
    }
    addSegment(p0, p1);
  }
  flush();

  const firstRaw = points[0]!;
  const lastRaw = points[points.length - 1]!;
  return pieces.map((piece) => ({
    points: piece.points,
    startsOriginal: near(piece.points[0]!, firstRaw),
    endsOriginal: near(piece.points[piece.points.length - 1]!, lastRaw),
  }));
}

function maxNumericConnectorLabel(layout: Layout): number {
  let max = 0;
  for (const s of layout.symbols) {
    if (s.kind !== 'connector') continue;
    const text = s.textLines.join('\n');
    if (/^\d+$/.test(text)) max = Math.max(max, Number(text));
  }
  return max;
}

function findPageForSpan(
  starts: readonly number[],
  ends: readonly number[],
  y0: number,
  y1: number,
): number {
  for (let p = 0; p < starts.length; p++) {
    if (y0 >= starts[p]! - EPS && y1 <= ends[p]! + EPS) return p;
  }
  return -1;
}

function findPageForPoint(starts: readonly number[], ends: readonly number[], y: number): number {
  for (let p = 0; p < starts.length; p++) {
    const last = p === starts.length - 1;
    if (
      y >= starts[p]! - EPS &&
      (y < ends[p]! - EPS || last || (y <= ends[p]! + EPS && p < starts.length - 1 && y < ends[p]!))
    ) {
      return p;
    }
  }
  return starts.length - 1;
}

/**
 * Разбивка раскладочной схемы на листы по горизонтальным безопасным промежуткам.
 *
 * @param scheme модель схемы (нужна для `pageBreak` и соответствия блоков)
 * @param layout раскладка схемы; исходный объект не изменяется
 * @param options размеры полезной области листа и сквозной номер первого листа (с 1)
 */
export function paginateScheme(scheme: Scheme, layout: Layout, options: PaginateOptions): Layout[] {
  const { width, height, firstPage } = options;
  if (!Number.isFinite(width) || width <= 0) {
    throw new PaginationError('width', `некорректная ширина листа: ${String(width)}`);
  }
  if (!Number.isFinite(height) || height <= 0) {
    throw new PaginationError('height', `некорректная высота листа: ${String(height)}`);
  }
  if (!Number.isInteger(firstPage) || firstPage < 1) {
    throw new RangeError(`firstPage должен быть целым числом ≥ 1, получено: ${String(firstPage)}`);
  }
  if (layout.width > width + EPS) {
    throw new PaginationError(
      'width',
      `схема шириной ${layout.width} мм не помещается в полезную ширину листа ${width} мм`,
    );
  }

  const p = profileFor(layout.a);
  const merged = buildObstacles(layout);
  const mandatory = forcedRangesFor(scheme, layout, merged);
  if (mandatory.length === 0 && layout.height <= height + EPS) {
    return [cloneLayoutForPage(layout, width, height)];
  }

  // Количество разрезов не может превысить число безопасных подынтервалов; для оценки
  // ширины номера берём заведомо достаточное число.
  const planMaxDisplay =
    firstPage + Math.max(1, layout.lines.length * 2 + layout.symbols.length) + 1;

  // Горизонтальный сдвиг содержимого: новые соединители на крайней левой линии должны
  // целиком поместиться на листе. Комментарии размещаются справа, поэтому сдвиг минимален.
  let minVerticalX = Infinity;
  for (const line of layout.lines) {
    if (line.role !== 'flow') continue;
    for (let i = 0; i + 1 < line.points.length; i++) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      if (Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) > EPS) {
        minVerticalX = Math.min(minVerticalX, a.x);
      }
    }
  }
  const slack = width - layout.width;
  let xShift = 0;
  if (Number.isFinite(minVerticalX)) {
    const need = Math.max(0, p.connectorD / 2 - minVerticalX);
    if (need > 0) xShift = Math.min(slack, need + (slack > need ? 0.5 : 0));
  }

  const intervals = buildCutIntervals(layout, merged, width, p, planMaxDisplay, xShift);

  const cutsSelected = partitionPages(layout.height, intervals, mandatory, height);
  for (const r of mandatory) {
    if (!cutsSelected.some((c) => c.y >= r.lo - EPS && c.y <= r.hi + EPS)) {
      throw new PaginationError(
        'break',
        'принудительный разрыв листа не попал в безопасный горизонтальный промежуток',
      );
    }
  }
  if (cutsSelected.length === 0) {
    return [cloneLayoutForPage(layout, width, height)];
  }

  // --- Назначаем метки соединителей и раскладываем полосы разрывов. ---
  let nextLabel = maxNumericConnectorLabel(layout) + 1;
  const cuts: CutInfo[] = [];
  for (let k = 0; k < cutsSelected.length; k++) {
    const sel = cutsSelected[k]!;
    const raw = crossingsAt(layout, sel.y);
    const draft = raw.map((r, i) => ({
      key: `c${k}-${i}`,
      label: nextLabel++,
      x: r.x,
      direction: r.direction,
      srcPage: r.direction > 0 ? k : k + 1,
      dstPage: r.direction > 0 ? k + 1 : k,
    }));
    const upperEntries: BandEntry[] = draft.map((d) => ({
      key: d.key,
      x: d.x + xShift,
      commentText: `см. лист ${firstPage + k + 1}`,
    }));
    const lowerEntries: BandEntry[] = draft.map((d) => ({
      key: d.key,
      x: d.x + xShift,
      commentText: `см. лист ${firstPage + k}`,
    }));
    const upperBand = layoutBand(upperEntries, 'bottom', width, p, layout.fontSize, gostMeasurer);
    const lowerBand = layoutBand(lowerEntries, 'top', width, p, layout.fontSize, gostMeasurer);
    if (upperBand === null || lowerBand === null) {
      throw new PaginationError(
        'routing',
        `невозможно разместить соединители и комментарии на разрыве между листами ${firstPage + k} и ${firstPage + k + 1}`,
      );
    }
    const upperMap = new Map(upperBand.placements.map((pl) => [pl.key, pl]));
    const lowerMap = new Map(lowerBand.placements.map((pl) => [pl.key, pl]));
    const records: CrossingRecord[] = draft.map((d) => {
      const upperPlacement = upperMap.get(d.key);
      const lowerPlacement = lowerMap.get(d.key);
      if (upperPlacement === undefined || lowerPlacement === undefined) {
        throw new PaginationError('routing', 'потеряно размещение соединителя на разрыве листа');
      }
      return {
        key: d.key,
        label: d.label,
        x: d.x,
        direction: d.direction,
        srcPage: d.srcPage,
        dstPage: d.dstPage,
        upperPlacement,
        lowerPlacement,
      };
    });
    cuts.push({ y: sel.y, interval: sel.interval, upperBand, lowerBand, records });
  }

  const starts = [0, ...cuts.map((c) => c.y)];
  const ends = [...cuts.map((c) => c.y), layout.height];
  const pageCount = cuts.length + 1;
  const pageMeta = starts.map((s, pIdx) => ({
    start: s,
    end: ends[pIdx]!,
    topBand: pIdx > 0 ? cuts[pIdx - 1]!.lowerBand.height : 0,
    bottomBand: pIdx < cuts.length ? cuts[pIdx]!.upperBand.height : 0,
  }));

  // --- Подготовка обрезки линий по листам. ---
  const counts = new Array<number>(layout.lines.length).fill(0);
  const piecesByPage: Array<Array<{ lineIndex: number; piece: ClipPiece }>> = Array.from(
    { length: pageCount },
    () => [],
  );
  for (let li = 0; li < layout.lines.length; li++) {
    const line = layout.lines[li]!;
    for (let pIdx = 0; pIdx < pageCount; pIdx++) {
      const pieces = clipPolyline(line.points, starts[pIdx]!, ends[pIdx]!);
      for (const piece of pieces) {
        piecesByPage[pIdx]!.push({ lineIndex: li, piece });
        counts[li] = counts[li]! + 1;
      }
    }
  }

  const pagesSymbols: PlacedSymbol[][] = Array.from({ length: pageCount }, () => []);
  const pagesLines: Polyline[][] = Array.from({ length: pageCount }, () => []);
  const pagesLabels: TextLabel[][] = Array.from({ length: pageCount }, () => []);
  const pagesSlots: LayoutSlot[][] = Array.from({ length: pageCount }, () => []);
  const pagesDiagnostics: Diagnostic[][] = Array.from({ length: pageCount }, () => []);

  // --- Исходные символы. ---
  const blockPage = new Map<string, number>();
  for (const s of layout.symbols) {
    const pIdx = findPageForSpan(starts, ends, s.y, s.y + s.h);
    if (pIdx < 0) {
      throw new PaginationError('routing', `символ «${s.id}» пересекает границу листа`);
    }
    const meta = pageMeta[pIdx]!;
    pagesSymbols[pIdx]!.push({
      ...s,
      x: s.x + xShift,
      y: s.y - meta.start + meta.topBand,
      textLines: [...s.textLines],
    });
    if (s.blockId !== undefined && !blockPage.has(s.blockId)) blockPage.set(s.blockId, pIdx);
  }

  // --- Исходные подписи. ---
  for (const l of layout.labels) {
    const y0 = l.y - l.fontSize;
    const pIdx = findPageForSpan(starts, ends, y0, l.y);
    if (pIdx < 0) {
      throw new PaginationError('routing', 'подпись пересекает границу листа');
    }
    const meta = pageMeta[pIdx]!;
    pagesLabels[pIdx]!.push({
      ...l,
      x: l.x + xShift,
      y: l.y - meta.start + meta.topBand,
    });
  }

  // --- Точки вставки (если есть). ---
  for (const slot of layout.slots) {
    if (slot.y < -EPS || slot.y > layout.height + EPS) continue;
    const pIdx = findPageForPoint(starts, ends, slot.y);
    const meta = pageMeta[pIdx]!;
    pagesSlots[pIdx]!.push({
      ...slot,
      x: slot.x + xShift,
      y: slot.y - meta.start + meta.topBand,
    });
  }

  // --- Диагностики: к листу с символом своего блока, иначе к первому листу. ---
  for (const d of layout.diagnostics) {
    const pIdx = d.blockId !== undefined ? (blockPage.get(d.blockId) ?? 0) : 0;
    pagesDiagnostics[pIdx]!.push({ ...d });
  }

  // --- Обрезка линий и подключение к соединителям разрывов. ---
  const nextPart = new Array<number>(layout.lines.length).fill(0);
  const findRecord = (cutIndex: number, direction: 1 | -1, x: number): CrossingRecord => {
    const cut = cuts[cutIndex]!;
    const rec = cut.records.find((r) => r.direction === direction && Math.abs(r.x - x) <= EPS);
    if (rec === undefined) {
      throw new PaginationError(
        'routing',
        `линия на границе листа (x = ${x}) не сопоставлена с соединителем`,
      );
    }
    return rec;
  };

  for (let pIdx = 0; pIdx < pageCount; pIdx++) {
    const meta = pageMeta[pIdx]!;
    const topCutIndex = pIdx > 0 ? pIdx - 1 : -1;
    const bottomCutIndex = pIdx < cuts.length ? pIdx : -1;
    for (const { lineIndex, piece } of piecesByPage[pIdx]!) {
      const line = layout.lines[lineIndex]!;
      const part = nextPart[lineIndex]!;
      nextPart[lineIndex] = part + 1;
      const points: Point[] = piece.points.map((q) => ({
        x: q.x + xShift,
        y: q.y - meta.start + meta.topBand,
      }));
      let startsOn = line.startsOn;
      let endsOn = line.endsOn;

      if (line.role === 'comment') {
        if (!piece.startsOriginal || !piece.endsOriginal) {
          throw new PaginationError('routing', 'выноска комментария пересекает границу листа');
        }
      } else {
        const first = piece.points[0]!;
        const second = piece.points[1]!;
        if (topCutIndex >= 0 && sameY(first.y, cuts[topCutIndex]!.y)) {
          if (second.y <= first.y + EPS) {
            throw new PaginationError(
              'routing',
              'некорректное направление линии на верхней границе листа',
            );
          }
          const rec = findRecord(topCutIndex, 1, first.x);
          const anchorY = rec.lowerPlacement.connector.y + rec.lowerPlacement.connector.h;
          points[0]!.y = anchorY;
          startsOn = 'symbol';
        } else if (bottomCutIndex >= 0 && sameY(first.y, cuts[bottomCutIndex]!.y)) {
          if (second.y >= first.y - EPS) {
            throw new PaginationError(
              'routing',
              'некорректное направление линии на нижней границе листа',
            );
          }
          const rec = findRecord(bottomCutIndex, -1, first.x);
          const offset = height - cuts[bottomCutIndex]!.upperBand.height;
          points[0]!.y = offset + rec.upperPlacement.connector.y;
          startsOn = 'symbol';
        } else if (!piece.startsOriginal) {
          throw new PaginationError(
            'routing',
            'не удалось сопоставить начало линии с разрывом листа',
          );
        }

        const last = piece.points[piece.points.length - 1]!;
        const prev = piece.points[piece.points.length - 2]!;
        const lastLocal = points[points.length - 1]!;
        if (bottomCutIndex >= 0 && sameY(last.y, cuts[bottomCutIndex]!.y)) {
          if (prev.y >= last.y - EPS) {
            throw new PaginationError(
              'routing',
              'некорректное направление линии на нижней границе листа',
            );
          }
          const rec = findRecord(bottomCutIndex, 1, last.x);
          const offset = height - cuts[bottomCutIndex]!.upperBand.height;
          lastLocal.y = offset + rec.upperPlacement.connector.y;
          endsOn = 'symbol';
        } else if (topCutIndex >= 0 && sameY(last.y, cuts[topCutIndex]!.y)) {
          if (prev.y <= last.y + EPS) {
            throw new PaginationError(
              'routing',
              'некорректное направление линии на верхней границе листа',
            );
          }
          const rec = findRecord(topCutIndex, -1, last.x);
          lastLocal.y = rec.lowerPlacement.connector.y + rec.lowerPlacement.connector.h;
          endsOn = 'symbol';
        } else if (!piece.endsOriginal) {
          throw new PaginationError(
            'routing',
            'не удалось сопоставить конец линии с разрывом листа',
          );
        }
      }

      const id = counts[lineIndex] === 1 ? line.id : `${line.id}-p${pIdx + 1}-${part + 1}`;
      const extraAtDownTurn = line.role === 'flow' && isExtraArrowAtDownTurn(line, layout.lines);
      const arrow =
        line.role === 'flow'
          ? !extraAtDownTurn && (hasBackwardSegment(points) || (piece.endsOriginal && line.arrow))
          : false;
      pagesLines[pIdx]!.push({
        ...line,
        id,
        points,
        arrow,
        startsOn,
        endsOn,
      });
    }
  }

  // --- Символы, комментарии и выноски разрывов. ---
  const usedSymbolIds = new Set(layout.symbols.map((s) => s.id));
  const uniqueId = (base: string): string => {
    if (!usedSymbolIds.has(base)) {
      usedSymbolIds.add(base);
      return base;
    }
    let n = 2;
    while (usedSymbolIds.has(`${base}-${n}`)) n++;
    const id = `${base}-${n}`;
    usedSymbolIds.add(id);
    return id;
  };

  const addBandSide = (
    pageIndex: number,
    placement: BandPlacement,
    offsetY: number,
    record: CrossingRecord,
    suffix: 'src' | 'dst',
  ): void => {
    const connectorId = uniqueId(`conn-${record.label}-${suffix}`);
    pagesSymbols[pageIndex]!.push({
      id: connectorId,
      kind: 'connector',
      x: placement.connector.x,
      y: offsetY + placement.connector.y,
      w: placement.connector.w,
      h: placement.connector.h,
      textLines: [String(record.label)],
      fontSize: layout.fontSize,
    });
    const commentId = uniqueId(`page-cmt-${record.label}-${suffix}`);
    pagesSymbols[pageIndex]!.push({
      id: commentId,
      kind: 'comment',
      x: placement.comment.x,
      y: offsetY + placement.comment.y,
      w: placement.comment.w,
      h: placement.comment.h,
      textLines: [...placement.comment.lines],
      fontSize: layout.fontSize,
    });
    pagesLines[pageIndex]!.push({
      id: `page-cmt-line-${record.label}-${suffix}`,
      points: placement.leader.map((q) => ({ x: q.x, y: q.y + offsetY })),
      arrow: false,
      role: 'comment',
      startsOn: 'symbol',
      endsOn: 'symbol',
    });
  };

  for (let k = 0; k < cuts.length; k++) {
    const cut = cuts[k]!;
    const upperPage = k;
    const lowerPage = k + 1;
    const upperOffset = height - cut.upperBand.height;
    const lowerOffset = 0;
    for (const rec of cut.records) {
      const upperSuffix: 'src' | 'dst' = rec.srcPage === upperPage ? 'src' : 'dst';
      const lowerSuffix: 'src' | 'dst' = rec.srcPage === lowerPage ? 'src' : 'dst';
      addBandSide(upperPage, rec.upperPlacement, upperOffset, rec, upperSuffix);
      addBandSide(lowerPage, rec.lowerPlacement, lowerOffset, rec, lowerSuffix);
    }
  }

  // --- Финальные Layout листов. ---
  const pages: Layout[] = [];
  for (let pIdx = 0; pIdx < pageCount; pIdx++) {
    const meta = pageMeta[pIdx]!;
    const contentHeight = meta.end - meta.start;
    if (meta.topBand + contentHeight + meta.bottomBand > height + 1e-3) {
      throw new PaginationError(
        'height',
        `лист ${firstPage + pIdx}: содержимое с полосами разрывов не помещается в высоту ${height} мм`,
      );
    }
    pages.push({
      schemeId: layout.schemeId,
      a: layout.a,
      b: layout.b,
      fontSize: layout.fontSize,
      width,
      height,
      symbols: pagesSymbols[pIdx]!,
      lines: pagesLines[pIdx]!,
      labels: pagesLabels[pIdx]!,
      diagnostics: pagesDiagnostics[pIdx]!,
      slots: pagesSlots[pIdx]!,
    });
  }
  return pages;
}
