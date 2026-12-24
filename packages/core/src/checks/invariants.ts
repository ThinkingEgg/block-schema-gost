import type { Diagnostic } from '../model/types';
import { LINE_STEP, MIN_OUTPUT_FONT, OUTPUT_WIDTH_FACTOR, profileFor } from '../geometry/profile';
import { anchors, innerSpan } from '../geometry/shapes';
import type {
  Layout,
  PlacedSymbol,
  Point,
  Polyline,
  SymbolKind,
  TextLabel,
} from '../geometry/types';
import type { TextMeasurer } from '../text/measure';
import { textBlockHeight } from '../text/wrap';
import { hasBackwardSegment, isExtraArrowAtDownTurn } from '../layout/lines';

/** Допуск для всех сравнений координат, мм (раздел 9). */
export const EPS = 1e-6;

/** Идентификаторы правил (раздел 9). */
export const RULE_IDS = {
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

type Severity = Diagnostic['severity'];

function diag(code: string, severity: Severity, message: string, blockId?: string): Diagnostic {
  const out: Diagnostic = { severity, code, message };
  if (blockId !== undefined) out.blockId = blockId;
  return out;
}

/** Число в сообщении: не более трёх знаков после запятой. */
function num(n: number): string {
  return String(Number(n.toFixed(3)));
}

function at(p: Point): string {
  return `(${num(p.x)}, ${num(p.y)})`;
}

function first(line: Polyline): Point {
  return line.points[0];
}

function last(line: Polyline): Point {
  return line.points[line.points.length - 1];
}

function near(p: Point, q: Point): boolean {
  return Math.abs(p.x - q.x) <= EPS && Math.abs(p.y - q.y) <= EPS;
}

/** Отрезок ломаной между точками points[index] и points[index + 1]. */
interface Segment {
  line: Polyline;
  index: number;
  a: Point;
  b: Point;
}

/** Отрезки линии. У линии с одной точкой отрезков нет (это нарушение 4.2, проверяет checkOrtho). */
function segmentsOf(line: Polyline): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i + 1 < line.points.length; i++) {
    out.push({ line, index: i, a: line.points[i], b: line.points[i + 1] });
  }
  return out;
}

// ---- GOST-4.1.3-SIZE ----

/** Ожидаемый габарит символа (4.1.3): основные b × a, терминатор b × 0.5a, соединитель 0.5a × 0.5a. */
function expectedSize(kind: SymbolKind, a: number, b: number): { w: number; h: number } {
  switch (kind) {
    case 'terminator':
      return { w: b, h: 0.5 * a };
    case 'connector':
      return { w: 0.5 * a, h: 0.5 * a };
    default:
      return { w: b, h: a };
  }
}

export function checkSize(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  const { a, b } = layout;
  if (Math.abs(b - 1.5 * a) > EPS) {
    out.push(
      diag(
        RULE_IDS.size,
        'error',
        `схема «${layout.schemeId}»: ширина символа b = ${num(b)} мм, ожидается 1.5·a = ${num(1.5 * a)} мм`,
      ),
    );
  }
  for (const s of layout.symbols) {
    if (s.kind === 'comment') continue;
    const want = expectedSize(s.kind, a, b);
    if (s.kind === 'data' && s.expandedOutput) {
      want.w *= OUTPUT_WIDTH_FACTOR;
      if (s.fontSize === MIN_OUTPUT_FONT) {
        want.h = Math.max(
          a,
          textBlockHeight(s.textLines.length, s.fontSize) + 2 * profileFor(a).pad,
        );
      }
    }
    if (Math.abs(s.w - want.w) > EPS || Math.abs(s.h - want.h) > EPS) {
      out.push(
        diag(
          RULE_IDS.size,
          'error',
          `символ «${s.id}» (${s.kind}) имеет размер ${num(s.w)} × ${num(s.h)} мм, ожидается ${num(want.w)} × ${num(want.h)} мм`,
          s.blockId,
        ),
      );
    }
  }
  return out;
}

// ---- GOST-4.2-ORTHO ----

