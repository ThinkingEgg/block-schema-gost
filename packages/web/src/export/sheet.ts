import { gostMeasurer, renderSvg } from '@gost/core';
import type { Layout } from '@gost/core';
import type { PrintOptions } from './printOptions';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type TextAnchor = 'start' | 'middle' | 'end';
type StampAlign = 'start' | 'center' | 'end';

const SHEET_SIZES = {
  A4: { width: 210, height: 297 },
  A3: { width: 420, height: 297 },
} as const;

/** Поля рамки по ГОСТ 2.104: слева 20 мм под подшивку, остальные — по 5 мм. */
const FRAME_MARGIN = { left: 20, top: 5, right: 5, bottom: 5 } as const;

/** Зазор между рамкой/штампом и областью контента, мм. */
const CONTENT_GAP = 5;

/** Поля листа без рамки и полоса под простой номер страницы, мм. */
const PAGE_MARGIN = 10;
const PAGE_NUMBER_SPACE = 10;

/** Основная надпись: формы 1 (185×55) и 2а (185×15) по ГОСТ 2.104. */
const STAMP_WIDTH = 185;
const STAMP_FIRST_HEIGHT = 55;
const STAMP_NEXT_HEIGHT = 15;

const FRAME_STROKE = 0.7;
const THIN_STROKE = 0.35;
const COLOR = '#000';
const FONT_FAMILY = "GOSTRUS, 'GOST type B', 'GOST Type BU', 'ISOCPEUR', sans-serif";
const FONT_STEPS: readonly number[] = [5, 3.5, 2.5];
const MIN_FONT_SIZE = 2.5;
const LINE_SPACING = 1.25;
const PAGE_NUMBER_FONT = 3.5;
const ELLIPSIS = '…';

