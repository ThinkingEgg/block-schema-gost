const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHUNK_OVERHEAD = 12; // длина (4) + тип (4) + CRC (4)

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 по стандарту PNG (ISO 3309 / ITU-T V.42), без инверсии на входе/выходе наружу. */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = (CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function writeUint32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function typeBytes(type: string): Uint8Array {
  if (type.length !== 4) throw new Error('Тип PNG-чанка должен состоять из 4 символов');
  return new Uint8Array([
    type.charCodeAt(0),
    type.charCodeAt(1),
    type.charCodeAt(2),
    type.charCodeAt(3),
  ]);
}

function typeName(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

/** Собирает PNG-чанк: длина, тип, данные, CRC по типу и данным. */
export function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const typeCode = typeBytes(type);
  const chunk = new Uint8Array(CHUNK_OVERHEAD + data.length);
  writeUint32(chunk, 0, data.length);
  chunk.set(typeCode, 4);
  chunk.set(data, 8);
  const crc = crc32(chunk, 4, 8 + data.length);
  writeUint32(chunk, 8 + data.length, crc);
  return chunk;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

/** Чанк pHYs: пикселей на метр по осям X/Y и единица измерения 1 (метр). */
export function makePhysChunk(pixelsPerMeter: number): Uint8Array {
  if (!Number.isInteger(pixelsPerMeter) || pixelsPerMeter <= 0 || pixelsPerMeter > 0xffffffff) {
    throw new RangeError('Недопустимая плотность PNG (пикселей на метр)');
  }
  const data = new Uint8Array(9);
  writeUint32(data, 0, pixelsPerMeter);
  writeUint32(data, 4, pixelsPerMeter);
  data[8] = 1;
  return makeChunk('pHYs', data);
}

interface PngChunk {
  type: string;
  raw: Uint8Array;
}

/**
 * Вставляет/заменяет pHYs в готовом PNG сразу после IHDR, не пересжимая изображение.
 * CRC нового чанка считается по типу и данным; чужие чанки и их CRC сохраняются как есть.
 */
export function injectPngDensity(png: Uint8Array, pixelsPerMeter: number): Uint8Array {
  if (!hasPngSignature(png)) throw new Error('Повреждённый PNG: неверная сигнатура');
  const physChunk = makePhysChunk(pixelsPerMeter);
  const chunks: PngChunk[] = [];
  let offset = PNG_SIGNATURE.length;
  let sawIhdr = false;

  while (offset < png.length) {
    if (offset + CHUNK_OVERHEAD > png.length) {
      throw new Error('Повреждённый PNG: обрезан заголовок чанка');
    }
    const length = readUint32(png, offset);
    const end = offset + CHUNK_OVERHEAD + length;
    if (length > 0x7fffffff || end > png.length) {
      throw new Error('Повреждённый PNG: длина чанка выходит за пределы файла');
    }
    const type = typeName(png, offset + 4);
    if (!sawIhdr) {
      if (type !== 'IHDR' || length !== 13) {
        throw new Error('Повреждённый PNG: первым должен идти IHDR длины 13');
      }
      sawIhdr = true;
    }
    if (type !== 'pHYs') chunks.push({ type, raw: png.subarray(offset, end) });
    offset = end;
  }
  if (!sawIhdr) throw new Error('Повреждённый PNG: отсутствует IHDR');

  let total = PNG_SIGNATURE.length + physChunk.length;
  for (const chunk of chunks) total += chunk.raw.length;
  const out = new Uint8Array(total);
  out.set(PNG_SIGNATURE, 0);
  let cursor = PNG_SIGNATURE.length;
  for (const chunk of chunks) {
    out.set(chunk.raw, cursor);
    cursor += chunk.raw.length;
    if (chunk.type === 'IHDR') {
      out.set(physChunk, cursor);
      cursor += physChunk.length;
    }
  }
  return out;
}