export function checkOrtho(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const line of layout.lines) {
    if (line.points.length < 2) {
      out.push(
        diag(
          RULE_IDS.ortho,
          'error',
          `линия «${line.id}» содержит ${line.points.length} точку, нужно не меньше двух`,
        ),
      );
      continue;
    }
    for (const s of segmentsOf(line)) {
      const moveX = Math.abs(s.b.x - s.a.x) > EPS;
      const moveY = Math.abs(s.b.y - s.a.y) > EPS;
      if (moveX && moveY) {
        out.push(
          diag(
            RULE_IDS.ortho,
            'error',
            `линия «${line.id}»: отрезок ${s.index + 1} ${at(s.a)} – ${at(s.b)} не горизонтален и не вертикален`,
          ),
        );
      } else if (!moveX && !moveY) {
        out.push(
          diag(
            RULE_IDS.ortho,
            'error',
            `линия «${line.id}»: отрезок ${s.index + 1} имеет нулевую длину в точке ${at(s.a)}`,
          ),
        );
      }
    }
    checkTurns(line, out);
  }
  return out;
}

/** Ось отрезка: 'x' — горизонтальный, 'y' — вертикальный, null — не ортогонален или нулевой длины. */
function axisOf(s: Segment): 'x' | 'y' | null {
  const moveX = Math.abs(s.b.x - s.a.x) > EPS;
  const moveY = Math.abs(s.b.y - s.a.y) > EPS;
  if (moveX === moveY) return null;
  return moveX ? 'x' : 'y';
}

/** Смещение отрезка вдоль его оси (со знаком). */
function delta(s: Segment, axis: 'x' | 'y'): number {
  return axis === 'x' ? s.b.x - s.a.x : s.b.y - s.a.y;
}

/**
 * Соседние отрезки линии поворачивают на 90°: продолжение по той же оси (лишняя точка)
 * и возврат назад по той же прямой — нарушения 3.3.1.1.
 */
function checkTurns(line: Polyline, out: Diagnostic[]): void {
  const segs = segmentsOf(line);
  for (let i = 0; i + 1 < segs.length; i++) {
    const axis = axisOf(segs[i]);
    if (axis === null || axis !== axisOf(segs[i + 1])) continue;
    const reversal = delta(segs[i], axis) * delta(segs[i + 1], axis) < 0;
    const kind = reversal
      ? 'возврат назад по той же прямой'
      : 'продолжение по той же прямой (лишняя точка)';
    out.push(
      diag(RULE_IDS.ortho, 'error', `линия «${line.id}»: отрезки ${i + 1} и ${i + 2} — ${kind}`),
    );
  }
}

// ---- GOST-LINE-ENDPOINTS ----

/** Точка лежит на отрезке (концы включены) с допуском EPS. Отрезки линий ортогональны. */
function onSegment(p: Point, s: Segment): boolean {
  return (
    p.x >= Math.min(s.a.x, s.b.x) - EPS &&
    p.x <= Math.max(s.a.x, s.b.x) + EPS &&
    p.y >= Math.min(s.a.y, s.b.y) - EPS &&
    p.y <= Math.max(s.a.y, s.b.y) + EPS
  );
}

