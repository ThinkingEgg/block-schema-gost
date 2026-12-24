// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse, type GostDocument } from '@gost/core';
import { exportImage, ImageTooLargeError } from '../src/export/image';
import { makeChunk } from '../src/export/png';
import { rasterSize } from '../src/export/raster';
import type { RenderedScheme } from '../src/store/derive';
import { renderScheme } from '../src/store/derive';
import { NEW_DOCUMENT_TEXT } from '../src/store/template';

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function docOf(text: string): GostDocument {
  const result = parse(text);
  if (result.document === undefined) throw new Error('текст не разбирается');
  return result.document;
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

function stubCanvasPng(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  writeU32(ihdr, 0, width);
  writeU32(ihdr, 4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return concat(
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', new Uint8Array([1])),
    makeChunk('IEND', new Uint8Array()),
  );
}

interface Chunk {
  type: string;
  data: Uint8Array;
}

function parseChunks(bytes: Uint8Array): Chunk[] {
  const chunks: Chunk[] = [];
  let offset = 8;
  while (offset < bytes.length) {
    const length =
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
      0;
    chunks.push({
      type: String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7],
      ),
      data: bytes.subarray(offset + 8, offset + 8 + length),
    });
    offset += 12 + length;
  }
  return chunks;
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

interface FakeContext {
  fillStyle: string;
  fillRect: ReturnType<typeof vi.fn>;
  drawImage: ReturnType<typeof vi.fn>;
}

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  decoding = '';
  srcSetHistory: string[] = [];
  _src = '';
  fail = false;

  get src(): string {
    return this._src;
  }

  set src(value: string) {
    this._src = value;
    this.srcSetHistory.push(value);
    if (value === '') return;
    queueMicrotask(() => {
      if (this.fail) this.onerror?.();
      else this.onload?.();
    });
  }
}

interface Harness {
  canvas: HTMLCanvasElement | null;
  context: FakeContext | null;
  image: FakeImage | null;
  createdUrls: Blob[];
  revokedUrls: string[];
  createObjectURL: ReturnType<typeof vi.fn>;
  revokeObjectURL: ReturnType<typeof vi.fn>;
  toBlobType: string | null;
  toBlobResult: Blob | null | 'default';
  imageFails: boolean;
  contextAvailable: boolean;
  createCanvasCalls: number;
}

function setupDom(): Harness {
  const h: Harness = {
    canvas: null,
    context: null,
    image: null,
    createdUrls: [],
    revokedUrls: [],
    createObjectURL: vi.fn((blob: Blob) => {
      h.createdUrls.push(blob);
      return 'blob:test-url';
    }),
    revokeObjectURL: vi.fn((url: string) => {
      h.revokedUrls.push(url);
    }),
    toBlobType: null,
    toBlobResult: 'default',
    imageFails: false,
    contextAvailable: true,
    createCanvasCalls: 0,
  };
  let urlCounter = 0;
  h.createObjectURL.mockImplementation((blob: Blob) => {
    h.createdUrls.push(blob);
    urlCounter += 1;
    return `blob:test-${urlCounter}`;
  });

  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: h.createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: h.revokeObjectURL,
  });

  class BoundFakeImage extends FakeImage {
    constructor() {
      super();
      h.image = this;
    }
  }
  vi.stubGlobal('Image', BoundFakeImage);

  const originalCreate = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: unknown) => {
    if (tagName.toLowerCase() !== 'canvas') {
      return originalCreate(tagName, options as ElementCreationOptions | undefined);
    }
    h.createCanvasCalls += 1;
    const canvas = originalCreate('canvas') as HTMLCanvasElement;
    h.canvas = canvas;
    const ctx: FakeContext = {
      fillStyle: '',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    };
    h.context = ctx;
    vi.spyOn(canvas, 'getContext').mockImplementation(((type: string) =>
      type === '2d' && h.contextAvailable
        ? (ctx as unknown as CanvasRenderingContext2D)
        : null) as never);
    canvas.toBlob = ((callback: BlobCallback, type?: string) => {
      h.toBlobType = type ?? null;
      const bytes = stubCanvasPng(canvas.width, canvas.height);
      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);
      const blob =
        h.toBlobResult === 'default' ? new Blob([buffer], { type: 'image/png' }) : h.toBlobResult;
      queueMicrotask(() => callback(blob));
    }) as typeof canvas.toBlob;
    return canvas;
  }) as typeof document.createElement);

  return h;
}

function tinyRendered(): RenderedScheme {
  const doc = docOf(NEW_DOCUMENT_TEXT);
  return renderScheme(doc, doc.schemes[0].id);
}

