import type { Lang } from '../model/types';

/**
 * Цель присваивания для шагов 1 (раздел 4.3): идентификатор с обращениями `.name` и `[…]`.
 * Сложные выражения слева (например `f() += 1`) шагом 1 не распознаются.
 */
const TARGET = String.raw`[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*|\[[^\[\]]*\])*`;
const POST_STEP = new RegExp(String.raw`^(${TARGET})\s*(\+\+|--)$`, 'u');
const PRE_STEP = new RegExp(String.raw`^(\+\+|--)\s*(${TARGET})$`, 'u');
const COMPOUND = new RegExp(String.raw`^(${TARGET})\s*([-+*/%])=\s*(.+)$`, 'u');

/** Операторы шага 2; `:=` стоит раньше `=`, чтобы присваивание не переписывалось повторно. */
const OPERATOR = /==|!=|<=|>=|:=|&&|\|\||\/\/|!|=|%/g;

/** Слова шага 3 целиком (не часть идентификатора). */
const WORD = /(?<![\p{L}\p{N}_])(and|or|not|True|true|False|false)(?![\p{L}\p{N}_])/gu;

const RU_WORDS = new Map<string, string>([
  ['and', 'и'],
  ['or', 'или'],
  ['not', 'не'],
  ['True', 'истина'],
  ['true', 'истина'],
  ['False', 'ложь'],
  ['false', 'ложь'],
]);

const EN_WORDS = new Map<string, string>([
  ['True', 'true'],
  ['False', 'false'],
]);

/** Шаг 1: целиком-инкремент и составное присваивание. */
function applyWholeStatement(text: string): string {
  const post = POST_STEP.exec(text);
  if (post) {
    const [, target, op] = post;
    return `${target} := ${target} ${op === '++' ? '+' : '-'} 1`;
  }
  const pre = PRE_STEP.exec(text);
  if (pre) {
    const [, op, target] = pre;
    return `${target} := ${target} ${op === '++' ? '+' : '-'} 1`;
  }
  const compound = COMPOUND.exec(text);
  if (compound) {
    const [, target, op, rhs] = compound;
    return `${target} := ${target} ${op} ${rhs.trim()}`;
  }
  return text;
}

/** Шаг 2: операторы. Каждый оператор заменяется один раз (проход по исходной строке). */
function replaceOperators(text: string, lang: Lang): string {
  return text.replace(OPERATOR, (op) => {
    switch (op) {
      case '==':
        return '=';
      case '!=':
        return '≠';
      case '<=':
        return '≤';
      case '>=':
        return '≥';
      case ':=':
        return ':=';
      case '&&':
        return lang === 'ru' ? 'и' : 'and';
      case '||':
        return lang === 'ru' ? 'или' : 'or';
      case '!':
        return lang === 'ru' ? 'не ' : 'not ';
      case '=':
        return ':=';
      case '//':
        return ' div ';
      case '%':
        return ' mod ';
      default:
        return op;
    }
  });
}

/** Шаг 3: слова целиком. */
function replaceWords(text: string, lang: Lang): string {
  const map = lang === 'ru' ? RU_WORDS : EN_WORDS;
  return text.replace(WORD, (word) => map.get(word) ?? word);
}

interface Segment {
  quoted: boolean;
  text: string;
}

/** Индекс закрывающей кавычки для открывающей в позиции `open`, или -1. */
function closingQuote(text: string, open: number): number {
  const quote = text[open];
  for (let j = open + 1; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === quote) return j;
  }
  return -1;
}

/** Делит строку на части в кавычках и вне их. Незакрытая кавычка защищает хвост строки. */
function segments(text: string): Segment[] {
  const out: Segment[] = [];
  let plainStart = 0;
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '"' && text[i] !== "'") {
      i++;
      continue;
    }
    const close = closingQuote(text, i);
    if (i > plainStart) out.push({ quoted: false, text: text.slice(plainStart, i) });
    const end = close === -1 ? text.length : close + 1;
    out.push({ quoted: true, text: text.slice(i, end) });
    i = end;
    plainStart = end;
  }
  if (plainStart < text.length) out.push({ quoted: false, text: text.slice(plainStart) });
  return out;
}

/**
 * Математическая нотация текста блока (раздел 4.3).
 * Подстроки в одинарных и двойных кавычках не меняются; остальное проходит шаги 1–4.
 */
export function toMath(text: string, lang: Lang): string {
  const stepped = applyWholeStatement(text.trim());
  return segments(stepped)
    .map((seg) => {
      if (seg.quoted) return seg.text;
      // Шаг 4 (схлопывание пробелов) — только вне кавычек.
      return replaceWords(replaceOperators(seg.text, lang), lang).replace(/\s+/g, ' ');
    })
    .join('')
    .trim();
}