export function checkLineEndpoints(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  const drawn = layout.lines.filter((l) => l.points.length >= 2);
  const profile = profileFor(layout.a);
  const anchorPoints = layout.symbols.flatMap((s) => Object.values(anchors(s, profile)));

  for (const P of drawn) {
    const start = first(P);
    const end = last(P);
    const others = drawn.filter((q) => q !== P);

    if (P.startsOn === 'symbol' && !anchorPoints.some((a) => near(a, start))) {
      out.push(
        diag(
          RULE_IDS.lineEndpoints,
          'error',
          `линия «${P.id}»: начало ${at(start)} не совпадает ни с одной точкой подключения символа`,
        ),
      );
    }
    if (P.endsOn === 'symbol' && !anchorPoints.some((a) => near(a, end))) {
      out.push(
        diag(
          RULE_IDS.lineEndpoints,
          'error',
          `линия «${P.id}»: конец ${at(end)} не совпадает ни с одной точкой подключения символа`,
        ),
      );
    }
    if (
      P.startsOn === 'line' &&
      !others.some((q) => segmentsOf(q).some((s) => onSegment(start, s)))
    ) {
      out.push(
        diag(
          RULE_IDS.lineEndpoints,
          'error',
          `линия «${P.id}»: начало ${at(start)} не лежит на отрезке другой линии`,
        ),
      );
    }
    if (P.endsOn === 'line' && !others.some((q) => segmentsOf(q).some((s) => onSegment(end, s)))) {
      out.push(
        diag(
          RULE_IDS.lineEndpoints,
          'error',
          `линия «${P.id}»: конец ${at(end)} не лежит на отрезке другой линии`,
        ),
      );
    }
    if (P.endsOn === 'free') {
      const partners = others.filter((q) => q.startsOn === 'free' && near(first(q), end)).length;
      if (partners !== 1) {
        out.push(
          diag(
            RULE_IDS.lineEndpoints,
            'error',
            `линия «${P.id}»: свободный конец ${at(end)} должен продолжаться ровно одной линией со свободным началом, найдено: ${partners}`,
          ),
        );
      }
    }
    if (P.startsOn === 'free') {
      const partners = others.filter((q) => q.endsOn === 'free' && near(last(q), start)).length;
      if (partners !== 1) {
        out.push(
          diag(
            RULE_IDS.lineEndpoints,
            'error',
            `линия «${P.id}»: свободное начало ${at(start)} должно приходить ровно от одной линии со свободным концом, найдено: ${partners}`,
          ),
        );
      }
    }
  }
  return out;
}

// ---- GOST-FLOW-CONNECTED ----

export function checkFlowConnected(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  const drawn = layout.lines.filter((l) => l.points.length >= 2);
  const flows = drawn.filter((l) => l.role === 'flow');
  const profile = profileFor(layout.a);

  for (const s of layout.symbols) {
    const points = Object.values(anchors(s, profile));
    const atAnchor = (p: Point): boolean => points.some((a) => near(a, p));
    const label = `символ «${s.id}» (${s.kind})`;
    const fail = (expected: string, found: string): void => {
      out.push(
        diag(
          RULE_IDS.flowConnected,
          'error',
          `${label}: ${found}; ожидается ${expected}`,
          s.blockId,
        ),
      );
    };

    const incoming = flows.filter((l) => l.endsOn === 'symbol' && atAnchor(last(l))).length;
    const outgoing = flows.filter((l) => l.startsOn === 'symbol' && atAnchor(first(l))).length;
    const counts = `входящих линий ${incoming}, исходящих ${outgoing}`;

    if (s.id === 'start') {
      if (incoming !== 0 || outgoing !== 1) fail('0 входящих и 1 исходящая', counts);
    } else if (s.kind === 'terminator') {
      if (incoming < 1 || outgoing !== 0) fail('не меньше 1 входящей и 0 исходящих', counts);
    } else if (s.kind === 'connector') {
      const ok = (incoming === 1 && outgoing === 0) || (incoming === 0 && outgoing === 1);
      if (!ok) fail('1 входящая и 0 исходящих или 0 входящих и 1 исходящая', counts);
    } else if (s.kind === 'comment') {
      const leaders = drawn.filter(
        (l) => l.role === 'comment' && near(last(l), anchors(s, profile).left),
      ).length;
      const touching = flows.filter((l) => atAnchor(first(l)) || atAnchor(last(l))).length;
      if (leaders !== 1 || touching > 0) {
        fail(
          'ровно одна выноска, оканчивающаяся в левой точке, и ни одной линии потока',
          `выносок ${leaders}, линий потока у символа ${touching}`,
        );
      }
    } else if (incoming < 1 || outgoing < 1) {
      fail('не меньше 1 входящей и 1 исходящей линии', counts);
    }
  }
  return out;
}

// ---- GOST-4.2.1-ARROW ----

export function checkArrow(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const line of layout.lines) {
    if (line.role !== 'flow') continue;
    const extra = isExtraArrowAtDownTurn(line, layout.lines);
    if (extra) {
      if (line.arrow) {
        out.push(
          diag(
            RULE_IDS.arrow,
            'error',
            `линия «${line.id}»: лишняя стрелка в точке поворота вниз (отрезок влево, затем вниз)`,
          ),
        );
      }
      continue;
    }
    if (line.arrow) continue;
    if (hasBackwardSegment(line.points)) {
      out.push(
        diag(
          RULE_IDS.arrow,
          'error',
          `линия «${line.id}» идёт справа налево или снизу вверх, но стрелка не задана`,
        ),
      );
    }
  }
  return out;
}

