import {
  layoutScheme,
  gostMeasurer,
  paginateScheme,
  PaginationError,
  type GostDocument,
  type Layout,
} from '@gost/core';
import { PDFDocument } from 'pdf-lib';
import { t } from '../i18n';
import { exportImage } from './image';
import type { PrintOptions } from './printOptions';
import { renderSheet, sheetGeometry } from './sheet';

const PT_PER_MM = 72 / 25.4;

/** Сначала определяем сквозные номера и общее число листов для основной надписи. */
export function planPages(doc: GostDocument, options: PrintOptions): Layout[] {
  const pages: Layout[] = [];
  const schemes = [...doc.schemes];
  const main = schemes.findIndex((s) => /^main(?:\s*\(.*\))?$/i.test(s.name.trim()));
  if (main > 0) schemes.unshift(...schemes.splice(main, 1));
  for (const scheme of schemes) {
    const firstPage = pages.length + 1;
    // В пределах схемы сохраняем одну высоту, даже при переходе с формы 1 на 2а.
    const area = sheetGeometry(options, firstPage);
    try {
      const layout = layoutScheme(doc, scheme.id);
      const parts = paginateScheme(scheme, layout, {
        firstPage,
        width: area.contentWidth,
        height: area.contentHeight,
      });
      // Единая ширина для центрирования всех листов схемы, включая выноски разрывов.
      let right = layout.width;
      for (const part of parts) {
        for (const symbol of part.symbols) right = Math.max(right, symbol.x + symbol.w);
        for (const line of part.lines) {
          for (const point of line.points) right = Math.max(right, point.x);
        }
        for (const label of part.labels) {
          const factor = label.anchor === 'start' ? 1 : label.anchor === 'middle' ? 0.5 : 0;
          right = Math.max(
            right,
            label.x + factor * gostMeasurer.width(label.text, label.fontSize),
          );
        }
      }
      for (const part of parts) pages.push({ ...part, width: Math.min(right, part.width) });
    } catch (error) {
      if (!(error instanceof PaginationError)) throw error;
      const message = t('print.layoutError', { name: scheme.name, reason: error.message });
      const hint = options.paper === 'A4' && error.code === 'width' ? ` ${t('print.tryA3')}` : '';
      throw new PaginationError(error.code, message + hint);
    }
  }
  return pages;
}

/** Последовательно растеризуем листы в 300 dpi, сохраняя физический масштаб 1:1. */
export async function exportPdf(doc: GostDocument, options: PrintOptions): Promise<Blob> {
  const pages = planPages(doc, options);
  const pdf = await PDFDocument.create();
  pdf.setTitle(options.title || doc.title || doc.schemes[0].name);
  pdf.setCreator(t('app.name'));
  if (options.frame && options.author) pdf.setAuthor(options.author);
  for (const [index, layout] of pages.entries()) {
    const number = index + 1;
    const area = sheetGeometry(options, number);
    const svg = renderSheet(layout, options, number, pages.length);
    const png = await exportImage(
      { svg, layout, schemeId: layout.schemeId, internalErrors: [] },
      'png',
    );
    const image = await pdf.embedPng(await png.arrayBuffer());
    // Сразу сжимаем каналы изображения, не удерживаем несжатые пиксели до save().
    await image.embed();
    const page = pdf.addPage([area.width * PT_PER_MM, area.height * PT_PER_MM]);
    page.drawImage(image, { x: 0, y: 0, ...page.getSize() });
  }
  const bytes = await pdf.save();
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
}