function fmt(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} должен быть целым положительным числом`);
  }
}

function sheetSizeOf(options: PrintOptions): { width: number; height: number } {
  const size: { width: number; height: number } | undefined = SHEET_SIZES[options.paper];
  if (size === undefined)
    throw new RangeError(`неизвестный формат листа: ${String(options.paper)}`);
  return size;
}

/**
 * Геометрия листа и области контента в миллиметрах. Координаты `x`/`y` — левый верхний угол
 * области контента от левого верхнего угла листа. A4 — только книжный, A3 — только альбомный.
 * Без рамки внизу оставлена полоса под простой номер листа.
 */
export function sheetGeometry(
  options: PrintOptions,
  page: number,
): {
  width: number;
  height: number;
  x: number;
  y: number;
  contentWidth: number;
  contentHeight: number;
} {
  assertPositiveInteger(page, 'page');
  const size = sheetSizeOf(options);

  if (options.frame) {
    const stampHeight = page === 1 ? STAMP_FIRST_HEIGHT : STAMP_NEXT_HEIGHT;
    const x = FRAME_MARGIN.left + CONTENT_GAP;
    const y = FRAME_MARGIN.top + CONTENT_GAP;
    const contentWidth = size.width - FRAME_MARGIN.left - FRAME_MARGIN.right - 2 * CONTENT_GAP;
    const stampTop = size.height - FRAME_MARGIN.bottom - stampHeight;
    const contentHeight = stampTop - CONTENT_GAP - y;
    return { width: size.width, height: size.height, x, y, contentWidth, contentHeight };
  }

  const x = PAGE_MARGIN;
  const y = PAGE_MARGIN;
  return {
    width: size.width,
    height: size.height,
    x,
    y,
    contentWidth: size.width - 2 * PAGE_MARGIN,
    contentHeight: size.height - 2 * PAGE_MARGIN - PAGE_NUMBER_SPACE,
  };
}

function normalizeText(value: string): string {
  const source = typeof value === 'string' ? value : '';
  return source
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const XML_ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => XML_ENTITIES[ch] ?? ch);
}

function svgText(
  content: string,
  x: number,
  y: number,
  fontSize: number,
  anchor: TextAnchor,
): string {
  return (
    `<text x="${fmt(x)}" y="${fmt(y)}" font-family="${FONT_FAMILY}" ` +
    `font-size="${fmt(fontSize)}" font-style="italic" text-anchor="${anchor}" fill="${COLOR}" ` +
    `textLength="${fmt(gostMeasurer.width(content, fontSize))}" lengthAdjust="spacingAndGlyphs">` +
    `${escapeXml(content)}</text>`
  );
}

function fontSizesAtMost(maxFont: number): readonly number[] {
  const sizes = FONT_STEPS.filter((size) => size <= maxFont + 1e-9);
  return sizes.length > 0 ? sizes : [MIN_FONT_SIZE];
}

function appendEllipsis(line: string, maxWidth: number, fontSize: number): string {
  if (gostMeasurer.width(`${line}${ELLIPSIS}`, fontSize) <= maxWidth) return `${line}${ELLIPSIS}`;
  const chars = Array.from(line);
  while (chars.length > 0) {
    chars.pop();
    const candidate = `${chars.join('').trimEnd()}${ELLIPSIS}`;
    if (gostMeasurer.width(candidate, fontSize) <= maxWidth) return candidate;
  }
  return gostMeasurer.width(ELLIPSIS, fontSize) <= maxWidth ? ELLIPSIS : '';
}

function fitSingleLine(
  raw: string,
  maxWidth: number,
  maxFont: number,
): { text: string; fontSize: number } | null {
  const text = normalizeText(raw);
  if (text === '' || maxWidth <= 0) return null;
  const sizes = fontSizesAtMost(maxFont);
  for (const fontSize of sizes) {
    if (gostMeasurer.width(text, fontSize) <= maxWidth) return { text, fontSize };
  }
  const fontSize = sizes[sizes.length - 1] ?? MIN_FONT_SIZE;
  const shortened = appendEllipsis(text, maxWidth, fontSize);
  return shortened === '' ? null : { text: shortened, fontSize };
}

function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(' ')) {
    if (word === '') continue;
    const candidate = current === '' ? word : `${current} ${word}`;
    if (gostMeasurer.width(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current !== '') {
      lines.push(current);
      current = '';
    }
    if (gostMeasurer.width(word, fontSize) <= maxWidth) {
      current = word;
      continue;
    }
    let chunk = '';
    for (const ch of word) {
      const next = `${chunk}${ch}`;
      if (chunk !== '' && gostMeasurer.width(next, fontSize) > maxWidth) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = next;
      }
    }
    current = chunk;
  }
  if (current !== '') lines.push(current);
  return lines;
}

function maxLinesFor(maxHeight: number, fontSize: number, lineHeight: number): number {
  return Math.max(1, Math.floor((maxHeight - fontSize) / lineHeight + 1e-9) + 1);
}

function fitWrapped(
  raw: string,
  maxWidth: number,
  maxHeight: number,
  maxFont: number,
): { lines: string[]; fontSize: number; lineHeight: number } | null {
  const text = normalizeText(raw);
  if (text === '' || maxWidth <= 0 || maxHeight <= 0) return null;
  const sizes = fontSizesAtMost(maxFont);
  for (const fontSize of sizes) {
    const lineHeight = fontSize * LINE_SPACING;
    const lines = wrapText(text, maxWidth, fontSize);
    if (lines.length <= maxLinesFor(maxHeight, fontSize, lineHeight)) {
      return { lines, fontSize, lineHeight };
    }
  }
  const fontSize = sizes[sizes.length - 1] ?? MIN_FONT_SIZE;
  const lineHeight = fontSize * LINE_SPACING;
  const maxLines = maxLinesFor(maxHeight, fontSize, lineHeight);
  const lines = wrapText(text, maxWidth, fontSize);
  if (lines.length <= maxLines) return { lines, fontSize, lineHeight };
  const kept = lines.slice(0, maxLines);
  const lastIndex = kept.length - 1;
  kept[lastIndex] = appendEllipsis(kept[lastIndex] ?? '', maxWidth, fontSize);
  return { lines: kept, fontSize, lineHeight };
}

interface StampTextConfig {
  maxFont: number;
  align?: StampAlign;
  wrap?: boolean;
  padX?: number;
  padY?: number;
}

/**
 * Отрисовка основной надписи в локальных координатах (0,0 — левый верхний угол штампа).
 * Сетка повторяет форму 1 (185×55) и форму 2а (185×15) по ГОСТ 2.104.
 */
function buildStamp(
  form: 1 | 2,
  options: PrintOptions,
  page: number,
  total: number,
  stampX: number,
  stampY: number,
): string {
  const lines: string[] = [];
  const clips: string[] = [];
  const textGroups: string[] = [];
  let clipSequence = 0;

  const addLine = (x1: number, y1: number, x2: number, y2: number, width: number): void => {
    lines.push(
      `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" ` +
        `stroke="${COLOR}" stroke-width="${fmt(width)}"/>`,
    );
  };
  const addRect = (x: number, y: number, w: number, h: number, width: number): void => {
    lines.push(
      `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" ` +
        `fill="none" stroke="${COLOR}" stroke-width="${fmt(width)}"/>`,
    );
  };
  const addText = (raw: string, box: Box, config: StampTextConfig): void => {
    const align = config.align ?? 'center';
    const anchor: TextAnchor = align === 'center' ? 'middle' : align;
    const wrap = config.wrap ?? false;
    const padX = config.padX ?? 0.7;
    const padY = config.padY ?? 0.45;
    const maxWidth = box.w - 2 * padX;
    const maxHeight = box.h - 2 * padY;
    if (maxWidth <= 0 || maxHeight <= 0) return;
    const maxFont = Math.min(config.maxFont, maxHeight);
    const x =
      align === 'center'
        ? box.x + box.w / 2
        : align === 'end'
          ? box.x + box.w - padX
          : box.x + padX;
    const elements: string[] = [];

    if (wrap) {
      const fit = fitWrapped(raw, maxWidth, maxHeight, maxFont);
      if (fit === null) return;
      const blockHeight = fit.fontSize + (fit.lines.length - 1) * fit.lineHeight;
      const firstBaseline = box.y + (box.h - blockHeight) / 2 + fit.fontSize;
      fit.lines.forEach((line, index) => {
        elements.push(
          svgText(line, x, firstBaseline + index * fit.lineHeight, fit.fontSize, anchor),
        );
      });
    } else {
      const fit = fitSingleLine(raw, maxWidth, maxFont);
      if (fit === null) return;
      const baseline = box.y + (box.h + fit.fontSize) / 2;
      elements.push(svgText(fit.text, x, baseline, fit.fontSize, anchor));
    }
    if (elements.length === 0) return;
    const clipId = `sheet-stamp-clip-${++clipSequence}`;
    clips.push(
      `<clipPath id="${clipId}"><rect x="${fmt(box.x)}" y="${fmt(box.y)}" ` +
        `width="${fmt(box.w)}" height="${fmt(box.h)}"/></clipPath>`,
    );
    textGroups.push(`<g clip-path="url(#${clipId})">${elements.join('')}</g>`);
  };

  const main = FRAME_STROKE;
  const thin = THIN_STROKE;
  const changeColumns = [0, 7, 17, 40, 55, 65];
  const changeLabels = ['Изм.', 'Лист', '№ докум.', 'Подп.', 'Дата'];

  if (form === 1) {
    addRect(0, 0, STAMP_WIDTH, STAMP_FIRST_HEIGHT, main);
    // Основные разделители формы 1.
    addLine(65, 0, 65, 55, main);
    addLine(65, 15, 185, 15, main);
    addLine(135, 15, 135, 55, main);
    addLine(0, 25, 65, 25, main);
    addLine(135, 35, 185, 35, main);
    addLine(65, 40, 185, 40, main);
    addLine(150, 15, 150, 35, main);
    addLine(167, 15, 167, 35, main);
    addLine(155, 35, 155, 40, main);
    // Тонкие линии таблицы изменений и подписей.
    for (const y of [5, 10, 15, 20, 30, 35, 40, 45, 50]) addLine(0, y, 65, y, thin);
    addLine(7, 0, 7, 25, thin);
    addLine(17, 0, 17, 55, thin);
    addLine(40, 0, 40, 55, thin);
    addLine(55, 0, 55, 55, thin);
    // Тонкие линии граф «Лит.», «Масса», «Масштаб».
    addLine(135, 20, 185, 20, thin);
    addLine(140, 20, 140, 35, thin);
    addLine(145, 20, 145, 35, thin);

    changeLabels.forEach((label, index) => {
      const x = changeColumns[index] ?? 0;
      const next = changeColumns[index + 1] ?? x;
      addText(label, { x, y: 20, w: next - x, h: 5 }, { maxFont: 3.5, padX: 0.25, padY: 0.4 });
    });

    const signatureRows: readonly { label: string; name: string }[] = [
      { label: 'Разраб.', name: options.author },
      { label: 'Пров.', name: options.reviewer },
      { label: 'Т.контр.', name: '' },
      { label: 'Н.контр.', name: '' },
      { label: 'Утв.', name: '' },
      { label: '', name: '' },
    ];
    signatureRows.forEach((row, index) => {
      const y = 25 + index * 5;
      addText(
        row.label,
        { x: 0, y, w: 17, h: 5 },
        { maxFont: 3.5, align: 'start', padX: 0.7, padY: 0.4 },
      );
      addText(
        row.name,
        { x: 17, y, w: 23, h: 5 },
        { maxFont: 3.5, align: 'start', padX: 0.7, padY: 0.4 },
      );
    });

    addText(options.designation, { x: 65, y: 0, w: 120, h: 15 }, { maxFont: 5 });
    addText(options.title, { x: 65, y: 15, w: 70, h: 25 }, { maxFont: 5, wrap: true });
    addText('Лит.', { x: 135, y: 15, w: 15, h: 5 }, { maxFont: 3.5, padX: 0.25 });
    addText('Масса', { x: 150, y: 15, w: 17, h: 5 }, { maxFont: 3.5, padX: 0.25 });
    addText('Масштаб', { x: 167, y: 15, w: 18, h: 5 }, { maxFont: 3.5, padX: 0.25 });
    addText('Лист', { x: 135, y: 35, w: 10, h: 5 }, { maxFont: 3.5, align: 'start', padX: 0.25 });
    addText(String(page), { x: 145, y: 35, w: 10, h: 5 }, { maxFont: 3.5 });
    addText('Листов', { x: 155, y: 35, w: 15, h: 5 }, { maxFont: 3.5, align: 'start', padX: 0.25 });
    addText(String(total), { x: 170, y: 35, w: 15, h: 5 }, { maxFont: 3.5 });
    addText(options.organization, { x: 135, y: 40, w: 50, h: 15 }, { maxFont: 3.5, wrap: true });
  } else {
    addRect(0, 0, STAMP_WIDTH, STAMP_NEXT_HEIGHT, main);
    // Основные разделители формы 2а.
    addLine(65, 0, 65, 15, main);
    addLine(175, 0, 175, 15, main);
    addLine(175, 7, 185, 7, main);
    // Тонкие линии таблицы изменений.
    for (const x of [7, 17, 40, 55]) addLine(x, 0, x, 15, thin);
    addLine(0, 5, 65, 5, thin);
    addLine(0, 10, 65, 10, thin);

    changeLabels.forEach((label, index) => {
      const x = changeColumns[index] ?? 0;
      const next = changeColumns[index + 1] ?? x;
      addText(label, { x, y: 10, w: next - x, h: 5 }, { maxFont: 3.5, padX: 0.25, padY: 0.4 });
    });
    addText(options.designation, { x: 65, y: 0, w: 110, h: 15 }, { maxFont: 5 });
    addText('Лист', { x: 175, y: 0, w: 10, h: 7 }, { maxFont: 3.5, padX: 0.25 });
    addText(String(page), { x: 175, y: 7, w: 10, h: 8 }, { maxFont: 5 });
  }

  const out: string[] = [`  <g transform="translate(${fmt(stampX)} ${fmt(stampY)})">`];
  for (const line of lines) out.push(`    ${line}`);
  if (clips.length > 0) {
    out.push('    <defs>');
    for (const clip of clips) out.push(`      ${clip}`);
    out.push('    </defs>');
  }
  for (const group of textGroups) out.push(`    ${group}`);
  out.push('  </g>');
  return out.join('\n');
}