// ---- GOST-4.2.2-CROSS ----

/**
 * Пересечение двух отрезков. Отрезки считаются горизонтальными или вертикальными, поэтому
 * пересечение совпадает с пересечением их габаритных прямоугольников (диагональные отрезки
 * сообщает GOST-4.2-ORTHO, здесь они обрабатываются приближённо).
 */
type Hit =
  | { kind: 'point'; x: number; y: number }
  | { kind: 'overlap'; x1: number; y1: number; x2: number; y2: number };

function intersect(s: Segment, t: Segment): Hit | null {
  const x1 = Math.max(Math.min(s.a.x, s.b.x), Math.min(t.a.x, t.b.x));
  const x2 = Math.min(Math.max(s.a.x, s.b.x), Math.max(t.a.x, t.b.x));
  const y1 = Math.max(Math.min(s.a.y, s.b.y), Math.min(t.a.y, t.b.y));
  const y2 = Math.min(Math.max(s.a.y, s.b.y), Math.max(t.a.y, t.b.y));
  if (x2 < x1 - EPS || y2 < y1 - EPS) return null;
  if (x2 - x1 > EPS || y2 - y1 > EPS) {
    return { kind: 'overlap', x1, y1, x2: Math.max(x1, x2), y2: Math.max(y1, y2) };
  }
  return { kind: 'point', x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
}

/**
 * Допустимо ли касание линий P и Q в точке X (раздел 9, 4.2.2):
 * (a) конец одной линии с endsOn 'line' лежит на другой;
 * (b) начало одной линии с startsOn 'line' лежит на другой;
 * (c) конец одной линии совпадает с началом другой (продолжение).
 */
function allowedTouch(P: Polyline, Q: Polyline, X: Point): boolean {
  if (near(X, last(P)) && P.endsOn === 'line') return true;
  if (near(X, last(Q)) && Q.endsOn === 'line') return true;
  if (near(X, first(P)) && P.startsOn === 'line') return true;
  if (near(X, first(Q)) && Q.startsOn === 'line') return true;
  if (near(X, last(P)) && near(X, first(Q))) return true;
  if (near(X, last(Q)) && near(X, first(P))) return true;
  return false;
}

export function checkCross(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  const lines = layout.lines;

  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const P = lines[i];
      const Q = lines[j];
      const reported = new Set<string>();
      for (const s of segmentsOf(P)) {
        for (const t of segmentsOf(Q)) {
          const hit = intersect(s, t);
          if (hit === null) continue;
          if (hit.kind === 'point') {
            if (allowedTouch(P, Q, { x: hit.x, y: hit.y })) continue;
          }
          const key =
            hit.kind === 'point'
              ? `p ${num(hit.x)} ${num(hit.y)}`
              : `o ${num(hit.x1)} ${num(hit.y1)} ${num(hit.x2)} ${num(hit.y2)}`;
          if (reported.has(key)) continue;
          reported.add(key);
          const message =
            hit.kind === 'point'
              ? `линии «${P.id}» и «${Q.id}» соприкасаются в точке ${at({ x: hit.x, y: hit.y })} недопустимо: допустимо только слияние или продолжение линии`
              : `линии «${P.id}» и «${Q.id}» накладываются на участке ${at({ x: hit.x1, y: hit.y1 })} – ${at({ x: hit.x2, y: hit.y2 })}`;
          out.push(diag(RULE_IDS.cross, 'error', message));
        }
      }
    }
  }

  for (const line of lines) {
    const segs = segmentsOf(line);
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 2; j < segs.length; j++) {
        if (intersect(segs[i], segs[j]) !== null) {
          out.push(
            diag(
              RULE_IDS.cross,
              'error',
              `линия «${line.id}» пересекает саму себя: отрезки ${i + 1} и ${j + 1}`,
            ),
          );
        }
      }
    }
  }
  return out;
}

// ---- GOST-SYMBOL-OVERLAP ----

