export interface PhysicalSize {
  widthMm: number;
  heightMm: number;
}

const SVG_ROOT_RE = /<svg\b[^>]*>/i;
const LENGTH_MM_RE = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*mm\s*$/i;

function rootTagOf(svg: string): { tag: string; start: number; end: number } {
  const match = SVG_ROOT_RE.exec(svg);
  if (match === null) throw new Error('SVG не содержит корневого элемента <svg>');
  return { tag: match[0], start: match.index, end: match.index + match[0].length };
}

function readAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = re.exec(tag);
  if (match === null) return null;
  return match[1] ?? match[2] ?? null;
}

function setAttr(tag: string, name: string, value: string): string {
  const re = new RegExp(`(\\s${name}\\s*=\\s*)(?:"[^"]*"|'[^']*')`, 'i');
  if (re.test(tag)) return tag.replace(re, `$1"${value}"`);
  const close = tag.endsWith('/>') ? '/>' : '>';
  return `${tag.slice(0, -close.length)} ${name}="${value}"${close}`;
}

/** Физические размеры из атрибутов width/height корня SVG (в мм). */
export function svgPhysicalSize(svg: string): PhysicalSize | null {
  const { tag } = rootTagOf(svg);
  const width = readAttr(tag, 'width');
  const height = readAttr(tag, 'height');
  if (width === null || height === null) return null;
  const wm = LENGTH_MM_RE.exec(width);
  const hm = LENGTH_MM_RE.exec(height);
  if (wm === null || hm === null) return null;
  return { widthMm: Number(wm[1]), heightMm: Number(hm[1]) };
}

/**
 * Копия SVG с явными пиксельными width/height для растеризации в canvas.
 * viewBox сохраняется, поэтому физическая компоновка не меняется.
 */
export function resizeSvgForRaster(svg: string, widthPx: number, heightPx: number): string {
  const { tag, start, end } = rootTagOf(svg);
  let resized = setAttr(tag, 'width', String(widthPx));
  resized = setAttr(resized, 'height', String(heightPx));
  return `${svg.slice(0, start)}${resized}${svg.slice(end)}`;
}
