import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, print, type DocumentSettings, type GostDocument } from '../src/index';
import { fixtureSource, parseOk } from './helpers';

/** Документ с одной схемой `алгоритм "A"` и заданными настройками. */
function withSettings(settings: Partial<DocumentSettings>): GostDocument {
  const doc = parseOk('алгоритм "A":\n  процесс "x"\n');
  return { ...doc, settings: { ...DEFAULT_SETTINGS, ...settings } };
}

describe('print', () => {
  it('канонический пример печатается байт в байт', () => {
    const src = fixtureSource('basic.gost');
    expect(print(parseOk(src))).toBe(src);
  });

  it('блок настроек не печатается, если все настройки по умолчанию', () => {
    const src = 'алгоритм "A":\n  процесс "x"\n';
    expect(print(parseOk(src))).toBe(src);
  });

  it('печатаются только отличающиеся настройки в порядке таблицы', () => {
    const doc = withSettings({ language: 'ru', returnStyle: 'terminator', notation: 'code' });
    expect(print(doc)).toBe(
      'настройки:\n  нотация: код\n  возврат: терминатор\n\nалгоритм "A":\n  процесс "x"\n',
    );
  });

  it('язык en: английские ключевые слова и значения настроек', () => {
    const doc = withSettings({ language: 'en', loops: 'loop-limit' });
    expect(print(doc)).toBe(
      'settings:\n  loops: loop-limit\n  language: en\n\nalgorithm "A":\n  process "x"\n',
    );
  });

  it('иначе если печатается обратно в тот же текст', () => {
    const src = 'алгоритм "A":\n  если "c":\n    процесс "x"\n  иначе если "d":\n    процесс "y"\n';
    expect(print(parseOk(src))).toBe(src);
  });

  it('пустое тело печатается как пусто', () => {
    const src = 'алгоритм "A":\n  пока "x":\n    пусто\n';
    expect(print(parseOk(src))).toBe(src);
  });

  it('экранирование: \\" \\\\ \\n', () => {
    const src = 'алгоритм "A":\n  процесс "a\\"b\\\\c\\nd"\n';
    const doc = parseOk(src);
    expect(doc.schemes[0]!.body[0]).toMatchObject({ text: 'a"b\\c\nd' });
    expect(print(doc)).toBe(src);
  });

  it('если else содержит if с разрывом листа, печатается иначе с вложенным если', () => {
    const src =
      'алгоритм "A":\n  если "c":\n    процесс "x"\n  иначе:\n    если "d" [разрыв]:\n      процесс "y"\n';
    expect(print(parseOk(src))).toBe(src);
  });
});