export function checkSymbolOverlap(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  const syms = layout.symbols;
  for (let i = 0; i < syms.length; i++) {
    for (let j = i + 1; j < syms.length; j++) {
      const a = syms[i];
      const b = syms[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > EPS && oy > EPS) {
        out.push(
          diag(
            RULE_IDS.symbolOverlap,
            'error',
            `символы «${a.id}» и «${b.id}» перекрываются`,
            a.blockId ?? b.blockId,
          ),
        );
      }
    }
  }
  return out;
}

// ---- GOST-LINE-THROUGH-SYMBOL ----

/** Вершины параллелограмма «Данные» (раздел 6, outlinePath): верхняя сторона смещена вправо на skew. */
function dataOutline(s: PlacedSymbol, skew: number): Point[] {
  return [
    { x: s.x + skew, y: s.y },
    { x: s.x + s.w, y: s.y },
    { x: s.x + s.w - skew, y: s.y + s.h },
    { x: s.x, y: s.y + s.h },
  ];
}

/**
 * Отрезок пересекает открытое внутреннее пространство выпуклого многоугольника, сжатого на EPS
 * (Cyrus–Beck): отрезок обрезается полуплоскостями рёбер; длина оставшейся части должна быть > EPS.
 * Касание контура, в том числе точек подключения на наклонных сторонах, не считается.
 */
function segmentCrossesConvexInterior(s: Segment, poly: Point[]): boolean {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const cx = poly.reduce((acc, p) => acc + p.x, 0) / poly.length;
  const cy = poly.reduce((acc, p) => acc + p.y, 0) / poly.length;
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const len = Math.hypot(ex, ey);
    // Внутренняя единичная нормаль ребра: направлена к центру многоугольника.
    let nx = -ey / len;
    let ny = ex / len;
    if (nx * (cx - p.x) + ny * (cy - p.y) < 0) {
      nx = -nx;
      ny = -ny;
    }
    // Точка X = a + t·d внутри сжатого многоугольника по этому ребру: n·(X − p) ≥ EPS,
    // то есть num + t·den ≥ 0.
    const num = nx * (s.a.x - p.x) + ny * (s.a.y - p.y) - EPS;
    const den = nx * dx + ny * dy;
    if (Math.abs(den) < 1e-12) {
      if (num < 0) return false;
      continue;
    }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 >= t1) return false;
  }
  return (t1 - t0) * Math.hypot(dx, dy) > EPS;
}

/**
 * Отрезок проходит через внутренность символа: для `data` — через внутренность параллелограмма
 * по фактическому контуру, для остальных фигур — через внутренность габарита, сжатого на EPS.
 */
function interiorHit(sym: PlacedSymbol, segs: Segment[], dataSkew: number): boolean {
  if (sym.kind === 'data') {
    const outline = dataOutline(sym, dataSkew);
    return segs.some((s) => segmentCrossesConvexInterior(s, outline));
  }
  // Открытое внутреннее пространство габарита, сжатого на EPS с каждой стороны.
  const x1 = sym.x + EPS;
  const x2 = sym.x + sym.w - EPS;
  const y1 = sym.y + EPS;
  const y2 = sym.y + sym.h - EPS;
  if (x1 >= x2 || y1 >= y2) return false;
  return segs.some(
    (s) =>
      Math.max(s.a.x, s.b.x) > x1 &&
      Math.min(s.a.x, s.b.x) < x2 &&
      Math.max(s.a.y, s.b.y) > y1 &&
      Math.min(s.a.y, s.b.y) < y2,
  );
}

export function checkLineThrough(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  const dataSkew = profileFor(layout.a).dataSkew;
  for (const line of layout.lines) {
    const segs = segmentsOf(line);
    for (const sym of layout.symbols) {
      if (interiorHit(sym, segs, dataSkew)) {
        out.push(
          diag(
            RULE_IDS.lineThrough,
            'error',
            `линия «${line.id}» проходит через символ «${sym.id}»`,
            sym.blockId,
          ),
        );
      }
    }
  }
  return out;
}

// ---- GOST-4.2.3-MERGE ----

