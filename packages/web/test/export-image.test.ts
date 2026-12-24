import { describe, expect, it } from 'vitest';
import { parse, type GostDocument } from '@gost/core';
import { exportImage, ImageTooLargeError } from '../src/export/image';
import { crc32, injectPngDensity, makeChunk, makePhysChunk } from '../src/export/png';
import { rasterSize } from '../src/export/raster';
import { resizeSvgForRaster, svgPhysicalSize } from '../src/export/svg';
import { PAGE_PADDING_MM, renderScheme } from '../src/store/derive';
import { NEW_DOCUMENT_TEXT } from '../src/store/template';

function docOf(text: string): GostDocument {
  const result = parse(text);
  if (result.document === undefined) throw new Error('текст не разбирается');
  return result.document;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function writeU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

interface ParsedChunk {
  type: string;
  data: Uint8Array;
  raw: Uint8Array;
}

function parsePng(bytes: Uint8Array): ParsedChunk[] {
  const chunks: ParsedChunk[] = [];
  let offset = 8;
  while (offset < bytes.length) {
    const length =
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
      0;
    const end = offset + 12 + length;
    chunks.push({
      type: String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7],
      ),
      data: bytes.subarray(offset + 8, offset + 8 + length),
      raw: bytes.subarray(offset, end),
    });
    offset = end;
  }
  return chunks;
}

function rawPng(withOldPhys: boolean): Uint8Array {
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  writeU32(ihdr, 0, 10);
  writeU32(ihdr, 4, 20);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const parts = [signature, makeChunk('IHDR', ihdr)];
  if (withOldPhys) {
    const oldPhys = new Uint8Array(9);
    writeU32(oldPhys, 0, 2835);
    writeU32(oldPhys, 4, 2835);
    oldPhys[8] = 1;
    parts.push(makeChunk('pHYs', oldPhys));
  }
  parts.push(makeChunk('IDAT', new Uint8Array([1, 2, 3, 4])));
  parts.push(makeChunk('IEND', new Uint8Array()));
  return concat(...parts);
}

describe('экспорт SVG', () => {
  it('возвращает автономный SVG с физическими размерами в мм и MIME', async () => {
    const doc = docOf(NEW_DOCUMENT_TEXT);
    const rendered = renderScheme(doc, doc.schemes[0].id);
    const blob = await exportImage(rendered, 'svg');
    expect(blob.type).toBe('image/svg+xml');
    const text = await blob.text();
    expect(text).toContain('Reserved Font Name GOSTRUS');
    expect(text).toContain('@font-face');
    expect(text).toContain('lengthAdjust="spacingAndGlyphs"');
    expect(text).toContain(rendered.svg.slice(rendered.svg.indexOf('>') + 1));
    expect(text).toContain('xmlns="http://www.w3.org/2000/svg"');
    const widthMm = rendered.layout.width + 2 * PAGE_PADDING_MM;
    const heightMm = rendered.layout.height + 2 * PAGE_PADDING_MM;
    expect(text).toContain(`width="${widthMm}mm"`);
    expect(text).toContain(`height="${heightMm}mm"`);
  });

  it('читает физический размер из корня SVG', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="120.5mm" height="80mm"><rect/></svg>';
    expect(svgPhysicalSize(svg)).toEqual({ widthMm: 120.5, heightMm: 80 });
  });

  it('подменяет только width/height корня на пиксели для растеризации', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="-5 -5 100 50">' +
      '<rect width="1" height="1"/></svg>';
    const out = resizeSvgForRaster(svg, 1181, 591);
    expect(out).toContain(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1181" height="591" viewBox="-5 -5 100 50">',
    );
    expect(out).toContain('<rect width="1" height="1"/>');
  });
});

describe('расчёт пикселей PNG 300 dpi', () => {
  it('переводит миллиметры в пиксели с округлением', () => {
    expect(rasterSize(25.4, 50.8)).toEqual({ width: 300, height: 600 });
    expect(rasterSize(210, 297)).toEqual({ width: 2480, height: 3508 });
  });

  it('защищает от переполнения, NaN и слишком больших canvas', () => {
    expect(() => rasterSize(Number.MAX_VALUE, 10)).toThrow(ImageTooLargeError);
    expect(() => rasterSize(Number.POSITIVE_INFINITY, 10)).toThrow(ImageTooLargeError);
    expect(() => rasterSize(Number.NaN, 10)).toThrow(ImageTooLargeError);
    expect(() => rasterSize(0, 10)).toThrow(ImageTooLargeError);
    expect(() => rasterSize(10_000, 10)).toThrow(ImageTooLargeError);
    // Стороны по отдельности в пределах лимита, но площадь — нет.
    expect(() => rasterSize(1300, 1300)).toThrow(ImageTooLargeError);
  });
});

describe('PNG pHYs и CRC', () => {
  it('CRC-32 совпадает с контрольным значением', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('чанк pHYs для 300 dpi имеет точные байты и CRC', () => {
    expect(hex(makePhysChunk(11811))).toBe('000000097048597300002e2300002e230178a53f76');
  });

  it('вставляет pHYs сразу после IHDR и сохраняет остальные чанки', () => {
    const input = rawPng(false);
    const output = injectPngDensity(input, 11811);
    const chunks = parsePng(output);
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
    expect(hex(chunks[1].data)).toBe('00002e2300002e2301');
    expect(hex(chunks[1].raw.subarray(chunks[1].raw.length - 4))).toBe('78a53f76');
    for (const chunk of chunks) {
      const expected = crc32(chunk.raw, 4, chunk.raw.length - 4);
      const actual =
        ((chunk.raw[chunk.raw.length - 4] << 24) |
          (chunk.raw[chunk.raw.length - 3] << 16) |
          (chunk.raw[chunk.raw.length - 2] << 8) |
          chunk.raw[chunk.raw.length - 1]) >>>
        0;
      expect(actual, chunk.type).toBe(expected);
    }
    expect(hex(chunks[2].data)).toBe('01020304');
  });

  it('заменяет уже имеющийся pHYs, а не дублирует его', () => {
    const output = injectPngDensity(rawPng(true), 11811);
    const chunks = parsePng(output);
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
    expect(hex(chunks[1].data)).toBe('00002e2300002e2301');
  });

  it('отклоняет повреждённый PNG', () => {
    expect(() => injectPngDensity(new Uint8Array([1, 2, 3]), 11811)).toThrow();
    const input = rawPng(false);
    expect(() => injectPngDensity(input.subarray(0, input.length - 5), 11811)).toThrow();
  });
});