/**
 * Вложение результата renderSvg(layout, { padding: 0 }) во внешний SVG с системой координат
 * в миллиметрах. У вложенного корня убираем единицы `mm`: внутри внешнего viewBox пользовательская
 * единица уже равна миллиметру, а `width="Nmm"` браузер перевёл бы в CSS-пиксели и увеличил бы
 * схему в 96/25,4 раза. Численные width/height и viewBox совпадают, поэтому масштаб остаётся 1:1.
 */
function embedLayout(layout: Layout): string {
  const svg = renderSvg(layout, { padding: 0, fitText: true });
  const rootEnd = svg.indexOf('>');
  if (rootEnd < 0) return svg;
  const root = svg
    .slice(0, rootEnd + 1)
    .replace(/^<svg\b/, '<svg x="0" y="0" overflow="visible"')
    .replace(/\swidth="[^"]*"/, ` width="${fmt(layout.width)}"`)
    .replace(/\sheight="[^"]*"/, ` height="${fmt(layout.height)}"`);
  return `${root}${svg.slice(rootEnd + 1)}`;
}

/**
 * Полный SVG листа с физическими размерами в мм. Схема вкладывается в область контента
 * без масштабирования (1 единица layout = 1 мм). Контур может выступать за габарит
 * на половину толщины линии. При `frame: false` рисуется только простой номер листа.
 */
