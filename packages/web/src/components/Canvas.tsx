import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { GostDocument } from '@gost/core';
import { t, useI18n } from '../i18n';
import { useCanvasPointer } from '../interaction/useCanvasPointer';
import { PAGE_PADDING_MM, type RenderedScheme } from '../store/derive';
import type { EditorStore } from '../store/EditorStore';
import { InteractionLayer } from './InteractionLayer';

/** 96 dpi: 1 CSS-миллиметр = 96 / 25.4 пикселя; 100% = реальные миллиметры (раздел 6). */
const PX_PER_MM = 96 / 25.4;
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 3;
/** Масштаб «по ширине» не крупнее 150% (раздел 6). */
export const FIT_MAX_ZOOM = 1.5;
const ZOOM_STEP = 1.25;
/** Отступ области прокрутки; совпадает с padding в app.css. */
const CANVAS_PADDING_PX = 24;

type ZoomMode = { kind: 'fit' } | { kind: 'manual'; value: number };

export function clampZoom(value: number): number {
  return Math.min(Math.max(value, MIN_ZOOM), MAX_ZOOM);
}

interface CanvasProps {
  store: EditorStore;
  doc: GostDocument;
  rendered: RenderedScheme;
  selection: string | null;
  /** Двойной щелчок по узлу: выделение и фокус в панель свойств. */
  onActivate: (id: string) => void;
}

/** Холст: SVG схемы, слой взаимодействия, выделение, перетаскивание и масштаб. */
export function Canvas({ store, doc, rendered, selection, onActivate }: CanvasProps) {
  useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<ZoomMode>({ kind: 'fit' });
  const [viewportWidth, setViewportWidth] = useState(0);
  const zoomRef = useRef(1);
  /** Точка схемы под курсором при Ctrl+колесе: доля листа и позиция курсора в области прокрутки. */
  const pendingAnchor = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null);

  const { layout, svg } = rendered;
  const widthMm = layout.width + 2 * PAGE_PADDING_MM;
  const heightMm = layout.height + 2 * PAGE_PADDING_MM;
  const fitZoom =
    viewportWidth > 0
      ? clampZoom(
          Math.min(FIT_MAX_ZOOM, (viewportWidth - 2 * CANVAS_PADDING_PX) / (widthMm * PX_PER_MM)),
        )
      : 1;
  const zoom = mode.kind === 'fit' ? fitZoom : mode.value;
  zoomRef.current = zoom;

  const { drag, onPointerDown } = useCanvasPointer({
    store,
    doc,
    layout,
    paperRef,
    scrollRef,
    widthMm,
    heightMm,
    onSelect: (id) => store.select(id),
  });

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el === null) return undefined;
    const measure = (): void => setViewportWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const paper = paperRef.current;
    const anchor = pendingAnchor.current;
    if (el === null || paper === null || anchor === null) return;
    pendingAnchor.current = null;
    const scRect = el.getBoundingClientRect();
    const pRect = paper.getBoundingClientRect();
    if (pRect.width <= 0 || pRect.height <= 0) return;
    // Положение листа в координатах содержимого области прокрутки (с учётом полей и центрирования).
    const paperLeft = pRect.left - scRect.left + el.scrollLeft;
    const paperTop = pRect.top - scRect.top + el.scrollTop;
    el.scrollLeft = paperLeft + anchor.fx * pRect.width - anchor.x;
    el.scrollTop = paperTop + anchor.fy * pRect.height - anchor.y;
  }, [zoom]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAround(
        event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP,
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  /** Масштаб с сохранением точки под курсором. Координаты — относительно видимой области. */
  function zoomAround(factor: number, cursorX: number, cursorY: number): void {
    const el = scrollRef.current;
    const paper = paperRef.current;
    const previous = zoomRef.current;
    const next = clampZoom(previous * factor);
    if (el === null || next === previous) return;
    if (paper !== null) {
      const scRect = el.getBoundingClientRect();
      const pRect = paper.getBoundingClientRect();
      const clientX = scRect.left + cursorX;
      const clientY = scRect.top + cursorY;
      const inside =
        pRect.width > 0 &&
        pRect.height > 0 &&
        clientX >= pRect.left &&
        clientX <= pRect.right &&
        clientY >= pRect.top &&
        clientY <= pRect.bottom;
      pendingAnchor.current = inside
        ? {
            fx: (clientX - pRect.left) / pRect.width,
            fy: (clientY - pRect.top) / pRect.height,
            x: cursorX,
            y: cursorY,
          }
        : null;
    }
    setMode({ kind: 'manual', value: next });
  }

  function zoomBy(factor: number): void {
    pendingAnchor.current = null;
    setMode({ kind: 'manual', value: clampZoom(zoomRef.current * factor) });
  }

  function setZoom(mode: ZoomMode): void {
    pendingAnchor.current = null;
    setMode(mode);
  }

  /** Клик по серому полю вокруг листа (пустое место холста) снимает выделение. */
  const onBackgroundPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const target = event.target;
    if (target instanceof Element && target.closest('.paper') !== null) return;
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    if (event.clientX - rect.left >= el.clientWidth || event.clientY - rect.top >= el.clientHeight)
      return; // полоса прокрутки
    store.select(null);
  };

  const onDoubleClick = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target instanceof Element ? event.target.closest('[data-id]') : null;
    const id = target?.getAttribute('data-id');
    if (id) onActivate(id);
  };

  const paperStyle: CSSProperties = {
    width: `${widthMm * zoom}mm`,
    height: `${heightMm * zoom}mm`,
  };

  return (
    <div className="canvas">
      <div className="zoombar" role="toolbar" aria-label={t('zoom.label')}>
        <button
          type="button"
          onClick={() => zoomBy(1 / ZOOM_STEP)}
          title={t('zoom.out')}
          aria-label={t('zoom.out')}
        >
          −
        </button>
        <button
          type="button"
          onClick={() => setZoom({ kind: 'manual', value: 1 })}
          title={t('zoom.actual')}
        >
          {t('zoom.actual')}
        </button>
        <button
          type="button"
          onClick={() => zoomBy(ZOOM_STEP)}
          title={t('zoom.in')}
          aria-label={t('zoom.in')}
        >
          +
        </button>
        <button
          type="button"
          onClick={() => setZoom({ kind: 'fit' })}
          aria-pressed={mode.kind === 'fit'}
        >
          {t('zoom.fit')}
        </button>
        <span className="zoom-value">{Math.round(zoom * 100)}%</span>
      </div>
      <div className="canvas-scroll" ref={scrollRef} onPointerDown={onBackgroundPointerDown}>
        <div
          className="paper"
          ref={paperRef}
          style={paperStyle}
          onPointerDown={onPointerDown}
          onDoubleClick={onDoubleClick}
          onDragStart={(event) => event.preventDefault()}
        >
          <div className="paper-svg" dangerouslySetInnerHTML={{ __html: svg }} />
          <InteractionLayer
            layout={layout}
            doc={doc}
            widthMm={widthMm}
            heightMm={heightMm}
            selection={selection}
            drag={drag}
          />
        </div>
      </div>
    </div>
  );
}
