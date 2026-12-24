import type { MessageKey } from '../i18n';

/** Встроенный пример DSL: показывается в меню «Примеры» и загружается как новый документ. */
export interface Example {
  readonly id: string;
  readonly titleKey: MessageKey;
  /** Имя нового самостоятельного документа (без привязки к файлу на диске). */
  readonly fileName: string;
  readonly text: string;
}

/** Русские примеры для быстрого старта: ветвление, цикл, функция и выбор. */
export const EXAMPLES: readonly Example[] = [
  {
    id: 'branching',
    titleKey: 'examples.branching',
    fileName: 'ветвление.gost',
    text: [
      'алгоритм "Знак числа":',
      '  ввод "x"',
      '  если "x > 0":',
      '    вывод "плюс"',
      '  иначе если "x < 0":',
      '    вывод "минус"',
      '  иначе:',
      '    вывод "ноль"',
      '',
    ].join('\n'),
  },
  {
    id: 'loop',
    titleKey: 'examples.loop',
    fileName: 'цикл.gost',
    text: [
      'алгоритм "Сумма элементов массива":',
      '  ввод "a, n"',
      '  процесс "sum = 0"',
      '  для "i = 0, n - 1":',
      '    процесс "sum = sum + a[i]"',
      '  вывод "sum"',
      '',
    ].join('\n'),
  },
  {
    id: 'function',
    titleKey: 'examples.function',
    fileName: 'функция.gost',
    text: [
      'алгоритм "Вычисление факториала":',
      '  ввод "n"',
      '  вызов "fact(n)"',
      '  вывод "fact(n)"',
      '',
      'функция "fact(n)" [конец "Выход"]:',
      '  если "n <= 1":',
      '    вернуть "1"',
      '  вызов "fact(n - 1)"',
      '  вернуть "n * fact(n - 1)"',
      '',
    ].join('\n'),
  },
  {
    id: 'switch',
    titleKey: 'examples.switch',
    fileName: 'выбор.gost',
    text: [
      'алгоритм "Оценка по баллам":',
      '  ввод "mark"',
      '  выбор "mark":',
      '    вариант "5":',
      '      вывод "отлично"',
      '      прервать',
      '    вариант "4":',
      '      вывод "хорошо"',
      '      прервать',
      '    вариант "3":',
      '      вывод "зачёт"',
      '      прервать',
      '    иначе:',
      '      вывод "незачёт"',
      '',
    ].join('\n'),
  },
];