export function renderSheet(
  layout: Layout,
  options: PrintOptions,
  page: number,
  total: number,
): string {
  assertPositiveInteger(page, 'page');
  assertPositiveInteger(total, 'total');
  if (page > total) {
    throw new RangeError('номер листа не может превышать общее число листов');
  }
  const geometry = sheetGeometry(options, page);
  if (layout.width > geometry.contentWidth || layout.height > geometry.contentHeight) {
    throw new RangeError('Схема выходит за границы печатной области');
  }
  const left = geometry.x + (geometry.contentWidth - layout.width) / 2;
  const width = geometry.width;
  const height = geometry.height;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}mm" height="${fmt(height)}mm" ` +
      `viewBox="0 0 ${fmt(width)} ${fmt(height)}">`,
    `  <rect x="0" y="0" width="${fmt(width)}" height="${fmt(height)}" fill="#ffffff"/>`,
    `    <g transform="translate(${fmt(left)} ${fmt(geometry.y)})">`,
    `      ${embedLayout(layout)}`,
    '    </g>',
  ];

  if (options.frame) {
    const frameX = FRAME_MARGIN.left;
    const frameY = FRAME_MARGIN.top;
    const frameWidth = width - FRAME_MARGIN.left - FRAME_MARGIN.right;
    const frameHeight = height - FRAME_MARGIN.top - FRAME_MARGIN.bottom;
    out.push(
      `  <rect x="${fmt(frameX)}" y="${fmt(frameY)}" width="${fmt(frameWidth)}" ` +
        `height="${fmt(frameHeight)}" fill="none" stroke="${COLOR}" ` +
        `stroke-width="${fmt(FRAME_STROKE)}"/>`,
    );
    const form = page === 1 ? 1 : 2;
    const stampHeight = form === 1 ? STAMP_FIRST_HEIGHT : STAMP_NEXT_HEIGHT;
    const stampX = width - FRAME_MARGIN.right - STAMP_WIDTH;
    const stampY = height - FRAME_MARGIN.bottom - stampHeight;
    out.push(buildStamp(form, options, page, total, stampX, stampY));
  } else {
    const bandTop = geometry.y + geometry.contentHeight;
    const baseline = bandTop + (PAGE_NUMBER_SPACE + PAGE_NUMBER_FONT) / 2;
    out.push(`  ${svgText(String(page), width / 2, baseline, PAGE_NUMBER_FONT, 'middle')}`);
  }

  out.push('</svg>');
  return out.join('\n');
}
