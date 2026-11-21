import type { Layout, LayoutSlot, Point, Polyline, TextLabel } from '../geometry/types';
import type { TextMeasurer } from '../text/measure';
import type { Frame } from './frame';

/** Есть ли у потока отрезок справа налево или снизу вверх (раздел 4.2.1). */
function needsArrow(points: readonly Point[]): boolean {
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (b.x < a.x || b.y < a.y) return true;
  }
  return false;
}

/** Горизонтальный размах подписи (раздел 7.8: ширина через measurer, высота — fontSize). */
function labelBox(
  label: TextLabel,
  m: TextMeasurer,
): { x0: number; x1: number; y0: number; y1: number } {
  const w = m.width(label.text, label.fontSize);
  const x0 =
    label.anchor === 'start' ? label.x : label.anchor === 'middle' ? label.x - w / 2 : label.x - w;
  const x1 =
    label.anchor === 'start' ? label.x + w : label.anchor === 'middle' ? label.x + w / 2 : label.x;
  return { x0, x1, y0: label.y - label.fontSize, y1: label.y };
}

/**
 * Окончательная сборка Layout (раздел 7.8): id линий, стрелки по направлению, сдвиг так, чтобы
 * минимальные x и y по символам, линиям и подписям были равны 0, размеры — по содержимому.
 */
export function finalize(
  frame: Frame,
  meta: { schemeId: string; a: number; b: number; fontSize: number },
  m: TextMeasurer,
): Layout {
  const lines: Polyline[] = frame.lines.map((l, i) => {
    const flowLine = l.role === 'flow';
    return {
      ...l,
      id: `ln-${i + 1}`,
      arrow: flowLine ? l.arrow || needsArrow(l.points) : false,
    };
  });
  const labels = frame.labels.map((t) => ({ ...t }));
  const symbols = frame.symbols.map((s) => ({ ...s }));

  let minX = Infinity;
  let minY = Infinity;
  const touch = (x: number, y: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
  };
  for (const s of symbols) touch(s.x, s.y);
  for (const l of lines) for (const q of l.points) touch(q.x, q.y);
  for (const t of labels) {
    const box = labelBox(t, m);
    touch(box.x0, box.y0);
  }
  if (!Number.isFinite(minX)) minX = 0;
  if (!Number.isFinite(minY)) minY = 0;

  const dx = -minX;
  const dy = -minY;
  // Точки вставки (раздел 7.9): середина отрезка, в порядке обхода модели (контейнер, затем индекс).
  const slots: LayoutSlot[] = [...frame.slots]
    .sort((p, q) => p.seq - q.seq || p.index - q.index)
    .map((sl) => {
      const x = sl.orient === 'v' ? sl.x : (sl.x0 + sl.x1) / 2;
      const y = sl.orient === 'v' ? (sl.y0 + sl.y1) / 2 : sl.y;
      return { ownerId: sl.ownerId, field: sl.field, index: sl.index, x: x + dx, y: y + dy };
    });
  let maxX = 0;
  let maxY = 0;
  const grow = (x: number, y: number): void => {
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const s of symbols) {
    s.x += dx;
    s.y += dy;
    grow(s.x + s.w, s.y + s.h);
  }
  for (const l of lines) {
    l.points = l.points.map((q) => ({ x: q.x + dx, y: q.y + dy }));
    for (const q of l.points) grow(q.x, q.y);
  }
  for (const t of labels) {
    t.x += dx;
    t.y += dy;
    const box = labelBox(t, m);
    grow(box.x1, box.y1);
  }

  return {
    schemeId: meta.schemeId,
    a: meta.a,
    b: meta.b,
    fontSize: meta.fontSize,
    width: maxX,
    height: maxY,
    symbols,
    lines,
    labels,
    diagnostics: [...frame.diagnostics],
    slots,
  };
}
