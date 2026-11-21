/** Измерение ширины строки в миллиметрах для заданного размера шрифта (раздел 4.4). */
export interface TextMeasurer {
  width(text: string, fontSize: number): number;
}

const WIDE_UPPER = new Set([...'ЖШЩЫЮФMW']);
const WIDE_LOWER = new Set([...'жшщыюфmw']);
const NARROW = new Set(['i', 'l', 'j', '!', ',', '.', ':', ';', "'", '|']);

/**
 * Ширина знака в единицах d = fontSize / 10 (таблица ГОСТ 2.304 тип Б, раздел 4.4).
 * Буквы вне кириллицы и латиницы классифицируются по регистру Unicode.
 */
function units(ch: string): number {
  if (ch === ' ') return 2;
  if (NARROW.has(ch)) return 1;
  if (/[0-9]/.test(ch)) return 5;
  if (WIDE_UPPER.has(ch)) return 7;
  if (WIDE_LOWER.has(ch)) return 6;
  if (/\p{Lu}/u.test(ch)) return 6;
  if (/\p{Ll}/u.test(ch)) return 5;
  return 4;
}

/**
 * Метрики ГОСТ 2.304 тип Б. Между соседними знаками — интервал 2d, после последнего — нет.
 * Строка должна быть одной строкой текста: `\n` не измеряется как отдельный случай.
 */
export const gostMeasurer: TextMeasurer = {
  width(text, fontSize) {
    const chars = [...text];
    if (chars.length === 0) return 0;
    let total = 2 * (chars.length - 1);
    for (const ch of chars) total += units(ch);
    return (total * fontSize) / 10;
  },
};