export function checkMerge(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  const merging = layout.lines.filter((l) => l.endsOn === 'line' && l.points.length >= 2);
  for (let i = 0; i < merging.length; i++) {
    for (let j = i + 1; j < merging.length; j++) {
      const P = merging[i];
      const Q = merging[j];
      if (near(last(P), last(Q))) {
        out.push(
          diag(
            RULE_IDS.merge,
            'error',
            `линии «${P.id}» и «${Q.id}» сходятся в одной точке ${at(last(P))} как слияние, но должны сливаться со смещением`,
          ),
        );
      }
    }
  }
  return out;
}

// ---- GOST-4.3.1-LABELS ----

export function checkLabels(layout: Layout): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const s of layout.symbols) {
    if (s.kind !== 'decision') continue;
    if (s.expectedExitLabels === undefined) {
      out.push(
        diag(
          RULE_IDS.labels,
          'error',
          `ромб «${s.id}»: не задано число подписей выходов`,
          s.blockId,
        ),
      );
      continue;
    }
    const found = layout.labels.filter((l) => l.forSymbolId === s.id).length;
    if (found !== s.expectedExitLabels) {
      out.push(
        diag(
          RULE_IDS.labels,
          'error',
          `ромб «${s.id}»: ожидается подписей выходов ${s.expectedExitLabels}, найдено ${found}`,
          s.blockId,
        ),
      );
    }
  }
  return out;
}

// ---- GOST-3.4.1-CONNECTORS ----

export function checkConnectors(layout: Layout): Diagnostic[] {
  const groups = new Map<string, PlacedSymbol[]>();
  for (const s of layout.symbols) {
    if (s.kind !== 'connector') continue;
    const key = s.textLines.join('\n');
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [s]);
    else group.push(s);
  }

  const out: Diagnostic[] = [];
  for (const [key, group] of groups) {
    const ids = group.map((s) => `«${s.id}»`).join(', ');
    const blockId = group.find((s) => s.blockId !== undefined)?.blockId;
    if (key === '') {
      out.push(diag(RULE_IDS.connectors, 'error', `соединители без метки: ${ids}`, blockId));
    } else if (group.length !== 2) {
      out.push(
        diag(
          RULE_IDS.connectors,
          'error',
          `метка соединителя «${key.replace(/\n/g, ' ')}» встречается ${group.length} раз вместо 2: ${ids}`,
          blockId,
        ),
      );
    }
  }
  return out;
}

// ---- GOST-3.4.2-START ----

export function checkStart(layout: Layout): Diagnostic[] {
  const starts = layout.symbols.filter((s) => s.id === 'start');
  if (starts.length !== 1) {
    return [
      diag(
        RULE_IDS.start,
        'error',
        `ожидался ровно один символ «start», найдено: ${starts.length}`,
      ),
    ];
  }
  const start = starts[0];
  if (start.kind !== 'terminator') {
    return [
      diag(
        RULE_IDS.start,
        'error',
        `символ «start» должен быть терминатором, а не «${start.kind}»`,
        start.blockId,
      ),
    ];
  }
  return [];
}

// ---- GOST-LABEL-OVERLAP ----

