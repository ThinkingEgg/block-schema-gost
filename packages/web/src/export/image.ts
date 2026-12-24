import { PAGE_PADDING_MM, type RenderedScheme } from '../store/derive';
import { EXPORT_DPI, PIXELS_PER_METER, rasterSize, type PixelSize } from './raster';
import { injectPngDensity } from './png';
import { embedFont } from './font';
import { resizeSvgForRaster, svgPhysicalSize } from './svg';

export { ImageTooLargeError } from './errors';
export { EXPORT_DPI, PIXELS_PER_METER } from './raster';

export const SVG_MIME_TYPE = 'image/svg+xml';
export const PNG_MIME_TYPE = 'image/png';

function physicalSizeOf(rendered: RenderedScheme): { widthMm: number; heightMm: number } {
  const fromSvg = svgPhysicalSize(rendered.svg);
  if (fromSvg !== null) return fromSvg;
  const pad = PAGE_PADDING_MM;
  return {
    widthMm: rendered.layout.width + 2 * pad,
    heightMm: rendered.layout.height + 2 * pad,
  };
}

function loadSvgImage(image: HTMLImageElement, url: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      image.onload = null;
      image.onerror = null;
    };
    image.onload = () => {
      cleanup();
      resolve();
    };
    image.onerror = () => {
      cleanup();
      reject(new Error('Не удалось декодировать SVG для PNG-экспорта'));
    };
    image.src = url;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error('Не удалось получить PNG из canvas'));
        return;
      }
      resolve(blob);
    }, PNG_MIME_TYPE);
  });
}

async function exportPng(rendered: RenderedScheme): Promise<Blob> {
  const physical = physicalSizeOf(rendered);
  const { width, height }: PixelSize = rasterSize(physical.widthMm, physical.heightMm, EXPORT_DPI);
  const rasterSvg = embedFont(resizeSvgForRaster(rendered.svg, width, height));

  let image: HTMLImageElement | null = null;
  let objectUrl: string | null = null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    const svgBlob = new Blob([rasterSvg], { type: `${SVG_MIME_TYPE};charset=utf-8` });
    objectUrl = URL.createObjectURL(svgBlob);
    image = new Image();
    image.decoding = 'async';
    await loadSvgImage(image, objectUrl);

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('Недоступен 2D-контекст canvas для экспорта');

    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const rawPng = await canvasToPngBlob(canvas);
    const source = new Uint8Array(await rawPng.arrayBuffer());
    const withDensity = injectPngDensity(source, PIXELS_PER_METER);
    const buffer = new ArrayBuffer(withDensity.byteLength);
    new Uint8Array(buffer).set(withDensity);
    return new Blob([buffer], { type: PNG_MIME_TYPE });
  } finally {
    if (image !== null) {
      image.onload = null;
      image.onerror = null;
      image.src = '';
    }
    if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    if (canvas !== null) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/**
 * Автономный экспорт текущей отрисованной схемы в SVG или PNG 300 dpi.
 * SVG сохраняет физические размеры в мм; PNG получает белый фон и pHYs 300 dpi.
 */
export async function exportImage(rendered: RenderedScheme, format: 'svg' | 'png'): Promise<Blob> {
  if (format === 'svg') {
    return new Blob([embedFont(rendered.svg)], { type: SVG_MIME_TYPE });
  }
  if (format === 'png') {
    return exportPng(rendered);
  }
  throw new Error(`Неподдерживаемый формат экспорта: ${String(format)}`);
}
