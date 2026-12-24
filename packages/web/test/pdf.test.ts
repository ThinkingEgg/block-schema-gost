import { parse } from '@gost/core';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { exportImage } from '../src/export/image';
import { exportPdf, planPages } from '../src/export/pdf';
import { defaultPrintOptions } from '../src/export/printOptions';

vi.mock('../src/export/image', () => ({
  exportImage: vi.fn(async () => {
    const pixel =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    return new Blob([Buffer.from(pixel, 'base64')], { type: 'image/png' });
  }),
}));

const options = defaultPrintOptions('Тест документа');
const doc = parse('алгоритм "Алгоритм":\n  процесс "действие"\n').document!;

describe('PDF документа', () => {
  it('ставит main первым, сохраняя исходный порядок остальных схем и исходный документ', () => {
    const schemes = ['first', 'main', 'last'].map((name) => ({
      ...doc.schemes[0],
      name,
      id: name,
      body: [{ kind: 'process' as const, id: `block-${name}`, text: name }],
    }));
    const pages = planPages({ ...doc, schemes }, options);
    expect(pages.map((page) => page.schemeId)).toEqual(['main', 'first', 'last']);
    expect(schemes.map((scheme) => scheme.id)).toEqual(['first', 'main', 'last']);
  });

  it.each([
    ['A4', 210, 297],
    ['A3', 420, 297],
  ] as const)('формирует многостраничный %s в миллиметрах', async (paper, w, h) => {
    vi.mocked(exportImage).mockClear();
    const long = parse('алгоритм "Пример":\n' + '  процесс "шаг"\n'.repeat(20)).document!;
    const blob = await exportPdf(long, { ...options, paper, frame: true, author: 'Иванов' });
    expect(blob.type).toBe('application/pdf');
    const pdf = await PDFDocument.load(await blob.arrayBuffer());
    expect(pdf.getTitle()).toBe(options.title);
    expect(pdf.getAuthor()).toBe('Иванов');
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    expect(exportImage).toHaveBeenCalledTimes(pdf.getPageCount());
    for (const page of pdf.getPages()) {
      expect((page.getWidth() * 25.4) / 72).toBeCloseTo(w);
      expect((page.getHeight() * 25.4) / 72).toBeCloseTo(h);
    }
  });
});
