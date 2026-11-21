import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  findNode,
  validMoveTargets,
  type GostDocument,
  type Layout,
  type LayoutSlot,
  type Point,
} from '@gost/core';
import type { EditorStore } from '../store/EditorStore';
import { PAGE_PADDING_MM } from '../store/derive';
import { beginDragSession, endDragSession } from './dragSession';
import {
  clientToScheme,
  DRAG_THRESHOLD_PX,
  edgeScrollDelta,
  layoutSlotsFor,
  nearestSlot,
  type Rect,
} from './geometry';

/** Перетаскивание блока: что рисуется на холсте (раздел 8). */
export interface DragView {
  id: string;
  /** Сдвиг указателя от точки захвата в координатах схемы, мм. */
  dx: number;
  dy: number;
  pointer: Point;
  targets: LayoutSlot[];
  highlight: LayoutSlot | null;
}

export interface CanvasPointerOptions {
  store: EditorStore;
  doc: GostDocument;
  layout: Layout;
  paperRef: RefObject<HTMLDivElement>;
  scrollRef: RefObject<HTMLDivElement>;
  widthMm: number;
  heightMm: number;
  /** Щелчок без перетаскивания: id под указателем или null. */
  onSelect: (id: string | null) => void;
}

interface Pending {
  pointerId: number;
  startClient: Point;
  startScheme: Point;
  id: string | null;
  draggable: boolean;
  lastClient: Point;
  view: DragView | null;
}

/**
 * Указатель на холсте: щелчок выделяет узел под указателем, перетаскивание блока переносит его
 * (`move`) в ближайшее допустимое место. Esc и `cancelDragSession` отменяют перенос.
 */
export function useCanvasPointer(options: CanvasPointerOptions): {
  drag: DragView | null;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
} {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [drag, setDrag] = useState<DragView | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const detachRef = useRef<() => void>(() => undefined);

  useEffect(() => () => detachRef.current(), []);

  const schemePoint = (client: Point): Point => {
    const paper = optionsRef.current.paperRef.current;
    const rect: Rect =
      paper === null ? { left: 0, top: 0, width: 0, height: 0 } : paper.getBoundingClientRect();
    const { widthMm, heightMm } = optionsRef.current;
    return clientToScheme(
      client.x,
      client.y,
      rect,
      { x: -PAGE_PADDING_MM, y: -PAGE_PADDING_MM },
      widthMm,
      heightMm,
    );
  };

  const refreshDrag = (pending: Pending): void => {
    const view = pending.view;
    if (view === null) return;
    const point = schemePoint(pending.lastClient);
    view.dx = point.x - pending.startScheme.x;
    view.dy = point.y - pending.startScheme.y;
    view.pointer = point;
    view.highlight = nearestSlot(view.targets, point);
    setDrag({ ...view, targets: view.targets, highlight: view.highlight });
  };

  const cancel = (): void => {
    const pending = pendingRef.current;
    detachRef.current();
    if (pending?.view) endDragSession();
    pendingRef.current = null;
    setDrag(null);
  };

  const onMove = (event: PointerEvent): void => {
    const pending = pendingRef.current;
    if (pending === null || event.pointerId !== pending.pointerId) return;
    const client = { x: event.clientX, y: event.clientY };
    pending.lastClient = client;
    if (pending.view === null) {
      if (!pending.draggable || pending.id === null) return;
      const moved = Math.hypot(client.x - pending.startClient.x, client.y - pending.startClient.y);
      if (moved <= DRAG_THRESHOLD_PX) return;
      const { doc, layout } = optionsRef.current;
      const valid = validMoveTargets(doc, pending.id);
      pending.view = {
        id: pending.id,
        dx: 0,
        dy: 0,
        pointer: pending.startScheme,
        targets: layoutSlotsFor(layout, valid),
        highlight: null,
      };
      beginDragSession(cancel);
    }
    const scroll = optionsRef.current.scrollRef.current;
    if (scroll !== null) {
      const { dx, dy } = edgeScrollDelta(client.x, client.y, scroll.getBoundingClientRect());
      if (dx !== 0 || dy !== 0) {
        scroll.scrollLeft += dx;
        scroll.scrollTop += dy;
      }
    }
    refreshDrag(pending);
  };

  const onUp = (event: PointerEvent): void => {
    const pending = pendingRef.current;
    if (pending === null || event.pointerId !== pending.pointerId) return;
    detachRef.current();
    pendingRef.current = null;
    if (pending.view === null) {
      optionsRef.current.onSelect(pending.id);
      return;
    }
    endDragSession();
    setDrag(null);
    const target = pending.view.highlight;
    if (target !== null) {
      optionsRef.current.store.edit({
        op: 'move',
        id: pending.view.id,
        to: { ownerId: target.ownerId, field: target.field, index: target.index },
      });
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0 || pendingRef.current !== null) return;
    const target = event.target instanceof Element ? event.target.closest('[data-id]') : null;
    const id = target?.getAttribute('data-id') ?? null;
    const doc = optionsRef.current.doc;
    const client = { x: event.clientX, y: event.clientY };
    pendingRef.current = {
      pointerId: event.pointerId,
      startClient: client,
      startScheme: schemePoint(client),
      id,
      draggable: id !== null && findNode(doc, id)?.kind === 'block',
      lastClient: client,
      view: null,
    };
    const onWindowUp = (e: PointerEvent): void => onUp(e);
    const onWindowMove = (e: PointerEvent): void => onMove(e);
    const onWindowCancel = (): void => cancel();
    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('pointercancel', onWindowCancel);
    detachRef.current = () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('pointercancel', onWindowCancel);
    };
  };

  return { drag, onPointerDown };
}
