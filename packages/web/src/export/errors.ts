/** Ошибка экспорта: размеры изображения недопустимы или не помещаются в canvas. */
export class ImageTooLargeError extends Error {
  constructor(message = 'Размер изображения превышает допустимые пределы') {
    super(message);
    this.name = 'ImageTooLargeError';
  }
}
