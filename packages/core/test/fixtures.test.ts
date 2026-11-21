import { describe, expect, it } from 'vitest';
import { parse, print } from '../src/index';
import { fixtureNames, fixtureSource, parseOk } from './helpers';

describe('фикстуры .gost', () => {
  it('обязательные фикстуры присутствуют', () => {
    expect(fixtureNames()).toEqual(
      expect.arrayContaining(['all-constructs.gost', 'basic.gost', 'english.gost']),
    );
  });

  it.each(fixtureNames())('%s: разбор без ошибок и print(parse(src)) === src', (name) => {
    const src = fixtureSource(name);
    expect(parse(src).diagnostics).toEqual([]);
    expect(print(parseOk(src))).toBe(src);
  });

  it.each(fixtureNames())('%s: parse(print(doc)) глубоко равен doc', (name) => {
    const doc = parseOk(fixtureSource(name));
    expect(parseOk(print(doc))).toEqual(doc);
  });

  it('all-constructs.gost: parse(print(doc)).document равен doc', () => {
    const doc = parseOk(fixtureSource('all-constructs.gost'));
    expect(parse(print(doc)).document).toEqual(doc);
  });

  it('all-constructs.gost содержит все виды блоков и атрибуты', () => {
    const src = fixtureSource('all-constructs.gost');
    for (const fragment of [
      'иначе если',
      'делать пока',
      'выбор',
      'вариант',
      '[далее]',
      'пусто',
      'вернуть',
      'прервать',
      'продолжить',
      'вызов',
      'инвертировать',
      'разрыв',
      '[начало',
      '[конец',
      '\\"',
      '\\\\',
      '\\n',
    ]) {
      expect(src, fragment).toContain(fragment);
    }
  });
});
