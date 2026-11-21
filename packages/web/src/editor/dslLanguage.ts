import { StreamLanguage, type StreamParser } from '@codemirror/language';

/** Ключевые слова обоих языков (раздел 3.1 спеки ядра); подсвечиваются вне строк. */
const KEYWORDS = new Set([
  // ru
  'документ',
  'настройки',
  'алгоритм',
  'функция',
  'процесс',
  'ввод',
  'вывод',
  'вызов',
  'если',
  'иначе',
  'для',
  'пока',
  'делать',
  'выбор',
  'вариант',
  'прервать',
  'продолжить',
  'вернуть',
  'пусто',
  'комментарий',
  'разрыв',
  'инвертировать',
  'далее',
  'начало',
  'конец',
  'нотация',
  'циклы',
  'возврат',
  'размер',
  'язык',
  // en
  'document',
  'settings',
  'algorithm',
  'function',
  'process',
  'input',
  'output',
  'call',
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'break',
  'continue',
  'return',
  'pass',
  'comment',
  'page-break',
  'invert',
  'fallthrough',
  'start',
  'end',
  'notation',
  'loops',
  'language',
]);

/** Значения настроек (раздел 3.1). */
const VALUES = new Set([
  'математическая',
  'код',
  'классические',
  'граница',
  'линия',
  'терминатор',
  'авто',
  'русский',
  'английский',
  'math',
  'code',
  'classic',
  'loop-limit',
  'line',
  'terminator',
  'auto',
  'ru',
  'en',
]);

const WORD = /^[\p{L}_][\p{L}\p{N}_-]*/u;
const NUMBER = /^\d+/;

const dsl: StreamParser<null> = {
  name: 'gost-dsl',
  startState: () => null,
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.peek() === '"') {
      stream.next();
      let escaped = false;
      let ch = stream.next();
      while (ch !== undefined) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          break;
        }
        ch = stream.next();
      }
      return 'string';
    }
    if (stream.match(NUMBER)) return 'number';
    const word = stream.match(WORD);
    if (word !== null && typeof word !== 'boolean') {
      const text = word[0].toLowerCase();
      if (KEYWORDS.has(text)) return 'keyword';
      if (VALUES.has(text)) return 'atom';
      return null;
    }
    const ch = stream.peek();
    stream.next();
    if (ch === '[' || ch === ']') return 'bracket';
    if (ch === ':' || ch === ',') return 'punctuation';
    return null;
  },
};

/** Подсветка DSL `.gost` через StreamLanguage. */
export const dslLanguage = StreamLanguage.define(dsl);
