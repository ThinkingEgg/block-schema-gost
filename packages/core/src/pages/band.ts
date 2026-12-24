import type { Profile } from '../geometry/profile';
import type { Point } from '../geometry/types';
import type { TextMeasurer } from '../text/measure';
import { commentSize, wrapToWidth } from '../text/wrap';

/** Допуск сравнения координат, мм. */
const EPS = 1e-6;
/** Зазор между коннектором и комментарием в компактной раскладке, мм. */
const SIDE_GAP = 1;
/** Вертикальный зазор между строками комментариев при вынужденной укладке, мм. */
const ROW_GAP = 1;

export interface BandEntry {
  key: string;
  x: number;
  commentText: string;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BandComment {
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
}

/** Размещение одного коннектора, его комментария и выноски в локальных координатах полосы [0,height]. */
export interface BandPlacement {
  key: string;
  connector: Rect;
  comment: BandComment;
  leader: Point[];
}

export interface BandLayout {
  height: number;
  placements: BandPlacement[];
}

interface SizedComment {
  lines: string[];
  w: number;
  h: number;
}

/**
 * Размер комментария, вписанного в доступную ширину (без переноса, если текст помещается).
 * null — даже один символ не помещается в отведённую ширину.
 */
function sizeComment(
  text: string,
  availableBoxWidth: number,
  fontSize: number,
  p: Profile,
  m: TextMeasurer,
): SizedComment | null {
  const availableText = availableBoxWidth - p.commentBracket - p.pad;
  if (availableText <= EPS) return null;
  const textWidth = m.width(text, fontSize);
  const lines =
    textWidth <= availableText + EPS ? [text] : wrapToWidth(text, availableText, fontSize, m);
  const size = commentSize(lines, fontSize, m, p);
  if (size.w > availableBoxWidth + EPS) return null;
  return { lines, w: size.w, h: size.h };
}

function segmentEntersRect(a: Point, b: Point, r: Rect): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return maxX > r.x + EPS && minX < r.x + r.w - EPS && maxY > r.y + EPS && minY < r.y + r.h - EPS;
}

function segmentsTouch(a: Point, b: Point, c: Point, d: Point): boolean {
  const x1 = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
  const x2 = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
  const y1 = Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
  const y2 = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
  return x2 >= x1 - EPS && y2 >= y1 - EPS;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ox > EPS && oy > EPS;
}

interface ValidationInput {
  pageWidth: number;
  height: number;
  side: 'top' | 'bottom';
  connectors: Array<{ key: string; rect: Rect }>;
  comments: Array<{ key: string; rect: Rect }>;
  leaders: Array<{ key: string; points: Point[] }>;
  stubs: Array<{ key: string; points: Point[] }>;
}

