import { useState, type ReactNode } from 'react';
import { findNode, type GostDocument, type Layout, type PlacedSymbol } from '@gost/core';
import { framedSymbols, sameSlot, slotAt } from '../interaction/geometry';
import type { DragView } from '../interaction/useCanvasPointer';
import { PAGE_PADDING_MM } from '../store/derive';

/** Половина стороны квадрата блока без символа (break, continue), мм (раздел 7.3). */
const SQUARE_HALF_MM = 1.5;
/** Отступ рамки от габарита символа, мм (раздел 6). */
const FRAME_GAP_MM = 1.5;
/** Радиус кружка-маркера места вставки, мм (раздел 8). */
const MARKER_RADIUS_MM = 1.5;
/** Длина горизонтальной черты подсвеченного места, мм (раздел 8). */
const MARKER_LINE_MM = 10;

const TEXT_FONT = "'GOST type B', 'GOST Type BU', 'ISOCPEUR', sans-serif";

function diamondPoints(symbol: PlacedSymbol): string {
  const cx = symbol.x + symbol.w / 2;
  const cy = symbol.y + symbol.h / 2;
  const hw = symbol.w / 2 + FRAME_GAP_MM;
  const hh = symbol.h / 2 + FRAME_GAP_MM;
  return [`${cx},${cy - hh}`, `${cx + hw},${cy}`, `${cx},${cy + hh}`, `${cx - hw},${cy}`].join(' ');
}

/** Рамка символа: ромб для ветвлений (`decision`), скруглённый прямоугольник для остальных. */
function symbolFrame(symbol: PlacedSymbol, className: string, key: string): ReactNode {
  if (symbol.kind === 'decision') {
    return <polygon key={key} className={className} points={diamondPoints(symbol)} />;
  }
  return (
    <rect
      key={key}
      className={className}
      x={symbol.x - FRAME_GAP_MM}
      y={symbol.y - FRAME_GAP_MM}
      width={symbol.w + 2 * FRAME_GAP_MM}
      height={symbol.h + 2 * FRAME_GAP_MM}
      rx={1}
      ry={1}
    />
  );
}

/** Рамка узла: по символам, а для блока без символа — квадрат 3×3 мм на его слоте. */
function frameFor(doc: GostDocument, layout: Layout, id: string, className: string): ReactNode[] {
  const symbols = framedSymbols(layout, id);
  if (symbols.length > 0) {
    return symbols.map((symbol) => symbolFrame(symbol, className, `${id}-${symbol.id}`));
  }
  const info = findNode(doc, id);
  if (info?.kind !== 'block' || info.parent === undefined) return [];
  const slot = slotAt(layout, info.parent);
  if (slot === undefined) return [];
  return [
    <rect
      key={`${id}-square`}
      className={className}
      x={slot.x - SQUARE_HALF_MM}
      y={slot.y - SQUARE_HALF_MM}
      width={2 * SQUARE_HALF_MM}
      height={2 * SQUARE_HALF_MM}
    />,
  ];
}

interface GhostProps {
  drag: DragView;
  layout: Layout;
}

/** Полупрозрачная копия блока под указателем и маркеры мест вставки (раздел 8). */
function DragOverlay({ drag, layout }: GhostProps) {
  const symbols = layout.symbols.filter(
    (symbol) => symbol.blockId === drag.id && symbol.kind !== 'connector',
  );
  const highlight = drag.highlight;
  return (
    <g className="drag-overlay">
      {drag.targets.map((slot) => {
        const active = highlight !== null && sameSlot(slot, highlight);
        return (
          <g key={`${slot.ownerId}/${slot.field}/${slot.index}`}>
            <circle className="slot-marker" cx={slot.x} cy={slot.y} r={MARKER_RADIUS_MM} />
            {active && (
              <>
                <circle className="slot-active" cx={slot.x} cy={slot.y} r={MARKER_RADIUS_MM} />
                <line
                  className="slot-line"
                  x1={slot.x - MARKER_LINE_MM / 2}
                  x2={slot.x + MARKER_LINE_MM / 2}
                  y1={slot.y}
                  y2={slot.y}
                />
              </>
            )}
          </g>
        );
      })}
      {symbols.length > 0 ? (
        symbols.map((symbol) => {
          const x = symbol.x + drag.dx;
          const y = symbol.y + drag.dy;
          const cy = y + symbol.h / 2;
          const lineHeight = symbol.fontSize * 1.2;
          const firstY =
            cy - ((symbol.textLines.length - 1) * lineHeight) / 2 + symbol.fontSize * 0.35;
          return (
            <g key={`ghost-${symbol.id}`} className="ghost">
              <rect x={x} y={y} width={symbol.w} height={symbol.h} />
              {symbol.textLines.map((line, index) => (
                <text
                  key={index}
                  x={x + symbol.w / 2}
                  y={firstY + index * lineHeight}
                  fontFamily={TEXT_FONT}
                  fontSize={symbol.fontSize}
                  fontStyle="italic"
                  textAnchor="middle"
                >
                  {line}
                </text>
              ))}
            </g>
          );
        })
      ) : (
        <rect
          className="ghost"
          x={drag.pointer.x - SQUARE_HALF_MM}
          y={drag.pointer.y - SQUARE_HALF_MM}
          width={2 * SQUARE_HALF_MM}
          height={2 * SQUARE_HALF_MM}
        />
      )}
    </g>
  );
}

interface InteractionLayerProps {
  layout: Layout;
  doc: GostDocument;
  /** Размер в мм, включая поля: совпадает с SVG схемы. */
  widthMm: number;
  heightMm: number;
  selection: string | null;
  drag: DragView | null;
}

/**
 * Слой взаимодействия поверх схемы (раздел 6): мишени по символам, рамки выделения и наведения,
 * маркеры мест и копия блока при перетаскивании. Сам слой не принимает указатель — он у мишеней.
 */
export function InteractionLayer({
  layout,
  doc,
  widthMm,
  heightMm,
  selection,
  drag,
}: InteractionLayerProps) {
  const [hover, setHover] = useState<string | null>(null);
  const p = PAGE_PADDING_MM;
  const hoverId = drag === null ? hover : null;

  return (
    <svg
      className="interaction"
      viewBox={`${-p} ${-p} ${widthMm} ${heightMm}`}
      aria-hidden="true"
      focusable="false"
    >
      {layout.symbols
        .filter((symbol) => symbol.kind !== 'connector')
        .map((symbol) => {
          const isTerminator = symbol.id === 'start' || symbol.id === 'end';
          const id = symbol.blockId ?? (isTerminator ? layout.schemeId : symbol.id);
          return (
            <rect
              key={symbol.id}
              data-id={id}
              x={symbol.x}
              y={symbol.y}
              width={symbol.w}
              height={symbol.h}
              fill="transparent"
              onPointerEnter={() => setHover(id)}
              onPointerLeave={() => setHover((current) => (current === id ? null : current))}
            />
          );
        })}
      {hoverId !== null &&
        hoverId !== selection &&
        frameFor(doc, layout, hoverId, 'frame frame-hover')}
      {selection !== null && frameFor(doc, layout, selection, 'frame frame-selected')}
      {drag !== null && <DragOverlay drag={drag} layout={layout} />}
    </svg>
  );
}
