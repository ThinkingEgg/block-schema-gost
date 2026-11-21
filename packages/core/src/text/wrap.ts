import type { Profile } from '../geometry/profile';
import { LINE_STEP } from '../geometry/profile';
import { innerSpan } from '../geometry/shapes';
import type { SymbolKind } from '../geometry/types';
import type { TextMeasurer } from './measure';

/** Разрыв после этих знаков допустим для слишком длинного «слова» (раздел 4.5). */
const BREAK_AFTER = new Set([',', '+', '-', '*', '/', '=', '<', '>', '≠', '≤', '≥', '(']);

/** Одиночные операторы: строка не заканчивается ими, если это не ухудшает максимум (раздел 6). */
const LONE_OPERATORS = new Set(['+', '-', '*', '/', '=', '<', '>', '≠', '≤', '≥', ':=']);

/** Высота текстового блока из n строк: fontSize + (n − 1)·1.7·fontSize; 0 при n = 0. */
export function textBlockHeight(n: number, fontSize: number): number {
  if (n <= 0) return 0;
  return fontSize + (n - 1) * (LINE_STEP * fontSize);
}

/**
 * Доступная ширина каждой из n строк. Строка k занимает полосу [top + k·step, top + k·step + fontSize]
 * относительно центра; ширина берётся на более удалённом от центра краю полосы.
 */
function bandWidths(
  kind: SymbolKind,
  w: number,
  h: number,
  fontSize: number,
  n: number,
  p: Profile,
): number[] {
  const top = -textBlockHeight(n, fontSize) / 2;
  const step = p.lineStep * fontSize;
  const widths: number[] = [];
  for (let k = 0; k < n; k++) {
    const y0 = top + k * step;
    const y1 = y0 + fontSize;
    widths.push(innerSpan(kind, w, h, Math.max(Math.abs(y0), Math.abs(y1)), p));
  }
  return widths;
}

/** Границы символов кода (в индексах UTF-16), включая конец слова. */
function boundaries(word: string): number[] {
  const ends: number[] = [];
  let pos = 0;
  for (const ch of word) {
    pos += ch.length;
    ends.push(pos);
  }
  return ends;
}

/** Режим разрыва слова, которое не влезает в строку целиком. */
type BreakMode = 'operator-or-char' | 'char';

/**
 * Длина первой части слова, которая идёт на строку шириной `avail`.
 * `operator-or-char`: сначала самый длинный префикс с разрывом после знака из BREAK_AFTER,
 * иначе по символам. `char`: сразу по символам. Не меньше одного символа.
 */
function breakPoint(
  word: string,
  avail: number,
  m: TextMeasurer,
  fontSize: number,
  mode: BreakMode,
): number {
  const ends = boundaries(word);
  if (mode === 'operator-or-char') {
    let cut: number | null = null;
    for (const j of ends) {
      if (
        j < word.length &&
        BREAK_AFTER.has(word[j - 1]) &&
        m.width(word.slice(0, j), fontSize) <= avail
      ) {
        cut = j;
      }
    }
    if (cut !== null) return cut;
  }
  let chars = ends[0] ?? word.length;
  for (const j of ends) {
    if (m.width(word.slice(0, j), fontSize) > avail) break;
    chars = j;
  }
  return chars;
}

/** Набирает одну строку из начала списка слов. `rest` — оставшиеся слова (возможно, пустой список). */
function takeLine(
  words: string[],
  avail: number,
  m: TextMeasurer,
  fontSize: number,
  mode: BreakMode,
): { line: string; rest: string[] } {
  const first = words[0];
  if (m.width(first, fontSize) > avail) {
    const cut = breakPoint(first, avail, m, fontSize, mode);
    if (cut >= first.length) return { line: first, rest: words.slice(1) };
    return { line: first.slice(0, cut), rest: [first.slice(cut), ...words.slice(1)] };
  }
  let line = first;
  let i = 1;
  while (i < words.length) {
    const candidate = `${line} ${words[i]}`;
    if (m.width(candidate, fontSize) > avail) break;
    line = candidate;
    i++;
  }
  return { line, rest: words.slice(i) };
}

/** Жадный перенос на одинаковой ширине `avail`. Явные `\n` всегда разрывают строку. */
function greedy(
  text: string,
  avail: number,
  m: TextMeasurer,
  fontSize: number,
  mode: BreakMode,
): string[] {
  if (text === '') return [];
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let words = paragraph.split(' ');
    do {
      const next = takeLine(words, avail, m, fontSize, mode);
      lines.push(next.line);
      words = next.rest;
    } while (words.length > 0);
  }
  return lines;
}

