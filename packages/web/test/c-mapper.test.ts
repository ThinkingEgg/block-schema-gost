import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Language, Parser } from 'web-tree-sitter';
import { checkLayout, layoutScheme, parse, print, type GostDocument } from '@gost/core';
import { convertCFamily } from '../src/import/cMapper';
import type { ImportResult } from '../src/import/types';

const require = createRequire(import.meta.url);
const runtimeWasmPath = require.resolve('web-tree-sitter/web-tree-sitter.wasm');
const cWasmPath = require.resolve('tree-sitter-c/tree-sitter-c.wasm');
const cppWasmPath = require.resolve('tree-sitter-cpp/tree-sitter-cpp.wasm');

let cParser: Parser;
let cppParser: Parser;

beforeAll(async () => {
  await Parser.init({ locateFile: () => runtimeWasmPath });
  const cLanguage = await Language.load(new Uint8Array(readFileSync(cWasmPath)));
  const cppLanguage = await Language.load(new Uint8Array(readFileSync(cppWasmPath)));
  cParser = new Parser();
  cParser.setLanguage(cLanguage);
  cppParser = new Parser();
  cppParser.setLanguage(cppLanguage);
});

afterAll(() => {
  cParser?.delete();
  cppParser?.delete();
});

function convert(source: string, language: 'c' | 'cpp'): ImportResult {
  const parser = language === 'c' ? cParser : cppParser;
  const tree = parser.parse(source);
  if (tree === null) throw new Error('tree-sitter не разобрал тестовый пример');
  try {
    return convertCFamily(tree.rootNode, language);
  } finally {
    tree.delete();
  }
}

