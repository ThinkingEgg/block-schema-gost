import type { Lang } from '../model/types';

/** Ключи словаря подписей (раздел 4.1). */
export type StringKey =
  'start' | 'end' | 'yes' | 'no' | 'otherwise' | 'input' | 'output' | 'return' | 'loop' | 'while';

const TABLE: Record<StringKey, Record<Lang, string>> = {
  start: { ru: 'Начало', en: 'Start' },
  end: { ru: 'Конец', en: 'End' },
  yes: { ru: 'да', en: 'yes' },
  no: { ru: 'нет', en: 'no' },
  otherwise: { ru: 'иначе', en: 'otherwise' },
  input: { ru: 'Ввод', en: 'Input' },
  output: { ru: 'Вывод', en: 'Output' },
  return: { ru: 'Возврат', en: 'Return' },
  loop: { ru: 'Цикл', en: 'Loop' },
  while: { ru: 'пока', en: 'while' },
};

/** Подпись из словаря на заданном языке. */
export function t(key: StringKey, lang: Lang): string {
  return TABLE[key][lang];
}