/**
 * Единица переноса для балансировки: диапазон [start, end) исходного текста.
 * Единицы соединяются пробелом (разрыв съедает пробел) или стоят внутри слова (разрыв без пробела).
 */
interface Piece {
  start: number;
  end: number;
  /** Разрыв перед единицей обязателен: она начинает следующую явную строку (`\n`). */
  mandatory: boolean;
}

/**
 * Единицы для балансировки (раздел 4.5): слова по пробелам и явные строки (`\n`).
 * Слово шире `limit` (самая узкая полоса) делится по знакам из BREAK_AFTER; обычные слова не делятся.
 */
function splitPieces(text: string, limit: number, m: TextMeasurer, fontSize: number): Piece[] {
  const pieces: Piece[] = [];
  let paragraphStart = 0;
  text.split('\n').forEach((paragraph, paragraphIndex) => {
    let wordStart = paragraphStart;
    paragraph.split(' ').forEach((word, wordIndex) => {
      const wordEnd = wordStart + word.length;
      const cuts = [wordStart];
      if (m.width(word, fontSize) > limit) {
        for (let i = 1; i < word.length; i++) {
          if (BREAK_AFTER.has(word[i - 1])) cuts.push(wordStart + i);
        }
      }
      cuts.push(wordEnd);
      for (let c = 0; c + 1 < cuts.length; c++) {
        pieces.push({
          start: cuts[c],
          end: cuts[c + 1],
          mandatory: paragraphIndex > 0 && wordIndex === 0 && c === 0,
        });
      }
      wordStart = wordEnd + 1;
    });
    paragraphStart += paragraph.length + 1;
  });
  return pieces;
}

/** Последний токен строки (через пробел) — одиночный оператор. */
function endsWithLoneOperator(line: string): boolean {
  const tokens = line.split(' ');
  return LONE_OPERATORS.has(tokens[tokens.length - 1]);
}

/** Первый токен строки — число или идентификатор длиной не больше 2 знаков. */
function startsWithShortToken(line: string): boolean {
  const first = line.split(' ')[0];
  return first.length > 0 && first.length <= 2 && /^[\p{L}\p{N}_]+$/u.test(first);
}

/**
 * Сбалансированный перенос на ровно `widths.length` строк (раздел 6, «Сбалансированный перенос»).
 * Сначала DP минимизирует максимальное отношение ширина строки / доступная ширина строки.
 * Затем среди разбиений с тем же максимумом — DP минимизирует штрафы: за строку, оканчивающуюся
 * одиночным оператором, и за следующую строку, начинающуюся с короткого токена.
 * Возвращает null, если текст не помещается в эти полосы.
 */
