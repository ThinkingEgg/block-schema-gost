import { describe, expect, it } from 'vitest';
import { fromJSON, toJSON, type GostDocument } from '../src/index';
import { fixtureNames, fixtureSource, parseOk } from './helpers';

function basicJson(): Record<string, any> {
  return JSON.parse(toJSON(parseOk(fixtureSource('basic.gost'))));
}

function shapeMessage(value: unknown): string {
  const result = fromJSON(JSON.stringify(value));
  expect(result).not.toHaveProperty('document');
  expect(result.diagnostics[0]).toMatchObject({ code: 'JSON-SHAPE' });
  return result.diagnostics[0]!.message;
}

describe('toJSON / fromJSON', () => {
  it('снимает BOM только в начале файла, сохраняя U+FEFF в названии', () => {
    const doc = { ...parseOk(fixtureSource('basic.gost')), title: 'А\uFEFFБ' };
    expect(fromJSON('\uFEFF' + toJSON(doc)).document).toEqual(doc);
  });

  it.each(fixtureNames())('fromJSON(toJSON(doc)) глубоко равен doc: %s', (name) => {
    const doc = parseOk(fixtureSource(name));
    const result = fromJSON(toJSON(doc));
    expect(result.diagnostics).toEqual([]);
    expect(result.document).toEqual(doc);
  });

  it('toJSON — JSON.stringify с отступом в 2 пробела', () => {
    const doc: GostDocument = {
      settings: parseOk('алгоритм "A":\n  пусто\n').settings,
      schemes: [{ id: 's1', kind: 'algorithm', name: 'A', body: [] }],
    };
    expect(toJSON(doc)).toBe(JSON.stringify(doc, null, 2));
  });

  it('JSON-SHAPE: неизвестный kind с путем к полю', () => {
    const json = basicJson();
    json.schemes[0].body[2].kind = 'foo';
    expect(shapeMessage(json)).toContain('schemes[0].body[2].kind');
  });

  it('JSON-SHAPE: отсутствующее обязательное поле с путем', () => {
    const json = basicJson();
    delete json.schemes[0].body[2].kind;
    expect(shapeMessage(json)).toContain('schemes[0].body[2].kind');
  });

  it('JSON-SHAPE: неверный тип поля настроек', () => {
    const json = basicJson();
    json.settings.size = '12';
    expect(shapeMessage(json)).toContain('settings.size');
  });

  it('JSON-SHAPE: неизвестное поле', () => {
    const json = basicJson();
    json.schemes[0].body[0].extra = 1;
    expect(shapeMessage(json)).toContain('schemes[0].body[0].extra');
  });

  it('JSON-SHAPE: schemes не массив', () => {
    expect(shapeMessage({ settings: basicJson().settings, schemes: {} })).toContain('schemes');
  });

  it('JSON-SYNTAX для некорректного JSON', () => {
    const result = fromJSON('{');
    expect(result).not.toHaveProperty('document');
    expect(result.diagnostics[0]).toMatchObject({ severity: 'error', code: 'JSON-SYNTAX' });
  });

  it('корректная форма, но модель нарушена: документа нет, есть MODEL-*', () => {
    const json = {
      settings: basicJson().settings,
      schemes: [{ id: 's1', kind: 'algorithm', name: 'A', body: [{ id: 'b1', kind: 'break' }] }],
    };
    const result = fromJSON(JSON.stringify(json));
    expect(result).not.toHaveProperty('document');
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'MODEL-JUMP-OUTSIDE', blockId: 'b1' }),
    ]);
  });
});