describe('exportImage: PNG 300 dpi', () => {
  let h: Harness;

  beforeEach(() => {
    h = setupDom();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('рисует схему на белом фоне в размере 300 dpi и добавляет pHYs', async () => {
    const rendered = tinyRendered();
    const widthMm = rendered.layout.width + 10;
    const heightMm = rendered.layout.height + 10;
    const expected = rasterSize(widthMm, heightMm);

    const blob = await exportImage(rendered, 'png');
    expect(blob.type).toBe('image/png');

    // Подготовка SVG-изображения: пиксельные размеры, автономный Blob, освобождение URL.
    expect(h.createdUrls).toHaveLength(1);
    expect(h.createdUrls[0].type).toBe('image/svg+xml;charset=utf-8');
    const rasterSvg = await h.createdUrls[0].text();
    expect(rasterSvg).toContain(`width="${expected.width}" height="${expected.height}"`);
    expect(rasterSvg).toContain(`viewBox="-5 -5 ${widthMm} ${heightMm}"`);
    expect(h.revokedUrls).toEqual(['blob:test-1']);

    // Canvas: размеры, белый фон до отрисовки, отрисовка изображения.
    expect(h.canvas).not.toBeNull();
    expect(h.context).not.toBeNull();
    const ctx = h.context as FakeContext;
    expect(ctx.fillStyle).toBe('#ffffff');
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, expected.width, expected.height);
    expect(ctx.drawImage).toHaveBeenCalledWith(h.image, 0, 0, expected.width, expected.height);
    expect(ctx.fillRect.mock.invocationCallOrder[0]).toBeLessThan(
      ctx.drawImage.mock.invocationCallOrder[0],
    );
    expect(h.toBlobType).toBe('image/png');

    // Ресурсы освобождены.
    expect(h.canvas?.width).toBe(0);
    expect(h.canvas?.height).toBe(0);
    expect(h.image?.src).toBe('');
    expect(h.image?.onload).toBeNull();
    expect(h.image?.onerror).toBeNull();

    // PNG: IHDR-размеры, pHYs 300 dpi (11811 px/м, единица «метр»), CRC.
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunks = parseChunks(bytes);
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
    expect(readU32(chunks[0].data, 0)).toBe(expected.width);
    expect(readU32(chunks[0].data, 4)).toBe(expected.height);
    expect(readU32(chunks[1].data, 0)).toBe(11811);
    expect(readU32(chunks[1].data, 4)).toBe(11811);
    expect(chunks[1].data[8]).toBe(1);
  });

  it('при ошибке декодирования SVG отклоняет промис и освобождает URL', async () => {
    const h2 = h;
    // Заставляем FakeImage завершиться ошибкой.
    class FailingImage extends FakeImage {
      constructor() {
        super();
        h2.image = this;
        this.fail = true;
      }
    }
    vi.stubGlobal('Image', FailingImage);

    await expect(exportImage(tinyRendered(), 'png')).rejects.toThrow('SVG');
    expect(h2.createCanvasCalls).toBe(0);
    expect(h2.revokedUrls).toEqual(['blob:test-1']);
    expect(h2.image?.src).toBe('');
  });

  it('освобождает canvas, если toBlob вернул null', async () => {
    h.toBlobResult = null;
    await expect(exportImage(tinyRendered(), 'png')).rejects.toThrow('PNG');
    expect(h.canvas?.width).toBe(0);
    expect(h.canvas?.height).toBe(0);
    expect(h.revokedUrls).toEqual(['blob:test-1']);
  });

  it('отклоняет экспорт при отсутствии 2D-контекста и освобождает ресурсы', async () => {
    h.contextAvailable = false;
    await expect(exportImage(tinyRendered(), 'png')).rejects.toThrow('2D');
    expect(h.canvas?.width).toBe(0);
    expect(h.canvas?.height).toBe(0);
    expect(h.revokedUrls).toEqual(['blob:test-1']);
  });

  it('до создания canvas бросает ImageTooLargeError для огромной схемы', async () => {
    const rendered = tinyRendered();
    const huge: RenderedScheme = {
      ...rendered,
      layout: { ...rendered.layout, width: 1e9, height: 1e9 },
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10000000mm" height="10000000mm"></svg>',
    };
    await expect(exportImage(huge, 'png')).rejects.toBeInstanceOf(ImageTooLargeError);
    expect(h.createCanvasCalls).toBe(0);
    expect(h.createObjectURL).not.toHaveBeenCalled();
    expect(h.revokeObjectURL).not.toHaveBeenCalled();
  });

  it('бросает ImageTooLargeError при переполнении размеров из layout без размеров SVG', async () => {
    const rendered = tinyRendered();
    const huge: RenderedScheme = {
      ...rendered,
      layout: { ...rendered.layout, width: Number.MAX_VALUE, height: 100 },
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>',
    };
    await expect(exportImage(huge, 'png')).rejects.toBeInstanceOf(ImageTooLargeError);
    expect(h.createCanvasCalls).toBe(0);
  });

  it('неизвестный формат отклоняется', async () => {
    await expect(exportImage(tinyRendered(), 'pdf' as 'png')).rejects.toThrow('формат');
  });
});