function allBlocks(document: GostDocument): GostDocument['schemes'][number]['body'] {
  const blocks: GostDocument['schemes'][number]['body'] = [];
  const visit = (items: readonly GostDocument['schemes'][number]['body'][number][]): void => {
    for (const block of items) {
      blocks.push(block);
      if (block.kind === 'if') {
        visit(block.then);
        if (block.else !== undefined) visit(block.else);
      } else if (block.kind === 'for' || block.kind === 'while' || block.kind === 'do-while') {
        visit(block.body);
      } else if (block.kind === 'switch') {
        for (const item of block.cases) visit(item.body);
        if (block.default !== undefined) visit(block.default);
      }
    }
  };
  for (const scheme of document.schemes) visit(scheme.body);
  return blocks;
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

describe('cMapper: C', () => {
  it('пустой файл или только include дают корректную схему main', () => {
    const result = convert('#include <stdio.h>\n', 'c');
    expect(result.warnings).toEqual([]);
    const document = strictDocument(result);
    expect(document.schemes).toHaveLength(1);
    expect(document.schemes[0]!.kind).toBe('algorithm');
    expect(document.schemes[0]!.name).toBe('main');
    expect(document.schemes[0]!.body).toEqual([]);
  });

  it('main, функции, объявления, присваивания, scanf/printf и вызовы', () => {
    const source = [
      '#include <stdio.h>',
      '',
      'int add(int a, int b) {',
      '    return a + b;',
      '}',
      '',
      'int main(void) {',
      '    int x = 0, y;',
      '    scanf("%d %d", &x, &y);',
      '    x += 1;',
      '    add(x, y);',
      '    x = add(x, y);',
      '    printf("%d\\n", x);',
      '    return 0;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'c');
    expect(result.warnings).toEqual([]);
    const document = strictDocument(result);
    expect(document.schemes.map((scheme) => scheme.name)).toEqual(['main', 'add(int a, int b)']);
    expect(document.schemes[0]!.kind).toBe('algorithm');
    expect(document.schemes[1]!.kind).toBe('function');

    const main = document.schemes[0]!;
    expect(main.body.map((block) => block.kind)).toEqual([
      'process',
      'input',
      'process',
      'call',
      'process',
      'output',
      'return',
    ]);
    const declarations = main.body[0]!;
    expect(declarations.kind === 'process' ? declarations.text : '').toBe('int x = 0, y');
    const input = main.body[1]!;
    expect(input.kind === 'input' ? input.text : '').toBe('x, y');
    const call = main.body[3]!;
    expect(call.kind === 'call' ? call.text : '').toBe('add(x, y)');
    const output = main.body[5]!;
    expect(output.kind === 'output' ? output.text : '').toBe('"%d\\n", x');
    const ret = main.body[6]!;
    expect(ret.kind === 'return' ? ret.text : '').toBe('0');
  });

  it('поддерживает if/else, for, while, do-while, break/continue', () => {
    const source = [
      'int main() {',
      '    int x = 0;',
      '    if (x > 0) {',
      '        x = 1;',
      '    } else if (x == 0) {',
      '        x = 2;',
      '    } else {',
      '        x = 3;',
      '    }',
      '    for (int i = 0; i < 10; i++) {',
      '        if (i == 3) continue;',
      '        if (i > 7) break;',
      '        x += i;',
      '    }',
      '    while (x > 0) {',
      '        x--;',
      '    }',
      '    do {',
      '        x++;',
      '    } while (x < 5);',
      '    return x;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'c');
    expect(result.warnings).toEqual([]);
    const document = strictDocument(result);
    const main = document.schemes.find((scheme) => scheme.name === 'main')!;
    expect(main.body.map((block) => block.kind)).toEqual([
      'process',
      'if',
      'for',
      'while',
      'do-while',
      'return',
    ]);
    const ifBlock = main.body[1]!;
    expect(ifBlock.kind === 'if' ? ifBlock.cond : '').toBe('x > 0');
    expect(ifBlock.kind === 'if' ? ifBlock.else?.[0]!.kind : '').toBe('if');
    const forBlock = main.body[2]!;
    expect(forBlock.kind === 'for' ? forBlock.header : '').toBe('int i = 0; i < 10; i++');
    const whileBlock = main.body[3]!;
    expect(whileBlock.kind === 'while' ? whileBlock.cond : '').toBe('x > 0');
    const doBlock = main.body[4]!;
    expect(doBlock.kind === 'do-while' ? doBlock.cond : '').toBe('x < 5');
    expect(JSON.stringify(forBlock)).toContain('"kind":"continue"');
    expect(JSON.stringify(forBlock)).toContain('"kind":"break"');
  });

  it('поддерживает switch/case/default и fallthrough', () => {
    const source = [
      'int main() {',
      '    int x = 1, y = 0;',
      '    switch (x) {',
      '    case 1:',
      '        y = 1;',
      '        break;',
      '    case 2:',
      '    case 3:',
      '        y = 2;',
      '    case 4:',
      '        y = 3;',
      '        break;',
      '    default:',
      '        y = 0;',
      '    }',
      '    return y;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'c');
    expect(result.warnings).toEqual([]);
    const document = strictDocument(result);
    const main = document.schemes.find((scheme) => scheme.name === 'main')!;
    const switchBlock = main.body.find((block) => block.kind === 'switch')!;
    expect(switchBlock.kind).toBe('switch');
    if (switchBlock.kind !== 'switch') throw new Error('ожидался switch');
    expect(switchBlock.expr).toBe('x');
    expect(switchBlock.cases.map((item) => item.value)).toEqual(['1', '2', '3', '4']);
    expect(switchBlock.cases[0]!.fallthrough).toBeUndefined();
    expect(switchBlock.cases[1]!.fallthrough).toBe(true);
    expect(switchBlock.cases[2]!.fallthrough).toBe(true);
    expect(switchBlock.cases[3]!.fallthrough).toBeUndefined();
    expect(switchBlock.default).toBeDefined();
    expect(result.text).toContain('[далее]');
  });

  it('разворачивает switch только с default и предупреждает о нём', () => {
    const source = [
      'int main() {',
      '    int x = 1;',
      '    switch (x) {',
      '    default:',
      '        x = 2;',
      '    }',
      '    return x;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'c');
    const document = strictDocument(result);
    const main = document.schemes.find((scheme) => scheme.name === 'main')!;
    expect(main.body.some((block) => block.kind === 'switch')).toBe(false);
    expect(
      result.warnings.some((warning) => warning.line === 3 && warning.message.includes('switch')),
    ).toBe(true);
  });

  it('упрощает неподдерживаемые конструкции с предупреждениями и строками', () => {
    const source = [
      '#include <stdio.h>',
      '#define N 10',
      'typedef int MyInt;',
      'struct Point { int x; };',
      'int global = 1;',
      'int main() {',
      '    int x = 0;',
      '    goto done;',
      'done:',
      '    break;',
      '    continue;',
      '    return x;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'c');
    const document = strictDocument(result);
    const warnings = result.warnings;
    expect(
      warnings.some((warning) => warning.line === 2 && warning.message.includes('препроцессор')),
    ).toBe(true);
    expect(
      warnings.some((warning) => warning.line === 3 && warning.message.includes('typedef')),
    ).toBe(true);
    expect(
      warnings.some((warning) => warning.line === 4 && warning.message.includes('struct')),
    ).toBe(true);
    expect(warnings.some((warning) => warning.line === 8 && warning.message.includes('goto'))).toBe(
      true,
    );
    expect(
      warnings.some((warning) => warning.line === 9 && warning.message.includes('Метка')),
    ).toBe(true);
    expect(
      warnings.some((warning) => warning.line === 10 && warning.message.includes('break')),
    ).toBe(true);
    expect(
      warnings.some((warning) => warning.line === 11 && warning.message.includes('continue')),
    ).toBe(true);
    const main = document.schemes.find((scheme) => scheme.name === 'main')!;
    expect(JSON.stringify(main.body)).toContain('#define N 10');
    expect(JSON.stringify(main.body)).toContain('typedef int MyInt');
    expect(JSON.stringify(main.body)).toContain('goto done');
  });

  it('удаляет недостижимый код и заменяет цикл без повторений', () => {
    const source = [
      'int f(int x) {',
      '    if (x > 0) return 1;',
      '    else return 2;',
      '    x = 3;',
      '}',
      'int main() {',
      '    while (1) {',
      '        return 0;',
      '    }',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'c');
    const document = strictDocument(result);
    const fn = document.schemes.find((scheme) => scheme.name.startsWith('f('))!;
    expect(fn.body).toHaveLength(1);
    expect(
      result.warnings.some(
        (warning) => warning.line === 4 && warning.message.includes('Недостижим'),
      ),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.line === 7 && warning.message.includes('цикл заменён'),
      ),
    ).toBe(true);
    const main = document.schemes.find((scheme) => scheme.name === 'main')!;
    expect(main.body[0]!.kind).toBe('if');
  });

  it('не маскирует синтаксические ошибки и защищает от больших/глубоких деревьев', () => {
    expect(() => convert('int main( { return 0; }\n', 'c')).toThrow(
      /Синтаксическая ошибка C.*строке 1/,
    );
    const deep = `int main() { return ${'('.repeat(300)}1${')'.repeat(300)}; }\n`;
    expect(() => convert(deep, 'c')).toThrow(/глубок/);
    const wide = `int main() {\n${'x++;\n'.repeat(50_005)}}\n`;
    expect(() => convert(wide, 'c')).toThrow(/Слишком большое дерево/);
    const longName = `x_${'a'.repeat(180)}`;
    const huge = `int main() {\n${`${longName} = 1;\n`.repeat(3000)}}\n`;
    expect(() => convert(huge, 'c')).toThrow(/превышает допустимый размер/);
  });
});

describe('cMapper: C++', () => {
  it('поддерживает C++ main, функции, cin/cout, range-for и вызовы', () => {
    const source = [
      '#include <iostream>',
      '#include <vector>',
      'using namespace std;',
      '',
      'int twice(int x) { return x * 2; }',
      '',
      'int main() {',
      '    int n = 0;',
      '    cin >> n;',
      '    vector<int> values;',
      '    for (int i = 0; i < n; ++i) {',
      '        int x;',
      '        cin >> x;',
      '        values.push_back(x);',
      '    }',
      '    int sum = 0;',
      '    for (auto &value : values) {',
      '        if (value < 0) continue;',
      '        sum += value;',
      '    }',
      '    cout << "sum=" << sum << endl;',
      '    twice(sum);',
      '    return 0;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'cpp');
    expect(result.warnings).toEqual([]);
    const document = strictDocument(result);
    expect(document.schemes.map((scheme) => scheme.name)).toEqual(['main', 'twice(int x)']);
    const main = document.schemes[0]!;
    const inputs = allBlocks(document).filter((block) => block.kind === 'input');
    expect(inputs.map((block) => (block.kind === 'input' ? block.text : ''))).toEqual(['n', 'x']);
    const rangeFor = main.body.find(
      (block) => block.kind === 'for' && block.header.includes('auto &value'),
    );
    expect(rangeFor).toBeDefined();
    expect(rangeFor?.kind === 'for' ? rangeFor.header : '').toBe('auto &value : values');
    const output = main.body.find((block) => block.kind === 'output');
    expect(output?.kind === 'output' ? output.text : '').toBe('"sum=", sum, endl');
    const callBlock = main.body.find((block) => block.kind === 'call');
    expect(callBlock?.kind === 'call' ? callBlock.text : '').toBe('twice(sum)');
  });

  it('поддерживает C++ switch с [[fallthrough]] и вложенным блоком case', () => {
    const source = [
      'int main() {',
      '    int x = 2, y = 0;',
      '    switch (x) {',
      '    case 1: {',
      '        y = 1;',
      '        break;',
      '    }',
      '    case 2:',
      '        y = 3;',
      '        [[fallthrough]];',
      '    default:',
      '        y += 4;',
      '    }',
      '    return y;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'cpp');
    expect(result.warnings).toEqual([]);
    const document = strictDocument(result);
    const main = document.schemes.find((scheme) => scheme.name === 'main')!;
    const switchBlock = main.body.find((block) => block.kind === 'switch')!;
    expect(switchBlock.kind).toBe('switch');
    if (switchBlock.kind !== 'switch') throw new Error('ожидался switch');
    expect(switchBlock.cases.map((item) => item.value)).toEqual(['1', '2']);
    expect(switchBlock.cases[0]!.fallthrough).toBeUndefined();
    expect(switchBlock.cases[1]!.fallthrough).toBe(true);
    expect(switchBlock.default).toBeDefined();
  });

  it('упрощает class/template/lambda/тернарный оператор/try с предупреждениями', () => {
    const source = [
      'class Box { public: int x; };',
      'template <typename T> T id(T x) { return x; }',
      'int main() {',
      '    auto f = [](int x) { return x + 1; };',
      '    int y = a ? 1 : 2;',
      '    try { y++; } catch (...) { y--; }',
      '    return y;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'cpp');
    const document = strictDocument(result);
    expect(
      result.warnings.some((warning) => warning.line === 1 && warning.message.includes('class')),
    ).toBe(true);
    expect(
      result.warnings.some((warning) => warning.line === 2 && warning.message.includes('template')),
    ).toBe(true);
    expect(
      result.warnings.some((warning) => warning.line === 4 && warning.message.includes('lambda')),
    ).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.line === 5 && warning.message.includes('тернарный'),
      ),
    ).toBe(true);
    expect(
      result.warnings.some((warning) => warning.line === 6 && warning.message.includes('try')),
    ).toBe(true);
    expect(document.schemes.some((scheme) => scheme.name.includes('id('))).toBe(true);
    expect(
      document.schemes.some((scheme) => scheme.kind === 'algorithm' && scheme.name === 'main'),
    ).toBe(true);
  });

  it('поддерживает проваливание последнего case в default и switch внутри цикла', () => {
    const source = [
      'int main() {',
      '    int x = 1, y = 0;',
      '    for (int i = 0; i < 3; i++) {',
      '        switch (x) {',
      '        case 1:',
      '            y = 1;',
      '        default:',
      '            y += 2;',
      '        }',
      '    }',
      '    return y;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'c');
    const document = strictDocument(result);
    const main = document.schemes.find((scheme) => scheme.name === 'main')!;
    const forBlock = main.body.find((block) => block.kind === 'for')!;
    expect(forBlock.kind).toBe('for');
    if (forBlock.kind !== 'for') throw new Error('ожидался for');
    const switchBlock = forBlock.body.find((block) => block.kind === 'switch')!;
    expect(switchBlock.kind).toBe('switch');
    if (switchBlock.kind !== 'switch') throw new Error('ожидался switch');
    expect(switchBlock.cases[0]!.fallthrough).toBe(true);
    expect(switchBlock.default).toBeDefined();
  });

  it('маскирует синтаксическую ошибку C++ и не исполняет код', () => {
    expect(() => convert('int main() { int x = ; }\n', 'cpp')).toThrow(
      /Синтаксическая ошибка C\+\+/,
    );
    const source = [
      'int main() {',
      '    system("echo should-not-run");',
      '    printf("ok");',
      '    return 0;',
      '}',
      '',
    ].join('\n');
    const result = convert(source, 'cpp');
    const document = strictDocument(result);
    const main = document.schemes.find((scheme) => scheme.name === 'main')!;
    expect(main.body[0]!.kind).toBe('process');
    expect(main.body[0]!.kind === 'process' ? main.body[0]!.text : '').toContain('system');
    expect(main.body[1]!.kind).toBe('output');
  });
});