/** Прямоугольник подписи: x-диапазон по anchor, y — от базовой линии вверх на fontSize. */
interface LabelBox {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

function labelBox(label: TextLabel, measurer: TextMeasurer): LabelBox {
  const w = measurer.width(label.text, label.fontSize);
  const y1 = label.y - label.fontSize;
  const y2 = label.y;
  switch (label.anchor) {
    case 'start':
      return { x1: label.x, x2: label.x + w, y1, y2 };
    case 'middle':
      return { x1: label.x - w / 2, x2: label.x + w / 2, y1, y2 };
    case 'end':
      return { x1: label.x - w, x2: label.x, y1, y2 };
  }
}

/** Отрезок проходит через открытое внутреннее пространство прямоугольника, сжатого на EPS. */
function segmentEntersBox(s: Segment, box: LabelBox): boolean {
  const x1 = box.x1 + EPS;
  const x2 = box.x2 - EPS;
  const y1 = box.y1 + EPS;
  const y2 = box.y2 - EPS;
  if (x1 >= x2 || y1 >= y2) return false;
  return (
    Math.max(s.a.x, s.b.x) > x1 &&
    Math.min(s.a.x, s.b.x) < x2 &&
    Math.max(s.a.y, s.b.y) > y1 &&
    Math.min(s.a.y, s.b.y) < y2
  );
}

export function checkLabelOverlap(layout: Layout, measurer: TextMeasurer): Diagnostic[] {
  const out: Diagnostic[] = [];
  const boxed = layout.labels.map((label) => ({ label, box: labelBox(label, measurer) }));
  const ownerBlockId = (label: TextLabel): string | undefined =>
    layout.symbols.find((s) => s.id === label.forSymbolId)?.blockId;
  const who = (label: TextLabel): string => `подпись «${label.text}» (к «${label.forSymbolId}»)`;

  for (const { label, box } of boxed) {
    for (const sym of layout.symbols) {
      const ox = Math.min(box.x2, sym.x + sym.w) - Math.max(box.x1, sym.x);
      const oy = Math.min(box.y2, sym.y + sym.h) - Math.max(box.y1, sym.y);
      if (ox > EPS && oy > EPS) {
        out.push(
          diag(
            RULE_IDS.labelOverlap,
            'error',
            `${who(label)} перекрывает символ «${sym.id}»`,
            sym.blockId,
          ),
        );
      }
    }
    for (const line of layout.lines) {
      if (segmentsOf(line).some((s) => segmentEntersBox(s, box))) {
        out.push(
          diag(
            RULE_IDS.labelOverlap,
            'error',
            `${who(label)} пересекается линией «${line.id}»`,
            ownerBlockId(label),
          ),
        );
      }
    }
  }

  for (let i = 0; i < boxed.length; i++) {
    for (let j = i + 1; j < boxed.length; j++) {
      const a = boxed[i];
      const b = boxed[j];
      const ox = Math.min(a.box.x2, b.box.x2) - Math.max(a.box.x1, b.box.x1);
      const oy = Math.min(a.box.y2, b.box.y2) - Math.max(a.box.y1, b.box.y1);
      if (ox > EPS && oy > EPS) {
        out.push(
          diag(
            RULE_IDS.labelOverlap,
            'error',
            `${who(a.label)} и ${who(b.label)} перекрываются`,
            ownerBlockId(a.label) ?? ownerBlockId(b.label),
          ),
        );
      }
    }
  }
  return out;
}

// ---- GOST-TEXT-FIT ----

export function checkTextFit(layout: Layout, measurer: TextMeasurer): Diagnostic[] {
  const p = profileFor(layout.a);
  const out: Diagnostic[] = [];
  for (const s of layout.symbols) {
    const n = s.textLines.length;
    if (n === 0) continue;

    if (s.kind === 'comment') {
      const avail = s.w - p.commentBracket - 2 * p.pad;
      s.textLines.forEach((line, k) => {
        const width = measurer.width(line, s.fontSize);
        if (width > avail + EPS) {
          out.push(
            diag(
              RULE_IDS.textFit,
              'warning',
              `строка ${k + 1} комментария «${s.id}» шире отведённого места: «${line}», ${num(width)} мм при ${num(avail)} мм`,
              s.blockId,
            ),
          );
        }
      });
      continue;
    }

    const blockH = textBlockHeight(n, s.fontSize);
    const maxH = s.h - 2 * p.pad;
    if (blockH > maxH + EPS) {
      out.push(
        diag(
          RULE_IDS.textFit,
          'warning',
          `текст символа «${s.id}» (${n} стр.) не помещается по высоте: ${num(blockH)} мм при ${num(maxH)} мм`,
          s.blockId,
        ),
      );
    }
    const top = -textBlockHeight(n, s.fontSize) / 2;
    s.textLines.forEach((line, k) => {
      const y0 = top + k * LINE_STEP * s.fontSize;
      const yRel = Math.max(Math.abs(y0), Math.abs(y0 + s.fontSize));
      const avail = innerSpan(s.kind, s.w, s.h, yRel, p);
      const width = measurer.width(line, s.fontSize);
      if (width > avail + EPS) {
        out.push(
          diag(
            RULE_IDS.textFit,
            'warning',
            `строка ${k + 1} текста символа «${s.id}» шире доступного места: «${line}», ${num(width)} мм при ${num(avail)} мм`,
            s.blockId,
          ),
        );
      }
    });
  }
  return out;
}
