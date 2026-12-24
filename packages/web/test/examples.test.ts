import { describe, expect, it } from 'vitest';
import { checkLayout, layoutScheme, parse, print, type GostDocument } from '@gost/core';
import { EXAMPLES, type Example } from '../src/examples/examples';
import { t } from '../src/i18n';
import { renderScheme } from '../src/store/derive';

function exampleById(id: string): Example {
  const found = EXAMPLES.find((example) => example.id === id);
  if (found === undefined) throw new Error(`нет примера ${id}`);
  return found;
}

function documentOf(example: Example): GostDocument {
  const result = parse(example.text);
  if (result.document === undefined) {
    throw new Error(`пример ${example.id} не разбирается: ${JSON.stringify(result.diagnostics)}`);
  }
  return result.document;
}

describe('встроенные примеры DSL', () => {
  it('содержит четыре уникальных русских примера с названиями и именами файлов', () => {
    expect(EXAMPLES).toHaveLength(4);
    const ids = EXAMPLES.map((example) => example.id);
    const titles = EXAMPLES.map((example) => t(example.titleKey));
    const files = EXAMPLES.map((example) => example.fileName);
    expect(new Set(ids).size).toBe(EXAMPLES.length);
    expect(new Set(titles).size).toBe(EXAMPLES.length);
    expect(new Set(files).size).toBe(EXAMPLES.length);
    for (const [index, example] of EXAMPLES.entries()) {
      expect(titles[index]).toMatch(/[А-Яа-яЁё]/);
      expect(example.fileName).toMatch(/^[а-яё-]+\.gost$/u);
      expect(example.text.length).toBeGreaterThan(40);
      expect(example.text.endsWith('\n')).toBe(true);
    }
  });

  for (const example of EXAMPLES) {
    describe(`${t(example.titleKey)} (${example.fileName})`, () => {
      it('разбирается без диагностик и печатается канонически', () => {
        const result = parse(example.text);
        expect(result.diagnostics).toEqual([]);
        expect(result.document).toBeDefined();
        expect(print(result.document as GostDocument)).toBe(example.text);
      });

      it('раскладывается без ошибок, предупреждений и внутренних ошибок', () => {
        const doc = documentOf(example);
        for (const scheme of doc.schemes) {
          const layout = layoutScheme(doc, scheme.id);
          expect(layout.diagnostics).toEqual([]);
          expect(checkLayout(layout).filter((d) => d.severity === 'error')).toEqual([]);
          expect(JSON.stringify(layout)).not.toMatch(/NaN|Infinity/);

          const rendered = renderScheme(doc, scheme.id);
          expect(rendered.internalErrors).toEqual([]);
          expect(rendered.svg).toContain('<svg');
        }
      });
    });
  }

  it('покрывает ветвление, цикл, функцию и выбор', () => {
    const branching = documentOf(exampleById('branching'));
    const firstBranchBlock = branching.schemes[0].body.find((block) => block.kind === 'if');
    expect(firstBranchBlock).toBeDefined();
    if (firstBranchBlock?.kind === 'if') {
      expect(firstBranchBlock.else?.length).toBeGreaterThan(0);
      expect(firstBranchBlock.else?.[0]?.kind).toBe('if');
    }

    const loop = documentOf(exampleById('loop'));
    expect(loop.schemes[0].body.some((block) => block.kind === 'for')).toBe(true);

    const fn = documentOf(exampleById('function'));
    expect(
      fn.schemes.some((scheme) => scheme.kind === 'function' && scheme.name === 'fact(n)'),
    ).toBe(true);
    expect(fn.schemes[0].body).toMatchObject([
      { kind: 'input', text: 'n' },
      { kind: 'call', text: 'fact(n)' },
      { kind: 'output', text: 'fact(n)' },
    ]);
    expect(renderScheme(fn, fn.schemes[0].id).layout.symbols.map((s) => s.kind)).toEqual([
      'terminator',
      'data',
      'predefined',
      'data',
      'terminator',
    ]);

    const choice = documentOf(exampleById('switch'));
    const switchBlock = choice.schemes[0].body.find((block) => block.kind === 'switch');
    expect(switchBlock).toBeDefined();
    if (switchBlock?.kind === 'switch') {
      expect(switchBlock.cases.length).toBeGreaterThanOrEqual(3);
      expect(switchBlock.default?.length).toBeGreaterThan(0);
    }
  });
});
