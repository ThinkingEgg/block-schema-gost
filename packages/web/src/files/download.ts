/** Максимальная длина одной смысловой части имени файла (символы Unicode). */
const MAX_NAME_PART_LENGTH = 60;
/** Недопустимые в именах файлов Windows/macOS/Linux символы и управляющие коды. */
const INVALID_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f]+/g;
/** Зарезервированные имена устройств Windows (проверяются до первой точки). */
const RESERVED_WINDOWS_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function truncateCodePoints(value: string, max: number): string {
  const chars = [...value];
  return chars.length <= max ? value : chars.slice(0, max).join('');
}

function trimNameEdges(value: string): string {
  return value.replace(/^[\s.-]+|[\s.-]+$/g, '');
}

/** Безопасная часть имени файла: без путей, запрещённых символов, хвостовых точек и имён устройств. */
export function safeFileNamePart(raw: string): string {
  const cleaned = trimNameEdges(
    raw.normalize('NFC').replace(INVALID_NAME_CHARS, '-').replace(/\s+/g, ' '),
  );
  const trimmed = trimNameEdges(truncateCodePoints(cleaned, MAX_NAME_PART_LENGTH));
  if (trimmed === '') return '';
  const firstSegment = trimmed.split('.')[0] ?? '';
  return RESERVED_WINDOWS_NAME.test(firstSegment) ? `_${trimmed}` : trimmed;
}

function stripExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

export type ExportFileFormat = 'svg' | 'png' | 'pdf';

/** Имя файла экспорта: `<файл> - <схема>.<svg|png|pdf>` с безопасными частями. */
export function exportFileName(
  fileName: string,
  schemeName: string,
  format: ExportFileFormat,
  fallbackName = 'схема',
): string {
  const filePart = safeFileNamePart(stripExtension(fileName));
  const schemePart = safeFileNamePart(schemeName);
  const stem =
    [filePart, schemePart].filter((part) => part !== '').join(' - ') ||
    safeFileNamePart(fallbackName) ||
    'схема';
  return `${stem}.${format}`;
}

/** Скачивание Blob с временным object URL, который освобождается после клика. */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
