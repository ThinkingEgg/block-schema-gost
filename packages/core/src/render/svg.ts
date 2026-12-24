import { profileFor, type Profile } from '../geometry/profile';
import { extraPaths, fmtNum, outlinePath } from '../geometry/shapes';
import type { Layout, Point, PlacedSymbol, Polyline, TextLabel } from '../geometry/types';
import { textBlockHeight } from '../text/wrap';
import { gostMeasurer } from '../text/measure';

const FONT_FAMILY = "'GOST type B', 'GOST Type BU', 'ISOCPEUR', sans-serif";
const STROKE = '#000';

/** Экранирование для текстового содержимого и атрибутов XML. */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function pathElement(d: string, strokeWidth: number): string {
  return `<path d="${d}" fill="none" stroke="${STROKE}" stroke-width="${fmtNum(strokeWidth)}"/>`;
}

function textElement(
  text: string,
  x: number,
  y: number,
  anchor: 'start' | 'middle' | 'end',
  fontSize: number,
  fitText: boolean,
): string {
  const width = fitText ? gostMeasurer.width(text, fontSize) : 0;
  const fit = width > 0 ? ` textLength="${fmtNum(width)}" lengthAdjust="spacingAndGlyphs"` : '';
  return (
    `<text x="${fmtNum(x)}" y="${fmtNum(y)}" font-family="${fitText ? 'GOSTRUS, ' : ''}${FONT_FAMILY}" ` +
    `font-size="${fmtNum(fontSize)}" font-style="italic" text-anchor="${anchor}"${fit}>` +
    `${escapeXml(text)}</text>`
  );
}

/** Символ: контур, доп. линии и текст. Строки центрируются по вертикали блока (раздел 6). */
function symbolElements(s: PlacedSymbol, p: Profile, fitText: boolean): string[] {
  const els = [pathElement(outlinePath(s, p), p.lineWidth)];
  for (const d of extraPaths(s, p)) els.push(pathElement(d, p.lineWidth));

  const n = s.textLines.length;
  if (n === 0) return els;
  const isComment = s.kind === 'comment';
  const x = isComment ? s.x + p.commentBracket + p.pad : s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  const first = cy - textBlockHeight(n, s.fontSize) / 2 + s.fontSize;
  const step = p.lineStep * s.fontSize;
  s.textLines.forEach((line, k) => {
    els.push(
      textElement(line, x, first + k * step, isComment ? 'start' : 'middle', s.fontSize, fitText),
    );
  });
  return els;
}

function pointsAttr(points: readonly Point[]): string {
  return points.map((q) => `${fmtNum(q.x)},${fmtNum(q.y)}`).join(' ');
}

/**
 * Наконечник стрелки (раздел 8): остриё — ровно в последней точке линии, задние точки — на
 * arrowLength назад вдоль последнего отрезка, с боковым смещением ±arrowHalfWidth. Соединение
 * `round` (радиус lineWidth/2) не выходит за дальний край целевой линии.
 */
function arrowPoints(points: readonly Point[], p: Profile): Point[] | null {
  const n = points.length;
  if (n < 2) return null;
  const tip = points[n - 1];
  const prev = points[n - 2];
  const dx = tip.x - prev.x;
  const dy = tip.y - prev.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return null;
  const ux = dx / len;
  const uy = dy / len;
  const bx = tip.x - ux * p.arrowLength;
  const by = tip.y - uy * p.arrowLength;
  const nx = -uy * p.arrowHalfWidth;
  const ny = ux * p.arrowHalfWidth;
  return [{ x: bx + nx, y: by + ny }, tip, { x: bx - nx, y: by - ny }];
}

/** Линия: flow — сплошная, comment — штриховая тонкая выноска; стрелка — отдельной полилинией. */
function lineElements(line: Polyline, p: Profile): string[] {
  const dashed = line.role === 'comment';
  const style = dashed
    ? `stroke-width="${fmtNum(p.thinLineWidth)}" stroke-dasharray="${fmtNum(p.dash[0])} ${fmtNum(p.dash[1])}"`
    : `stroke-width="${fmtNum(p.lineWidth)}"`;
  const els = [
    `<polyline points="${pointsAttr(line.points)}" fill="none" stroke="${STROKE}" ${style}/>`,
  ];
  if (line.arrow) {
    const arrow = arrowPoints(line.points, p);
    if (arrow !== null) {
      els.push(
        `<polyline points="${pointsAttr(arrow)}" fill="none" stroke="${STROKE}" stroke-width="${fmtNum(p.lineWidth)}" stroke-linejoin="round"/>`,
      );
    }
  }
  return els;
}

/**
 * Layout -> SVG-строка (раздел 8). Порядок: символы, линии, подписи — как в массивах Layout.
 * Вывод детерминирован и не заканчивается переводом строки.
 */
export function renderSvg(layout: Layout, opts?: { padding?: number; fitText?: boolean }): string {
  const fitText = opts?.fitText ?? false;
  const p = profileFor(layout.a);
  const pad = opts?.padding ?? 5;
  const width = layout.width + 2 * pad;
  const height = layout.height + 2 * pad;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmtNum(width)}mm" height="${fmtNum(height)}mm" ` +
      `viewBox="${fmtNum(-pad)} ${fmtNum(-pad)} ${fmtNum(width)} ${fmtNum(height)}">`,
  ];
  for (const s of layout.symbols) {
    for (const el of symbolElements(s, p, fitText)) out.push(`  ${el}`);
  }
  for (const line of layout.lines) {
    for (const el of lineElements(line, p)) out.push(`  ${el}`);
  }
  for (const label of layout.labels) {
    out.push(`  ${labelElement(label, fitText)}`);
  }
  out.push('</svg>');
  return out.join('\n');
}

function labelElement(label: TextLabel, fitText: boolean): string {
  return textElement(label.text, label.x, label.y, label.anchor, label.fontSize, fitText);
}
