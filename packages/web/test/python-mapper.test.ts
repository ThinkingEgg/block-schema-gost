import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Language, Parser } from 'web-tree-sitter';
import { checkLayout, layoutScheme, parse, print, type GostDocument } from '@gost/core';
import { convertPython } from '../src/import/pythonMapper';
import type { ImportResult } from '../src/import/types';

const require = createRequire(import.meta.url);
const runtimeWasmPath = require.resolve('web-tree-sitter/web-tree-sitter.wasm');
const grammarWasmPath = require.resolve('tree-sitter-python/tree-sitter-python.wasm');

let language: Language;
let parser: Parser;

beforeAll(async () => {
  await Parser.init({ locateFile: () => runtimeWasmPath });
  language = await Language.load(new Uint8Array(readFileSync(grammarWasmPath)));
  parser = new Parser();
  parser.setLanguage(language);
});

afterAll(() => {
  parser?.delete();
});

function convert(source: string): ImportResult {
  const tree = parser.parse(source);
  if (tree === null) throw new Error('tree-sitter не разобрал тестовый пример');
  try {
    return convertPython(tree.rootNode);
  } finally {
    tree.delete();
  }
}

function strictDocument(result: ImportResult): GostDocument {
  const parsed = parse(result.text);
  expect(parsed.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
  expect(parsed.document).toBeDefined();
  const document = parsed.document!;
  expect(print(document)).toBe(result.text);
  for (const scheme of document.schemes) {
    const layout = layoutScheme(document, scheme.id);
    expect(layout.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
    expect(checkLayout(layout).filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
    expect(JSON.stringify(layout)).not.toMatch(/NaN|Infinity/);
  }
  return document;
}

describe('pythonMapper: базовые конструкции', () => {
  it('пустой модуль превращается в корректную схему main с пустым телом', () => {
    const result = convert('# только комментарий\n');
    expect(result.warnings).toEqual([]);
    const document = strictDocument(result);
    expect(document.schemes).toHaveLength(1);
    expect(document.schemes[0]!.kind).toBe('algorithm');
    expect(document.schemes[0]!.name).toBe('main');
    expect(document.schemes[0]!.body).toEqual([]);
    expect(result.text).toContain('алгоритм "main":');
    expect(result.text).toContain('пусто');
  });

  it('функции, main, ветвления, циклы, ввод-вывод, возврат и вызовы', () => {
    const source = [
      '"""Документация модуля."""',
      'import sys',
      '',
      'def helper(x):',
      '    if x > 0:',
      '        return x * 2',
      '    else:',
      '        return -x',
      '',
      'def main():',
      '    n = int(input("n"))',
      '    total = 0',
      '    for i in range(1, n + 1):',
      '        if i % 2 == 0:',
      '            continue',
      '        elif i > 10:',
      '            break',
      '        else:',
      '            total += helper(i)',
      '    while total > 100:',
      '        total -= 1',
      '    print("result =", total)',
      '    return total',
      '',
      'if __name__ == "__main__":',
      '    main()',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);

    expect(document.schemes.map((scheme) => scheme.name)).toEqual(['main', 'main()', 'helper(x)']);
    expect(document.schemes[0]!.kind).toBe('algorithm');
    expect(document.schemes[1]!.kind).toBe('function');
    expect(document.schemes[2]!.kind).toBe('function');

    const mainAlgorithm = document.schemes[0]!;
    expect(mainAlgorithm.body.some((block) => block.kind === 'call')).toBe(true);

    const mainFunction = document.schemes[1]!;
    const kinds = new Set(mainFunction.body.map((block) => block.kind));
    expect(kinds.has('input')).toBe(true);
    expect(kinds.has('for')).toBe(true);
    expect(kinds.has('while')).toBe(true);
    expect(kinds.has('output')).toBe(true);
    expect(kinds.has('return')).toBe(true);
    const forBlock = mainFunction.body.find((block) => block.kind === 'for');
    expect(forBlock?.kind === 'for' ? forBlock.header : '').toBe('i in range(1, n + 1)');
    const inputBlock = mainFunction.body.find((block) => block.kind === 'input');
    expect(inputBlock?.kind === 'input' ? inputBlock.text : '').toBe('n');
    const outputBlock = mainFunction.body.find((block) => block.kind === 'output');
    expect(outputBlock?.kind === 'output' ? outputBlock.text : '').toBe('"result =", total');

    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]!.line).toBe(2);
    expect(result.warnings[0]!.message).toContain('import');
  });

  it('распознаёт ввод в типичных присваиваниях и вызовы своих и библиотечных функций', () => {
    const source = [
      'def twice(v):',
      '    return v * 2',
      '',
      'a = int(input())',
      'b = float(input("b"))',
      'x, y = map(int, input().split())',
      'print(a, b)',
      'print()',
      'twice(a)',
      'len([a, b])',
      'data = sys.stdin.readline()',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    expect(result.warnings).toEqual([]);
    const main = document.schemes.find((scheme) => scheme.kind === 'algorithm')!;
    expect(main).toBeDefined();
    const inputs = main.body.filter((block) => block.kind === 'input');
    expect(inputs.map((block) => (block.kind === 'input' ? block.text : ''))).toEqual([
      'a',
      'b',
      'x, y',
      'data',
    ]);
    const outputs = main.body.filter((block) => block.kind === 'output');
    expect(outputs.map((block) => (block.kind === 'output' ? block.text : ''))).toEqual([
      'a, b',
      'print()',
    ]);
    const callBlock = main.body.find((block) => block.kind === 'call');
    expect(callBlock?.kind === 'call' ? callBlock.text : '').toBe('twice(a)');
    const process = main.body.find(
      (block) => block.kind === 'process' && block.text.includes('len([a, b])'),
    );
    expect(process).toBeDefined();
  });

  it('сохраняет арифметику с input как процесс, а не теряет её', () => {
    const result = convert('x = int(input()) + 1\nprint(x)');
    const document = strictDocument(result);
    const main = document.schemes[0]!;
    expect(main.body[0]!.kind).toBe('process');
    expect(main.body[0]!.kind === 'process' ? main.body[0]!.text : '').toBe('x = int(input()) + 1');
  });

  it('поддерживает elif-цепочку и пустые ветки', () => {
    const source = [
      'if a:',
      '    pass',
      'elif b:',
      '    x = 1',
      'elif c:',
      '    x = 2',
      'else:',
      '    pass',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    const block = document.schemes[0]!.body[0]!;
    expect(block.kind).toBe('if');
    if (block.kind !== 'if') throw new Error('ожидался if');
    expect(block.then).toEqual([]);
    expect(block.else).toHaveLength(1);
    expect(block.else![0]!.kind).toBe('if');
  });
});

describe('pythonMapper: неподдерживаемые конструкции и предупреждения', () => {
  it('разворачивает try и with в тело с предупреждениями', () => {
    const source = [
      'try:',
      '    x = 1',
      'except ValueError:',
      '    x = 2',
      'finally:',
      '    x = 3',
      'with open("f") as file:',
      '    data = file.read()',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    const text = document.schemes[0]!.body.map((block) =>
      block.kind === 'process' ? block.text : block.kind,
    ).join('\n');
    expect(text).toContain('x = 1');
    expect(text).toContain('data = file.read()');
    expect(result.warnings.some((warning) => warning.line === 1)).toBe(true);
    expect(
      result.warnings.some(
        (warning) =>
          warning.line === 1 &&
          warning.message.includes('try') &&
          warning.message.includes('упрощена'),
      ),
    ).toBe(true);
    expect(result.warnings.some((warning) => warning.line === 7)).toBe(true);
    expect(
      result.warnings.some(
        (warning) =>
          warning.line === 7 &&
          warning.message.includes('with') &&
          warning.message.includes('упрощена'),
      ),
    ).toBe(true);
  });

  it('сохраняет class, вложенную функцию, import, assert, raise текстом процесса', () => {
    const source = [
      'class Foo:',
      '    def method(self):',
      '        return 1',
      'def outer():',
      '    def inner():',
      '        return 2',
      '    assert inner() > 0',
      '    raise RuntimeError("x")',
      'from math import sqrt',
      'global g',
      '',
    ].join('\n');
    const result = convert(source);
    strictDocument(result);
    expect(
      result.warnings.some((warning) => warning.line === 1 && warning.message.includes('class')),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.line === 5 && warning.message.includes('Вложенная'),
      ),
    ).toBe(true);
    expect(
      result.warnings.some((warning) => warning.line === 7 && warning.message.includes('assert')),
    ).toBe(true);
    expect(
      result.warnings.some((warning) => warning.line === 8 && warning.message.includes('raise')),
    ).toBe(true);
    expect(
      result.warnings.some((warning) => warning.line === 9 && warning.message.includes('import')),
    ).toBe(true);
    expect(
      result.warnings.some((warning) => warning.line === 10 && warning.message.includes('global')),
    ).toBe(true);
  });

  it('сохраняет lambda, тернарный оператор и генераторы текстом с предупреждениями', () => {
    const source = [
      'f = lambda x: x + 1',
      'y = a if b else c',
      'g = (i for i in range(5))',
      'h = [i for i in range(5)]',
      'print(f(1), y, g, h)',
      '',
    ].join('\n');
    const result = convert(source);
    strictDocument(result);
    expect(
      result.warnings.some((warning) => warning.line === 1 && warning.message.includes('lambda')),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.line === 2 && warning.message.includes('тернарный'),
      ),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.line === 3 && warning.message.includes('генератор'),
      ),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.line === 4 && warning.message.includes('генератор'),
      ),
    ).toBe(true);
    const main = strictDocument(result).schemes[0]!;
    expect(main.body.slice(0, 4).every((block) => block.kind === 'process')).toBe(true);
  });

  it('переносит break/continue вне цикла в процесс с предупреждением', () => {
    const result = convert('break\ncontinue\nprint(1)\n');
    const document = strictDocument(result);
    expect(result.warnings.map((warning) => warning.line)).toEqual([1, 2]);
    expect(document.schemes[0]!.body.slice(0, 2).map((block) => block.kind)).toEqual([
      'process',
      'process',
    ]);
    expect(document.schemes[0]!.body[2]!.kind).toBe('output');
  });

  it('удаляет недостижимый код после перехода с точной строкой', () => {
    const source = [
      'def f(x):',
      '    if x:',
      '        return 1',
      '    else:',
      '        return 2',
      '    print("never")',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    const fn = document.schemes[0]!;
    expect(fn.kind).toBe('function');
    expect(fn.body).toHaveLength(1);
    expect(
      result.warnings.some(
        (warning) => warning.line === 6 && warning.message.includes('Недостижим'),
      ),
    ).toBe(true);
  });

  it('преобразует цикл, тело которого всегда завершается, в ветвление', () => {
    const source = [
      'def f(x):',
      '    while True:',
      '        return x',
      '    for i in range(3):',
      '        break',
      '    while x:',
      '        continue',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    const fn = document.schemes[0]!;
    expect(fn.body.map((block) => block.kind)).toEqual(['if', 'if', 'while']);
    expect(
      result.warnings.some(
        (warning) => warning.line === 2 && warning.message.includes('цикл заменён'),
      ),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.line === 4 && warning.message.includes('цикл заменён'),
      ),
    ).toBe(true);
  });

  it('сохраняет текст ветки else цикла после цикла с предупреждением', () => {
    const source = ['for i in range(3):', '    print(i)', 'else:', '    print("done")', ''].join(
      '\n',
    );
    const result = convert(source);
    const document = strictDocument(result);
    expect(document.schemes[0]!.body.map((block) => block.kind)).toEqual(['for', 'output']);
    expect(
      result.warnings.some((warning) => warning.line === 3 && warning.message.includes('else')),
    ).toBe(true);
  });
});

describe('pythonMapper: match', () => {
  it('превращает match в выбор с вариантами и иначе', () => {
    const source = [
      'def classify(x):',
      '    match x:',
      '        case 1:',
      '            return 10',
      '        case 2 | 3:',
      '            return 20',
      '        case _:',
      '            return 0',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    expect(result.warnings).toEqual([]);
    const fn = document.schemes[0]!;
    expect(fn.body).toHaveLength(1);
    const switchBlock = fn.body[0]!;
    expect(switchBlock.kind).toBe('switch');
    if (switchBlock.kind !== 'switch') throw new Error('ожидался switch');
    expect(switchBlock.cases.map((item) => item.value)).toEqual(['1', '2 | 3']);
    expect(switchBlock.default).toBeDefined();
  });

  it('учитывает break внутри match внутри цикла: разворачивает match в ветвления', () => {
    const source = [
      'def g(items):',
      '    for item in items:',
      '        match item:',
      '            case 1:',
      '                break',
      '            case _:',
      '                print(item)',
      '    print("done")',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    expect(
      result.warnings.some((warning) => warning.line === 3 && warning.message.includes('match')),
    ).toBe(true);
    const fn = document.schemes[0]!;
    const loop = fn.body[0]!;
    expect(loop.kind).toBe('for');
    if (loop.kind !== 'for') throw new Error('ожидался for');
    expect(loop.body[0]!.kind).toBe('if');
    expect(JSON.stringify(loop.body)).toContain('"kind":"break"');
  });

  it('разворачивает match только с case _ в тело', () => {
    const result = convert('match x:\n    case _:\n        print(x)\n');
    const document = strictDocument(result);
    expect(
      result.warnings.some((warning) => warning.line === 1 && warning.message.includes('match')),
    ).toBe(true);
    expect(document.schemes[0]!.body[0]!.kind).toBe('output');
  });
});

describe('pythonMapper: безопасность и ошибки', () => {
  it('не маскирует синтаксическую ошибку и указывает строку', () => {
    expect(() => convert('def f(:\n    pass\n')).toThrow(/Синтаксическая ошибка Python.*строке 1/);
    expect(() => convert('def f():\n    x =\n')).toThrow(/Синтаксическая ошибка Python.*строке 2/);
  });

  it('ограничивает глубокую вложенность без переполнения стека', () => {
    const source = `x = ${'('.repeat(300)}1${')'.repeat(300)}\n`;
    expect(() => convert(source)).toThrow(/глубок/);
  });

  it('ограничивает число узлов дерева', () => {
    const source = 'a = 1\n'.repeat(40_005);
    expect(() => convert(source)).toThrow(/Слишком большое дерево/);
  });

  it('ограничивает размер результата', () => {
    const longIdentifier = `x_${'a'.repeat(180)}`;
    const source = `${longIdentifier} = 1\n`.repeat(3000);
    expect(() => convert(source)).toThrow(/превышает допустимый размер/);
  });

  it('корректно обрабатывает CRLF и пустые функции', () => {
    const result = convert('def empty():\r\n    pass\r\n\r\nx = 1\r\nprint(x)\r\n');
    const document = strictDocument(result);
    expect(document.schemes.map((scheme) => scheme.name)).toEqual(['main', 'empty()']);
    expect(document.schemes[0]!.body.map((block) => block.kind)).toEqual(['process', 'output']);
    expect(document.schemes[1]!.body).toEqual([]);
  });

  it('переносит async-конструкции как обычные с предупреждениями', () => {
    const source = [
      'async def load(url):',
      '    async with session.get(url) as response:',
      '        data = await response.read()',
      '        return data',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    const fn = document.schemes[0]!;
    expect(fn.name).toBe('load(url)');
    expect(
      result.warnings.some(
        (warning) => warning.line === 1 && warning.message.includes('Асинхронная'),
      ),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.line === 2 && warning.message.includes('async with'),
      ),
    ).toBe(true);
    expect(
      result.warnings.some((warning) => warning.line === 3 && warning.message.includes('await')),
    ).toBe(true);
    expect(JSON.stringify(fn.body)).toContain('data = await response.read()');
  });

  it('поддерживает сложные вложенные конструкции и match с continue', () => {
    const source = [
      'def process(items, limit):',
      '    total = 0',
      '    for item in items:',
      '        if item < 0:',
      '            continue',
      '        match item:',
      '            case 0:',
      '                break',
      '            case 1 | 2 if limit > 0:',
      '                total += item',
      '            case _:',
      '                total -= 1',
      '        while total > limit:',
      '            total -= 1',
      '            if total == 0:',
      '                break',
      '        else:',
      '            total += 1',
      '    print(total)',
      '    return total',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    const fn = document.schemes[0]!;
    expect(fn.name).toBe('process(items, limit)');
    expect(
      result.warnings.some((warning) => warning.line === 6 && warning.message.includes('match')),
    ).toBe(true);
    expect(
      result.warnings.some((warning) => warning.line === 17 && warning.message.includes('else')),
    ).toBe(true);
    expect(JSON.stringify(fn.body)).toContain('"kind":"continue"');
    expect(JSON.stringify(fn.body)).toContain('"kind":"while"');
  });

  it('поддерживает match с continue в switch внутри цикла', () => {
    const source = [
      'def skip(items):',
      '    for item in items:',
      '        match item:',
      '            case 0:',
      '                continue',
      '            case _:',
      '                print(item)',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    const fn = document.schemes[0]!;
    const loop = fn.body[0]!;
    expect(loop.kind).toBe('for');
    if (loop.kind !== 'for') throw new Error('ожидался for');
    expect(loop.body[0]!.kind).toBe('switch');
  });

  it('не исполняет Python: опасные вызовы остаются только текстом', () => {
    const source = [
      'open("this-file-must-not-be-opened.txt", "w")',
      '__import__("os").system("echo should-not-run")',
      'print("ok")',
      '',
    ].join('\n');
    const result = convert(source);
    const document = strictDocument(result);
    expect(document.schemes[0]!.body[0]!.kind).toBe('process');
    expect(document.schemes[0]!.body[1]!.kind).toBe('process');
    expect(document.schemes[0]!.body[2]!.kind).toBe('output');
  });
});
