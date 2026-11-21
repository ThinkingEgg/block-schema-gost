import type { Lang } from '../model/types';

/** Текст на обоих языках. Принтер берёт вариант по settings.language, парсер принимает оба. */
export interface Localized {
  ru: string;
  en: string;
}

export type KeywordKey =
  | 'document'
  | 'settings'
  | 'algorithm'
  | 'function'
  | 'process'
  | 'input'
  | 'output'
  | 'call'
  | 'if'
  | 'else'
  | 'elseIf'
  | 'for'
  | 'while'
  | 'doWhile'
  | 'switch'
  | 'case'
  | 'break'
  | 'continue'
  | 'return'
  | 'pass';

/** Таблица ключевых слов (раздел 3.1). Многословные формы содержат пробел. */
export const KEYWORDS: Record<KeywordKey, Localized> = {
  document: { ru: 'документ', en: 'document' },
  settings: { ru: 'настройки', en: 'settings' },
  algorithm: { ru: 'алгоритм', en: 'algorithm' },
  function: { ru: 'функция', en: 'function' },
  process: { ru: 'процесс', en: 'process' },
  input: { ru: 'ввод', en: 'input' },
  output: { ru: 'вывод', en: 'output' },
  call: { ru: 'вызов', en: 'call' },
  if: { ru: 'если', en: 'if' },
  else: { ru: 'иначе', en: 'else' },
  elseIf: { ru: 'иначе если', en: 'else if' },
  for: { ru: 'для', en: 'for' },
  while: { ru: 'пока', en: 'while' },
  doWhile: { ru: 'делать пока', en: 'do while' },
  switch: { ru: 'выбор', en: 'switch' },
  case: { ru: 'вариант', en: 'case' },
  break: { ru: 'прервать', en: 'break' },
  continue: { ru: 'продолжить', en: 'continue' },
  return: { ru: 'вернуть', en: 'return' },
  pass: { ru: 'пусто', en: 'pass' },
};

/** Слова, с которых начинаются многословные ключевые слова; без продолжения — ошибка. */
export const DO_WORDS: ReadonlySet<string> = new Set(['делать', 'do']);

/** Поиск ключевого слова по тексту (одно- и многословному). */
export const KEYWORD_BY_TEXT: ReadonlyMap<string, KeywordKey> = new Map(
  (Object.keys(KEYWORDS) as KeywordKey[]).flatMap((key) =>
    [KEYWORDS[key].ru, KEYWORDS[key].en].map((text): [string, KeywordKey] => [text, key]),
  ),
);

export type AttrKey = 'comment' | 'pageBreak' | 'invert' | 'fallthrough' | 'start' | 'end';

export interface AttrDef {
  name: Localized;
  hasValue: boolean;
}

/** Атрибуты (раздел 3.1). Порядок ключей совпадает с порядком печати. */
export const ATTRIBUTES: Record<AttrKey, AttrDef> = {
  comment: { name: { ru: 'комментарий', en: 'comment' }, hasValue: true },
  pageBreak: { name: { ru: 'разрыв', en: 'page-break' }, hasValue: false },
  invert: { name: { ru: 'инвертировать', en: 'invert' }, hasValue: false },
  fallthrough: { name: { ru: 'далее', en: 'fallthrough' }, hasValue: false },
  start: { name: { ru: 'начало', en: 'start' }, hasValue: true },
  end: { name: { ru: 'конец', en: 'end' }, hasValue: true },
};

export const ATTRIBUTE_ORDER: readonly AttrKey[] = [
  'comment',
  'pageBreak',
  'invert',
  'fallthrough',
  'start',
  'end',
];

export const ATTRIBUTE_BY_TEXT: ReadonlyMap<string, AttrKey> = new Map(
  ATTRIBUTE_ORDER.flatMap((key) =>
    [ATTRIBUTES[key].name.ru, ATTRIBUTES[key].name.en].map((text): [string, AttrKey] => [
      text,
      key,
    ]),
  ),
);

export function attributeName(key: AttrKey, lang: Lang): string {
  return ATTRIBUTES[key].name[lang];
}

export type SettingKey = 'notation' | 'loops' | 'returnStyle' | 'size' | 'language';

export interface SettingValueDef {
  /** Значение в модели: строка; для size — числовая строка или 'auto'. */
  value: string;
  name: Localized;
}

export interface SettingDef {
  key: SettingKey;
  name: Localized;
  values: SettingValueDef[];
}

/** Настройки (раздел 3.1) в порядке таблицы: по нему идёт печать. */
export const SETTINGS: readonly SettingDef[] = [
  {
    key: 'notation',
    name: { ru: 'нотация', en: 'notation' },
    values: [
      { value: 'math', name: { ru: 'математическая', en: 'math' } },
      { value: 'code', name: { ru: 'код', en: 'code' } },
    ],
  },
  {
    key: 'loops',
    name: { ru: 'циклы', en: 'loops' },
    values: [
      { value: 'classic', name: { ru: 'классические', en: 'classic' } },
      { value: 'loop-limit', name: { ru: 'граница', en: 'loop-limit' } },
    ],
  },
  {
    key: 'returnStyle',
    name: { ru: 'возврат', en: 'return' },
    values: [
      { value: 'line', name: { ru: 'линия', en: 'line' } },
      { value: 'terminator', name: { ru: 'терминатор', en: 'terminator' } },
    ],
  },
  {
    key: 'size',
    name: { ru: 'размер', en: 'size' },
    values: [
      { value: 'auto', name: { ru: 'авто', en: 'auto' } },
      { value: '10', name: { ru: '10', en: '10' } },
      { value: '15', name: { ru: '15', en: '15' } },
      { value: '20', name: { ru: '20', en: '20' } },
    ],
  },
  {
    key: 'language',
    name: { ru: 'язык', en: 'language' },
    values: [
      { value: 'ru', name: { ru: 'русский', en: 'ru' } },
      { value: 'en', name: { ru: 'английский', en: 'en' } },
    ],
  },
];

export function settingDefByText(text: string): SettingDef | undefined {
  return SETTINGS.find((def) => def.name.ru === text || def.name.en === text);
}
