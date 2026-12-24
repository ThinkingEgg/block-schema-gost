import { ImageTooLargeError } from './errors';

/** Разрешение растрового экспорта: PNG формируется с плотностью 300 dpi. */
export const EXPORT_DPI = 300;

/** Пикселей на метр для 300 dpi: round(300 / 0,0254) = 11811 (значение для pHYs). */
export const PIXELS_PER_METER = Math.round(EXPORT_DPI / 0.0254);

/** Предел стороны canvas: больше браузеры либо не поддерживают, либо выделяют чрезмерную память. */
export const MAX_CANVAS_SIDE_PX = 16384;

/** Предел площади canvas (100 Мп): защита от исчерпания памяти при больших схемах. */
export const MAX_CANVAS_AREA_PX = 100_000_000;

export interface PixelSize {
  width: number;
  height: number;
}

/**
 * Переводит физический размер в миллиметрах в целые пиксели canvas при заданном dpi.
 * Бросает ImageTooLargeError при некорректных, переполняющих или слишком больших размерах.
 */
export function rasterSize(widthMm: number, heightMm: number, dpi: number = EXPORT_DPI): PixelSize {
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm) || widthMm <= 0 || heightMm <= 0) {
    throw new ImageTooLargeError('Недопустимый физический размер изображения');
  }
  if (!Number.isFinite(dpi) || dpi <= 0) {
    throw new ImageTooLargeError('Недопустимое разрешение изображения');
  }

  const pxPerMm = dpi / 25.4;
  const rawWidth = widthMm * pxPerMm;
  const rawHeight = heightMm * pxPerMm;
  if (!Number.isFinite(rawWidth) || !Number.isFinite(rawHeight)) {
    throw new ImageTooLargeError('Размер изображения переполняет допустимый диапазон');
  }

  const width = Math.round(rawWidth);
  const height = Math.round(rawHeight);
  if (width < 1 || height < 1) {
    throw new ImageTooLargeError('Размер изображения слишком мал');
  }
  if (width > MAX_CANVAS_SIDE_PX || height > MAX_CANVAS_SIDE_PX) {
    throw new ImageTooLargeError(
      `Сторона изображения ${width}×${height} px превышает предел ${MAX_CANVAS_SIDE_PX} px`,
    );
  }
  if (width * height > MAX_CANVAS_AREA_PX) {
    throw new ImageTooLargeError(
      `Площадь изображения ${width}×${height} px превышает предел ${MAX_CANVAS_AREA_PX} px`,
    );
  }
  return { width, height };
}
