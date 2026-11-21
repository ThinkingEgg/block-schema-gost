import type { TextLabel } from '../geometry/types';
import type { TextMeasurer } from '../text/measure';
import type { Ctx, Frame } from './frame';

/** Подпись с размером шрифта раскладки; forSymbolId — символ, к которому относится подпись. */
export function labelOf(
  ctx: Ctx,
  forSymbolId: string,
  text: string,
  x: number,
  y: number,
  anchor: 'start' | 'middle' | 'end',
  role: 'exit' | 'case',
): TextLabel {
  return { text, x, y, anchor, fontSize: ctx.fontSize, forSymbolId, role };
}

/**
 * Горизонтальный размах подписи относительно оси фрейма. Прямоугольник подписи (GOST-LABEL-OVERLAP):
 * y — от базовой линии вверх на fontSize; ширина — через measurer.
 */
export function labelSpan(label: TextLabel, m: TextMeasurer): { x0: number; x1: number } {
  const w = m.width(label.text, label.fontSize);
  switch (label.anchor) {
    case 'start':
      return { x0: label.x, x1: label.x + w };
    case 'middle':
      return { x0: label.x - w / 2, x1: label.x + w / 2 };
    case 'end':
      return { x0: label.x - w, x1: label.x };
  }
}

/**
 * Расширяет протяжённости фрейма (от оси) так, чтобы подпись учитывалась при размещении колонок,
 * полос и обходов: соседние линии не должны попасть в её прямоугольник.
 */
export function widenByLabel(frame: Frame, label: TextLabel, m: TextMeasurer): void {
  const span = labelSpan(label, m);
  frame.left = Math.max(frame.left, -span.x0);
  frame.right = Math.max(frame.right, span.x1);
}