function balancedWrap(
  text: string,
  widths: number[],
  fontSize: number,
  m: TextMeasurer,
): string[] | null {
  const lines = widths.length;
  const pieces = splitPieces(text, Math.min(...widths), m, fontSize);
  const count = pieces.length;
  if (count < lines) return null;

  // Данные отрезка [p, i): индекс p * stride + i.
  const stride = count + 1;
  const id = (p: number, i: number): number => p * stride + i;
  const width = new Array<number>(stride * stride).fill(0);
  const allowed = new Array<boolean>(stride * stride).fill(false);
  const endsOp = new Array<number>(stride * stride).fill(0);
  const startsShort = new Array<number>(stride * stride).fill(0);
  // Ширина отрезка растёт с его концом: от каждого начала идём, пока отрезок влезает в самую широкую полосу.
  const widest = Math.max(...widths);
  for (let p = 0; p < count; p++) {
    for (let i = p + 1; i <= count; i++) {
      const line = text.slice(pieces[p].start, pieces[i - 1].end);
      const w = m.width(line, fontSize);
      if (w > widest) break;
      const k = id(p, i);
      allowed[k] = true;
      width[k] = w;
      endsOp[k] = endsWithLoneOperator(line) ? 1 : 0;
      startsShort[k] = startsWithShortToken(line) ? 1 : 0;
      // Отрезок не может пересекать обязательный разрыв: дальше от этого начала идти не нужно.
      if (i < count && pieces[i].mandatory) break;
    }
  }

  // Отношение отрезка [p, i) на строке с индексом line; Infinity — не влезает или запрещён.
  const ratio = (p: number, i: number, line: number): number => {
    const cell = id(p, i);
    if (!allowed[cell]) return Infinity;
    const w = width[cell];
    const cap = widths[line];
    if (w > cap) return Infinity;
    return w === 0 ? 0 : w / cap;
  };
  // Проход 1: минимальный максимум отношений.
  let best = new Array<number>(stride).fill(Infinity);
  best[0] = 0;
  for (let line = 0; line < lines; line++) {
    const next = new Array<number>(stride).fill(Infinity);
    for (let i = 1; i <= count; i++) {
      for (let p = 0; p < i; p++) {
        if (best[p] === Infinity) continue;
        const r = ratio(p, i, line);
        if (r === Infinity) continue;
        const v = Math.max(best[p], r);
        if (v < next[i]) next[i] = v;
      }
    }
    best = next;
  }
  const optimum = best[count];
  if (optimum === Infinity) return null;

  // Проход 2: среди разбиений с максимумом не больше optimum — минимальный штраф.
  let cost = new Array<number>(stride).fill(Infinity);
  cost[0] = 0;
  const parents: number[][] = [];
  for (let line = 0; line < lines; line++) {
    const next = new Array<number>(stride).fill(Infinity);
    const parent = new Array<number>(stride).fill(-1);
    for (let i = 1; i <= count; i++) {
      for (let p = 0; p < i; p++) {
        if (cost[p] === Infinity) continue;
        const r = ratio(p, i, line);
        if (r === Infinity || r > optimum) continue;
        const cell = id(p, i);
        const penalty = (line < lines - 1 ? endsOp[cell] : 0) + (line > 0 ? startsShort[cell] : 0);
        const v = cost[p] + penalty;
        if (v < next[i]) {
          next[i] = v;
          parent[i] = p;
        }
      }
    }
    parents.push(parent);
    cost = next;
  }
  if (cost[count] === Infinity) return null;

  const result: string[] = [];
  let end = count;
  for (let line = lines - 1; line >= 0; line--) {
    const start = parents[line][end];
    result.push(text.slice(pieces[start].start, pieces[end - 1].end));
    end = start;
  }
  return result.reverse();
}

/**
 * Перенос внутри фигуры (раздел 4.5, «Сбалансированный перенос»). Перебирает число строк
 * n = 1, 2, … пока блок помещается по высоте с отступом pad; первое n, при котором текст
 * помещается, даёт разбиение с минимальным максимальным отношением ширины к полосе.
 * Возвращает строки или null, если текст не помещается.
 */
export function wrapInShape(
  text: string,
  kind: SymbolKind,
  w: number,
  h: number,
  fontSize: number,
  m: TextMeasurer,
  p: Profile,
): string[] | null {
  if (text === '') return [];
  for (let n = 1; textBlockHeight(n, fontSize) <= h - 2 * p.pad; n++) {
    const widths = bandWidths(kind, w, h, fontSize, n, p);
    const lines = balancedWrap(text, widths, fontSize, m);
    if (lines !== null) return lines;
  }
  return null;
}

/**
 * Принудительный перенос (раздел 4.5). Сначала wrapInShape; иначе — перенос по словам на ширине
 * innerSpan при yRel = 0, слово, которое не влезает целиком, разрывается по символам.
 * Строк может быть больше, чем помещается по высоте.
 */
export function wrapForced(
  text: string,
  kind: SymbolKind,
  w: number,
  h: number,
  fontSize: number,
  m: TextMeasurer,
  p: Profile,
): string[] {
  const shaped = wrapInShape(text, kind, w, h, fontSize, m, p);
  if (shaped !== null) return shaped;
  return greedy(text, innerSpan(kind, w, h, 0, p), m, fontSize, 'char');
}

/** Перенос в прямоугольник фиксированной ширины без ограничения по высоте (для комментария). */
export function wrapToWidth(
  text: string,
  maxWidth: number,
  fontSize: number,
  m: TextMeasurer,
): string[] {
  return greedy(text, maxWidth, m, fontSize, 'operator-or-char');
}

/**
 * Размер символа «Комментарий» по уже перенесённым строкам (раздел 6):
 * w = commentBracket + pad + max ширины строк; h = высота текста + 2.
 */
export function commentSize(
  lines: readonly string[],
  fontSize: number,
  m: TextMeasurer,
  p: Profile,
): { w: number; h: number } {
  const maxWidth = lines.reduce((acc, line) => Math.max(acc, m.width(line, fontSize)), 0);
  return {
    w: p.commentBracket + p.pad + maxWidth,
    h: textBlockHeight(lines.length, fontSize) + 2,
  };
}
