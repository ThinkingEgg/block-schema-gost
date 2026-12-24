import type { Point, Polyline } from '../geometry/types';
import type { EndKind } from './frame';

/** Допуск для сравнения координат, мм. */
const EPS = 1e-6;

/** Поток-линия. Временный id; окончательные ln-N назначаются в finalize.ts. */
export function flow(points: Point[], startsOn: EndKind, endsOn: EndKind, arrow = false): Polyline {
  return { id: '', points, arrow, role: 'flow', startsOn, endsOn };
}

/** Отрезок из точки a в точку b (одна координата меняется). */
export function seg(a: Point, b: Point): Point[] {
  return [a, b];
}

/** Отрезок идёт справа налево или снизу вверх (4.2.1). */
export function backwardSegment(a: Point, b: Point): boolean {
  return b.x < a.x - EPS || b.y < a.y - EPS;
}

/** Есть ли у ломаной хотя бы один нестандартный по направлению отрезок (4.2.1). */
export function hasBackwardSegment(points: readonly Point[]): boolean {
  for (let i = 0; i + 1 < points.length; i++) {
    if (backwardSegment(points[i]!, points[i + 1]!)) return true;
  }
  return false;
}

/** Вертикальная линия потока проходит через точку p и продолжается от неё вниз. */
function hasDownwardContinuation(p: Point, line: Polyline, lines: readonly Polyline[]): boolean {
  for (const other of lines) {
    if (other === line || other.role !== 'flow') continue;
    for (let i = 0; i + 1 < other.points.length; i++) {
      const a = other.points[i]!;
      const b = other.points[i + 1]!;
      if (Math.abs(a.x - p.x) > EPS || Math.abs(b.x - p.x) > EPS) continue;
      if (b.y <= a.y + EPS) continue; // отрезок направлен вниз
      if (p.y >= a.y - EPS && p.y < b.y - EPS) return true;
    }
  }
  return false;
}

/**
 * Боковая ветвь может идти влево, затем вниз в блок или до нисходящей оси.
 * Участок вверх (обратный ход цикла) всегда требует стрелки.
 */
export function isExtraArrowAtDownTurn(line: Polyline, lines: readonly Polyline[]): boolean {
  if (line.role !== 'flow') return false;
  const pts = line.points;
  if (pts.length < 2) return false;
  const a = pts[pts.length - 2]!;
  const b = pts[pts.length - 1]!;
  if (b.y > a.y + EPS && Math.abs(a.x - b.x) <= EPS) {
    return pts[1].x < pts[0].x - EPS && pts.every((q, i) => !i || q.y >= pts[i - 1].y - EPS);
  }
  if (line.endsOn === 'symbol') return false;
  const left = Math.abs(a.y - b.y) <= EPS && b.x < a.x - EPS;
  if (!left) return false;
  for (let i = 0; i + 1 < pts.length - 1; i++) {
    if (backwardSegment(pts[i]!, pts[i + 1]!)) return false;
  }
  return hasDownwardContinuation(b, line, lines);
}
