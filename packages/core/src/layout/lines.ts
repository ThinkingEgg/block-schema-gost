import type { Point, Polyline } from '../geometry/types';
import type { EndKind } from './frame';

/** Поток-линия. Временный id; окончательные ln-N назначаются в finalize.ts. */
export function flow(points: Point[], startsOn: EndKind, endsOn: EndKind, arrow = false): Polyline {
  return { id: '', points, arrow, role: 'flow', startsOn, endsOn };
}

/** Отрезок из точки a в точку b (одна координата меняется). */
export function seg(a: Point, b: Point): Point[] {
  return [a, b];
}
