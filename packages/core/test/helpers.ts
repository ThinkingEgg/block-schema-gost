/// <reference types="vite/client" />
import { expect } from 'vitest';
import { parse, type Diagnostic, type GostDocument } from '../src/index';

const sources = import.meta.glob<string>('./fixtures/*.gost', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export function fixtureNames(): string[] {
  return Object.keys(sources)
    .map((path) => path.slice('./fixtures/'.length))
    .sort();
}

export function fixtureSource(name: string): string {
  const source = sources[`./fixtures/${name}`];
  if (source === undefined) throw new Error(`фикстура не найдена: ${name}`);
  return source;
}

/** Разбор без диагностик; возвращает документ. */
export function parseOk(text: string): GostDocument {
  const result = parse(text);
  expect(result.diagnostics).toEqual([]);
  expect(result.document).toBeDefined();
  return result.document as GostDocument;
}

/** Разбор с ошибкой: документа нет, возвращается первая ошибка. */
export function parseError(text: string): Diagnostic {
  const result = parse(text);
  expect(result).not.toHaveProperty('document');
  const error = result.diagnostics.find((d) => d.severity === 'error');
  if (error === undefined) throw new Error('ожидалась ошибка');
  return error;
}
