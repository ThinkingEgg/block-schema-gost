import type { Layout, LayoutSlot, PlacedSymbol, Point, SlotRef } from '@gost/core';

/** Радиус поиска ближайшего места вставки при перетаскивании, мм (раздел 8). */
export const SLOT_MAX_DISTANCE_MM = 8;
/** Порог начала перетаскивания, px (раздел 8). */
export const DRAG_THRESHOLD_PX = 4;
/** Ширина краевой зоны автопрокрутки, px (раздел 8). */
export const EDGE_SCROLL_PX = 20;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Перевод координат экрана в координаты схемы (мм). `origin` — левый верхний угол viewBox,
 * `widthMm`/`heightMm` — его размер; `rect` — прямоугольник SVG на экране.
 */
export function clientToScheme(
  clientX: number,
  clientY: number,
  rect: Rect,
  origin: Point,
  widthMm: number,
  heightMm: number,
): Point {
  const sx = rect.width > 0 ? widthMm / rect.width : 1;
  const sy = rect.height > 0 ? heightMm / rect.height : 1;
  return {
    x: origin.x + (clientX - rect.left) * sx,
    y: origin.y + (clientY - rect.top) * sy,
  };
}

export function sameSlot(a: SlotRef, b: SlotRef): boolean {
  return a.ownerId === b.ownerId && a.field === b.field && a.index === b.index;
}

/** Слоты раскладки, которые входят в список допустимых мест переноса (раздел 8). */
export function layoutSlotsFor(layout: Layout, targets: readonly SlotRef[]): LayoutSlot[] {
  return layout.slots.filter((slot) => targets.some((target) => sameSlot(slot, target)));
}

/** Ближайший слот в пределах `maxDistance`; null, если таких нет. */
export function nearestSlot(
  slots: readonly LayoutSlot[],
  point: Point,
  maxDistance: number = SLOT_MAX_DISTANCE_MM,
): LayoutSlot | null {
  let best: LayoutSlot | null = null;
  let bestDistance = Infinity;
  for (const slot of slots) {
    const distance = Math.hypot(slot.x - point.x, slot.y - point.y);
    if (distance <= maxDistance && distance < bestDistance) {
      best = slot;
      bestDistance = distance;
    }
  }
  return best;
}

/** Цель перетаскивания по точке: допустимый слот, ближайший к ней (раздел 8). */
export function dropTarget(
  layout: Layout,
  validTargets: readonly SlotRef[],
  point: Point,
): SlotRef | null {
  const slot = nearestSlot(layoutSlotsFor(layout, validTargets), point);
  return slot === null ? null : { ownerId: slot.ownerId, field: slot.field, index: slot.index };
}

/** Символы, которые обводятся рамкой выделения (без комментария и соединителя). */
export function framedSymbols(layout: Layout, id: string): PlacedSymbol[] {
  return layout.symbols.filter((symbol) => {
    if (symbol.kind === 'connector' || symbol.kind === 'comment') return false;
    if (symbol.blockId !== undefined) return symbol.blockId === id;
    return id === layout.schemeId && (symbol.id === 'start' || symbol.id === 'end');
  });
}

/** Слот, на котором рисуется квадрат блока без символа (break, continue): `parent.index` (раздел 7.3). */
export function slotAt(layout: Layout, ref: SlotRef): LayoutSlot | undefined {
  return layout.slots.find((slot) => sameSlot(slot, ref));
}

/** Сдвиг холста на краю видимой области во время перетаскивания (раздел 8). */
export function edgeScrollDelta(
  clientX: number,
  clientY: number,
  rect: Rect,
  edge: number = EDGE_SCROLL_PX,
  step = 12,
): { dx: number; dy: number } {
  let dx = 0;
  let dy = 0;
  if (clientX - rect.left < edge) dx = -step;
  else if (rect.left + rect.width - clientX < edge) dx = step;
  if (clientY - rect.top < edge) dy = -step;
  else if (rect.top + rect.height - clientY < edge) dy = step;
  return { dx, dy };
}
