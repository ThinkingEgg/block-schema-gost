import { describe, expect, it } from 'vitest';
import { parse, print, type Block, type GostDocument, type Lang, type Scheme } from '@gost/core';
import { lineMap, nodeAtLine } from '../src/model/lines';

const fixtures = import.meta.glob<string>('../../core/test/fixtures/**/*.gost', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** Ключевые слова, с которых начинается строка узла (раздел 3.1 спеки ядра). */
const KEYWORDS: Record<Lang, Record<string, string[]>> = {
  ru: {
    process: ['процесс'],
    input: ['ввод'],
    output: ['вывод'],
    call: ['вызов'],
    if: ['если', 'иначе если'],
    for: ['для'],
    while: ['пока'],
    'do-while': ['делать пока'],
    switch: ['выбор'],
    break: ['прервать'],
    continue: ['продолжить'],
    return: ['вернуть'],
    case: ['вариант'],
    algorithm: ['алгоритм'],
    function: ['функция'],
  },
  en: {
    process: ['process'],
    input: ['input'],
    output: ['output'],
    call: ['call'],
    if: ['if', 'else if'],
    for: ['for'],
    while: ['while'],
    'do-while': ['do while'],
    switch: ['switch'],
    break: ['break'],
    continue: ['continue'],
    return: ['return'],
    case: ['case'],
    algorithm: ['algorithm'],
    function: ['function'],
  },
};

interface ExpectedNode {
  id: string;
  label: string;
  words: string[];
}

/** Все узлы документа с ключевыми словами, которыми должна начинаться их строка. */
function collectNodes(doc: GostDocument): ExpectedNode[] {
  const lang = doc.settings.language;
  const words = KEYWORDS[lang];
  const nodes: ExpectedNode[] = [];

  const visitBlocks = (blocks: Block[]): void => {
    for (const block of blocks) {
      nodes.push({ id: block.id, label: block.kind, words: words[block.kind] ?? [] });
      switch (block.kind) {
        case 'if':
          visitBlocks(block.then);
          if (block.else !== undefined) visitBlocks(block.else);
          break;
        case 'for':
        case 'while':
        case 'do-while':
          visitBlocks(block.body);
          break;
        case 'switch':
          for (const variant of block.cases) {
            nodes.push({ id: variant.id, label: 'case', words: words.case });
            visitBlocks(variant.body);
          }
          if (block.default !== undefined) visitBlocks(block.default);
          break;
        default:
          break;
      }
    }
  };

  for (const scheme of doc.schemes) {
    nodes.push({ id: scheme.id, label: scheme.kind, words: words[scheme.kind] });
    visitBlocks((scheme as Scheme).body);
  }
  return nodes;
}

/** Проверяет, что каждый узел указывает на строку с его ключевым словом в print(doc). */
function expectLinesMatch(doc: GostDocument): void {
  const text = print(doc);
  const lines = text.split('\n');
  const map = lineMap(doc);
  const nodes = collectNodes(doc);

  expect(map.size).toBe(nodes.length);
  for (const node of nodes) {
    const line = map.get(node.id);
    expect(line, `${node.label} ${node.id}`).toBeDefined();
    const content = lines[(line as number) - 1]?.trimStart() ?? '';
    const matches = node.words.some((word) => content.startsWith(word));
    expect(matches, `${node.label} ${node.id} на строке ${line}: «${content}»`).toBe(true);
  }
}

const names = Object.keys(fixtures).sort();

describe('lineMap: соответствие узлов строкам print(doc)', () => {
  it('в наборе есть фикстуры, включая вложенные каталоги', () => {
    expect(names).toEqual(expect.arrayContaining(['../../core/test/fixtures/basic.gost']));
    expect(names.some((name) => name.includes('/layout/'))).toBe(true);
  });

  it.each(names)('%s: строка каждого блока начинается с его ключевого слова', (name) => {
    const source = fixtures[name];
    const parsed = parse(source);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.document).toBeDefined();
    expectLinesMatch(parsed.document as GostDocument);
  });

  it.each(names)('%s: то же в английской локали (settings.language = en)', (name) => {
    const parsed = parse(fixtures[name]);
    const doc = parsed.document as GostDocument;
    const english: GostDocument = { ...doc, settings: { ...doc.settings, language: 'en' } };
    expectLinesMatch(english);
  });

  it('первый узел документа с заголовком и настройками стоит после преамбулы', () => {
    const doc = parse(fixtures['../../core/test/fixtures/basic.gost']).document as GostDocument;
    const map = lineMap(doc);
    const schemeLine = map.get(doc.schemes[0].id);
    expect(schemeLine).toBe(5); // документ, настройки, циклы, пустая строка
    expect(print(doc).split('\n')[(schemeLine as number) - 1]).toMatch(
      /^алгоритм "Поиск максимума"/,
    );
  });

  it('пустое тело и пустая ветка не сдвигают номера строк', () => {
    const doc = parse('алгоритм "a":\n  если "x":\n    пусто\n  иначе:\n    пусто\n  процесс "y"\n')
      .document as GostDocument;
    const map = lineMap(doc);
    const [scheme] = doc.schemes;
    const ifBlock = scheme.body[0];
    const process = scheme.body[1];
    expect(map.get(ifBlock.id)).toBe(2);
    expect(map.get(process.id)).toBe(6);
  });
});

describe('nodeAtLine: обратное отображение строки в узел', () => {
  it.each(names)('%s: строка узла возвращает этот узел (ru и en)', (name) => {
    const parsed = parse(fixtures[name]);
    const doc = parsed.document as GostDocument;
    for (const language of ['ru', 'en'] as const) {
      const localized: GostDocument = { ...doc, settings: { ...doc.settings, language } };
      const map = lineMap(localized);
      for (const node of collectNodes(localized)) {
        const line = map.get(node.id);
        expect(line, node.id).toBeDefined();
        expect(nodeAtLine(localized, line as number), `${node.label} ${node.id}`).toBe(node.id);
      }
    }
  });

  it('пустое тело и иначе: относятся к своему блоку', () => {
    const doc = parse('алгоритм "a":\n  если "x":\n    пусто\n  иначе:\n    пусто\n  процесс "y"\n')
      .document as GostDocument;
    const ifBlock = doc.schemes[0].body[0];
    expect(nodeAtLine(doc, 2)).toBe(ifBlock.id);
    expect(nodeAtLine(doc, 3)).toBe(ifBlock.id);
    expect(nodeAtLine(doc, 4)).toBe(ifBlock.id);
    expect(nodeAtLine(doc, 5)).toBe(ifBlock.id);
    expect(nodeAtLine(doc, 6)).toBe(doc.schemes[0].body[1].id);
  });

  it('строка узла с ближайшими узлами выше — сам узел и узел-владелец', () => {
    const doc = parse('алгоритм "a":\n  для "i":\n    процесс "x"\n').document as GostDocument;
    expect(nodeAtLine(doc, 3)).toBe('b2');
    expect(nodeAtLine(doc, 1)).toBe(doc.schemes[0].id);
  });

  it('строки заголовка документа и настроек не принадлежат узлам', () => {
    const doc = parse('документ "Т"\nнастройки:\n  циклы: граница\n\nалгоритм "a":\n  вывод "y"\n')
      .document as GostDocument;
    expect(nodeAtLine(doc, 1)).toBeUndefined();
    expect(nodeAtLine(doc, 3)).toBeUndefined();
    expect(nodeAtLine(doc, 5)).toBe(doc.schemes[0].id);
  });
});
