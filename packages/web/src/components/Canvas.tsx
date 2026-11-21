import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import type { GostDocument } from '@gost/core';
import { t } from '../i18n';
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<ZoomMode>({ kind: 'fit' });
  const [viewportWidth, setViewportWidth] = useState(0);
  const zoomRef = useRef(1);
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);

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
    const pending = pendingScroll.current;
    if (el === null || pending === null) return;
    pendingScroll.current = null;
    el.scrollLeft = pending.left;
    el.scrollTop = pending.top;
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
    const previous = zoomRef.current;
    const next = clampZoom(previous * factor);
    if (el === null || next === previous) return;
    const contentX = el.scrollLeft + cursorX;
    const contentY = el.scrollTop + cursorY;
    const ratio = next / previous;
    pendingScroll.current = { left: contentX * ratio - cursorX, top: contentY * ratio - cursorY };
    setMode({ kind: 'manual', value: next });
  }

  function zoomBy(factor: number): void {
    setMode({ kind: 'manual', value: clampZoom(zoomRef.current * factor) });
  }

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
          onClick={() => setMode({ kind: 'manual', value: 1 })}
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
          onClick={() => setMode({ kind: 'fit' })}
          aria-pressed={mode.kind === 'fit'}
        >
          {t('zoom.fit')}
        </button>
        <span className="zoom-value">{Math.round(zoom * 100)}%</span>
      </div>
      <div className="canvas-scroll" ref={scrollRef}>
        <div
          className="paper"
          ref={paperRef}
          style={paperStyle}
          onPointerDown={onPointerDown}
          onDoubleClick={onDoubleClick}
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