/** Проверка, что сгенерированные символы и линии полосы не пересекаются и влезают в лист. */
function validateBand(input: ValidationInput): boolean {
  const symbols: Rect[] = [
    ...input.connectors.map((c) => c.rect),
    ...input.comments.map((c) => c.rect),
  ];
  for (const r of symbols) {
    if (r.x < -EPS || r.y < -EPS) return false;
    if (r.x + r.w > input.pageWidth + EPS) return false;
    if (r.y + r.h > input.height + EPS) return false;
  }
  for (let i = 0; i < symbols.length; i++) {
    for (let j = i + 1; j < symbols.length; j++) {
      if (rectsOverlap(symbols[i]!, symbols[j]!)) return false;
    }
  }

  const lines: Array<{ key: string; points: Point[]; kind: 'leader' | 'stub' }> = [
    ...input.leaders.map((l) => ({ ...l, kind: 'leader' as const })),
    ...input.stubs.map((l) => ({ ...l, kind: 'stub' as const })),
  ];
  for (const line of lines) {
    for (let i = 0; i + 1 < line.points.length; i++) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      if (Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS) return false;
      for (const r of symbols) {
        if (segmentEntersRect(a, b, r)) return false;
      }
    }
  }
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      for (let a = 0; a + 1 < lines[i]!.points.length; a++) {
        for (let b = 0; b + 1 < lines[j]!.points.length; b++) {
          if (
            segmentsTouch(
              lines[i]!.points[a]!,
              lines[i]!.points[a + 1]!,
              lines[j]!.points[b]!,
              lines[j]!.points[b + 1]!,
            )
          ) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

function buildStubs(
  side: 'top' | 'bottom',
  height: number,
  connectors: Array<{ key: string; rect: Rect }>,
  d: number,
): Array<{ key: string; points: Point[] }> {
  const out: Array<{ key: string; points: Point[] }> = [];
  for (const c of connectors) {
    const cx = c.rect.x + d / 2;
    if (side === 'top') {
      const anchor = c.rect.y + d;
      if (height - anchor > EPS) {
        out.push({
          key: c.key,
          points: [
            { x: cx, y: anchor },
            { x: cx, y: height },
          ],
        });
      }
    } else {
      const anchor = c.rect.y;
      if (anchor > EPS) {
        out.push({
          key: c.key,
          points: [
            { x: cx, y: 0 },
            { x: cx, y: anchor },
          ],
        });
      }
    }
  }
  return out;
}

/**
 * Раскладка полосы разрыва: коннекторы на фиксированных x, к каждому — комментарий со ссылкой
 * на соседний лист. Сначала пробуется компактная раскладка (комментарии справа от коннекторов),
 * затем — укладка комментариев отдельными строками наружу от содержимого.
 *
 * Локальные координаты полосы: y = 0 — внешний край листа, y = height — сторона содержимого
 * (для верхней полосы); для нижней полосы функция возвращает локальные координаты, которые
 * вызывающий код сдвигает на H − height. Поэтому при side = 'bottom' строка коннекторов
 * отступает от y = 0 (сторона содержимого) на p.vGap, а комментарии уходят вниз.
 * Для side = 'top' симметричный зазор p.vGap оставлен у y = height (сторона содержимого).
 */
export function layoutBand(
  entries: readonly BandEntry[],
  side: 'top' | 'bottom',
  pageWidth: number,
  p: Profile,
  fontSize: number,
  measurer: TextMeasurer,
): BandLayout | null {
  if (entries.length === 0) return { height: 0, placements: [] };
  const d = p.connectorD;
  // Зазор между коннектором и содержимым листа, мм. Для верхней полосы (она расположена
  // над содержимым) он добавляется снизу, для нижней — сверху.
  const contentGap = p.vGap;
  const shiftY = side === 'top' ? 0 : contentGap;
  const sorted = [...entries].sort((a, b) => a.x - b.x || a.key.localeCompare(b.key));

  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i]!;
    if (e.x - d / 2 < -EPS || e.x + d / 2 > pageWidth + EPS) return null;
    if (i > 0) {
      const prev = sorted[i - 1]!;
      if (e.x - prev.x < d - EPS) return null;
    }
  }

  const sized: Array<SizedComment> = [];
  for (const e of sorted) {
    const available = pageWidth - (e.x + d / 2);
    const s = sizeComment(e.commentText, available, fontSize, p, measurer);
    if (s === null) return null;
    sized.push(s);
  }

  const tryCompact = (sizes: readonly SizedComment[]): BandLayout | null => {
    const compactHeight = Math.max(d, ...sizes.map((s) => s.h));
    const compactCy = shiftY + compactHeight / 2;
    const totalHeight = compactHeight + contentGap;
    const compactConnectors = sorted.map((e) => ({
      key: e.key,
      rect: { x: e.x - d / 2, y: compactCy - d / 2, w: d, h: d },
    }));
    const compactComments: Array<{ key: string; rect: Rect; lines: string[] }> = [];
    const compactLeaders: Array<{ key: string; points: Point[] }> = [];
    for (let i = 0; i < sorted.length; i++) {
      const e = sorted[i]!;
      const s = sizes[i]!;
      const x = e.x + d / 2 + SIDE_GAP;
      const y = compactCy - s.h / 2;
      compactComments.push({ key: e.key, rect: { x, y, w: s.w, h: s.h }, lines: s.lines });
      compactLeaders.push({
        key: e.key,
        points: [
          { x: e.x + d / 2, y: compactCy },
          { x, y: compactCy },
        ],
      });
    }
    if (
      !validateBand({
        pageWidth,
        height: totalHeight,
        side,
        connectors: compactConnectors,
        comments: compactComments.map((c) => ({ key: c.key, rect: c.rect })),
        leaders: compactLeaders,
        stubs: buildStubs(side, totalHeight, compactConnectors, d),
      })
    ) {
      return null;
    }
    const byKey = new Map<string, BandPlacement>();
    for (let i = 0; i < sorted.length; i++) {
      const key = sorted[i]!.key;
      const connector = compactConnectors[i]!.rect;
      const c = compactComments[i]!;
      byKey.set(key, {
        key,
        connector,
        comment: { ...c.rect, lines: c.lines },
        leader: compactLeaders[i]!.points,
      });
    }
    return { height: totalHeight, placements: sorted.map((e) => byKey.get(e.key)!) };
  };

  // Самый компактный вариант: комментарии справа от коннекторов в один ряд. Если текст не
  // помещается в промежуток до следующего коннектора, он переносится по ширине этого промежутка.
  let naturalCompact: BandLayout | null = tryCompact(sized);
  let wrappedCompact: BandLayout | null = null;
  if (naturalCompact === null) {
    const wrappedSizes: Array<SizedComment | null> = sorted.map((e, i) => {
      const left = e.x + d / 2 + SIDE_GAP;
      const right = i + 1 < sorted.length ? sorted[i + 1]!.x - d / 2 : pageWidth;
      return sizeComment(e.commentText, right - left, fontSize, p, measurer);
    });
    if (wrappedSizes.every((s): s is SizedComment => s !== null)) {
      wrappedCompact = tryCompact(wrappedSizes as SizedComment[]);
    }
  }
  const compactCandidates = [naturalCompact, wrappedCompact].filter(
    (x): x is BandLayout => x !== null,
  );
  if (compactCandidates.length > 0) {
    compactCandidates.sort((a, b) => a.height - b.height);
    naturalCompact = compactCandidates[0]!;
  }

  // --- Укладка по строкам: коннекторы у стороны содержимого, комментарии — наружу. ---
  const rowHeights = sized.map((s) => s.h);
  const stackHeight = d + rowHeights.reduce((a, b) => a + b, 0) + entries.length * ROW_GAP;
  const totalStackHeight = stackHeight + contentGap;
  const connectors = sorted.map((e) => ({
    key: e.key,
    rect: {
      x: e.x - d / 2,
      y: (side === 'top' ? stackHeight - d : 0) + shiftY,
      w: d,
      h: d,
    },
  }));
  const comments: Array<{ key: string; rect: Rect; lines: string[] }> = [];
  const leaders: Array<{ key: string; points: Point[] }> = [];

  if (side === 'top') {
    // Строки сверху вниз — по возрастанию x; левый комментарий выше, чтобы вертикальные
    // выноски не пересекали чужие прямоугольники.
    let nextBottom = stackHeight - d - ROW_GAP;
    const centers = new Array<number>(sorted.length).fill(0);
    for (let i = sorted.length - 1; i >= 0; i--) {
      const h = rowHeights[i]!;
      centers[i] = nextBottom - h / 2;
      nextBottom -= h + ROW_GAP;
    }
    for (let i = 0; i < sorted.length; i++) {
      const e = sorted[i]!;
      const s = sized[i]!;
      const x = e.x + d / 2;
      const cy = centers[i]!;
      comments.push({ key: e.key, rect: { x, y: cy - s.h / 2, w: s.w, h: s.h }, lines: s.lines });
      leaders.push({
        key: e.key,
        points: [
          { x: e.x, y: stackHeight - d },
          { x: e.x, y: cy },
          { x, y: cy },
        ],
      });
    }
  } else {
    // Снизу вверх: ближайшая к коннекторам строка — у самого правого коннектора.
    const descending = [...sorted].reverse();
    let nextTop = d + ROW_GAP;
    const centers = new Map<string, number>();
    for (const e of descending) {
      const idx = sorted.findIndex((s) => s.key === e.key);
      const h = rowHeights[idx]!;
      const cy = nextTop + h / 2;
      centers.set(e.key, cy);
      nextTop += h + ROW_GAP;
    }
    for (let i = 0; i < sorted.length; i++) {
      const e = sorted[i]!;
      const s = sized[i]!;
      const x = e.x + d / 2;
      const cy = centers.get(e.key)!;
      comments.push({
        key: e.key,
        rect: { x, y: cy - s.h / 2 + shiftY, w: s.w, h: s.h },
        lines: s.lines,
      });
      leaders.push({
        key: e.key,
        points: [
          { x: e.x, y: d + shiftY },
          { x: e.x, y: cy + shiftY },
          { x, y: cy + shiftY },
        ],
      });
    }
  }

  const valid = validateBand({
    pageWidth,
    height: totalStackHeight,
    side,
    connectors,
    comments: comments.map((c) => ({ key: c.key, rect: c.rect })),
    leaders,
    stubs: buildStubs(side, totalStackHeight, connectors, d),
  });
  if (valid) {
    const byKey = new Map<string, BandPlacement>();
    for (let i = 0; i < sorted.length; i++) {
      const key = sorted[i]!.key;
      const c = comments[i]!;
      byKey.set(key, {
        key,
        connector: connectors[i]!.rect,
        comment: { ...c.rect, lines: c.lines },
        leader: leaders[i]!.points,
      });
    }
    const stacked: BandLayout = {
      height: totalStackHeight,
      placements: sorted.map((e) => byKey.get(e.key)!),
    };
    if (naturalCompact === null || stacked.height < naturalCompact.height) return stacked;
  }
  return naturalCompact;
}
