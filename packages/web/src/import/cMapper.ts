import { DEFAULT_SETTINGS, parse, print, validateDocument } from '@gost/core';
import type {
  Block,
  GostDocument,
  IfBlock,
  ReturnBlock,
  Scheme,
  SwitchBlock,
  SwitchCase,
} from '@gost/core';
import type { Node } from 'web-tree-sitter';
import type { ImportResult, ImportWarning } from './types';

/** Предел размера канонического результата (байты UTF-8). */
const MAX_RESULT_BYTES = 512 * 1024;
/** Предел числа узлов дерева tree-sitter. */
const MAX_TREE_NODES = 200_000;
/** Предел вложенности конструкций. */
const MAX_DEPTH = 150;

interface LocatedBlock {
  block: Block;
  line: number;
}

interface ConvertContext {
  loopDepth: number;
  switchDepth: number;
}

const ROOT_CONTEXT: ConvertContext = { loopDepth: 0, switchDepth: 0 };

const UNSUPPORTED_EXPRESSIONS: Readonly<Record<string, string>> = {
  conditional_expression: 'тернарный оператор',
  lambda_expression: 'lambda-выражение',
  gnu_asm_expression: 'встроенный ассемблер',
  co_await_expression: 'co_await',
  co_yield_statement: 'co_yield',
  fold_expression: 'fold-выражение',
};

const CONDITIONAL_STATEMENT_LABELS: Readonly<Record<string, string>> = {
  try_statement: 'try',
  throw_statement: 'throw',
  static_assert_declaration: 'static_assert',
  co_return_statement: 'co_return',
  co_yield_statement: 'co_yield',
  goto_statement: 'goto',
  preproc_if: 'preproc_if',
  preproc_ifdef: 'preproc_ifdef',
  preproc_def: 'preproc_def',
  preproc_function_def: 'preproc_function_def',
  preproc_call: 'preproc_call',
  preproc_directive: 'preproc_directive',
  gnu_asm_statement: 'asm',
};

function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

function lineOf(node: Node): number {
  return node.startPosition.row + 1;
}

function textOf(node: Node | null | undefined): string {
  return node === null || node === undefined ? '' : normalizeText(node.text).trim();
}

function nonEmpty(text: string, fallback: string): string {
  const trimmed = normalizeText(text).trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function statementText(node: Node, fallback = '...'): string {
  const text = normalizeText(node.text).trim().replace(/;\s*$/, '').trim();
  return text.length > 0 ? text : fallback;
}

function firstNamedNonComment(node: Node): Node | null {
  for (const child of node.namedChildren) {
    if (child.type !== 'comment') return child;
  }
  return null;
}

function firstCompoundChild(node: Node): Node | null {
  for (const child of node.namedChildren) {
    if (child.type === 'compound_statement') return child;
  }
  return null;
}

function stripOuterParens(text: string): string {
  let result = text.trim();
  for (;;) {
    if (!result.startsWith('(') || !result.endsWith(')')) return result;
    let depth = 0;
    let quote: string | null = null;
    let escaped = false;
    let encloses = true;
    for (let index = 0; index < result.length; index++) {
      const char = result[index]!;
      if (quote !== null) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        continue;
      }
      if (char === '(') depth++;
      else if (char === ')') {
        depth--;
        if (depth < 0 || (depth === 0 && index < result.length - 1)) {
          encloses = false;
          break;
        }
      }
    }
    if (!encloses || depth !== 0) return result;
    result = result.slice(1, -1).trim();
    if (result.length === 0) return result;
  }
}

function findFunctionDeclarator(node: Node): Node | null {
  const stack: Node[] = [node];
  const seen = new Set<number>();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current.id)) continue;
    seen.add(current.id);
    if (current.type === 'function_declarator') return current;
    const inner = current.childForFieldName('declarator');
    if (inner !== null) stack.push(inner);
    for (const child of current.namedChildren) {
      if (child.type === 'parameter_list' || child.type === 'argument_list') continue;
      if (inner !== null && child.id === inner.id) continue;
      if (
        child.type === 'pointer_declarator' ||
        child.type === 'parenthesized_declarator' ||
        child.type === 'attributed_declarator' ||
        child.type === 'reference_declarator' ||
        child.type === 'function_declarator'
      ) {
        stack.push(child);
      }
    }
  }
  return null;
}

function declaratorName(node: Node | null): string {
  if (node === null) return '';
  const directTypes = new Set([
    'identifier',
    'field_identifier',
    'type_identifier',
    'qualified_identifier',
    'destructor_name',
    'operator_name',
    'template_function',
  ]);
  if (directTypes.has(node.type)) return textOf(node);
  const inner = node.childForFieldName('declarator');
  if (inner !== null) {
    const name = declaratorName(inner);
    if (name.length > 0) return name;
  }
  for (const child of node.namedChildren) {
    if (child.type === 'parameter_list' || child.type === 'argument_list') continue;
    const name = declaratorName(child);
    if (name.length > 0) return name;
  }
  return textOf(node);
}

interface FunctionInfo {
  name: string;
  parameters: string;
  signature: string;
  isMain: boolean;
}

function functionInfo(node: Node): FunctionInfo {
  const declarator = node.childForFieldName('declarator');
  const functionDeclarator = declarator === null ? null : findFunctionDeclarator(declarator);
  const rawName =
    functionDeclarator === null
      ? declaratorName(declarator)
      : declaratorName(functionDeclarator.childForFieldName('declarator'));
  const name = nonEmpty(rawName, 'function');
  const parametersNode =
    functionDeclarator === null ? null : functionDeclarator.childForFieldName('parameters');
  const parameters = parametersNode === null ? '()' : nonEmpty(textOf(parametersNode), '()');
  const isMain = name === 'main';
  return {
    name,
    parameters,
    signature: nonEmpty(`${name}${parameters}`, name),
    isMain,
  };
}

function collectDeclarators(node: Node): Node[] {
  const result: Node[] = [];
  for (let index = 0; index < node.childCount; index++) {
    if (node.fieldNameForChild(index) === 'declarator') {
      const child = node.child(index);
      if (child !== null) result.push(child);
    }
  }
  return result;
}

function isFunctionPrototype(node: Node): boolean {
  if (node.type !== 'declaration') return false;
  const declarators = collectDeclarators(node);
  if (declarators.length === 0) return false;
  return declarators.every((declarator) => findFunctionDeclarator(declarator) !== null);
}

function binaryOperator(node: Node): string {
  const operator = node.childForFieldName('operator');
  if (operator !== null) return textOf(operator);
  for (let index = 0; index < node.childCount; index++) {
    const child = node.child(index);
    if (child !== null && !child.isNamed) return normalizeText(child.text).trim();
  }
  return '';
}

function lastQualifiedName(text: string): string {
  const compact = text.replace(/\s+/g, '');
  const parts = compact.split('::');
  return parts[parts.length - 1] ?? compact;
}

function stripLeadingAmpersand(text: string): string {
  return text.trim().replace(/^&\s*/, '');
}

function sequenceTerminates(blocks: readonly Block[]): boolean {
  return blocks.length > 0 && blockTerminates(blocks[blocks.length - 1]!);
}

function blockTerminates(block: Block): boolean {
  switch (block.kind) {
    case 'break':
    case 'continue':
    case 'return':
      return true;
    case 'if':
      return (
        block.else !== undefined && sequenceTerminates(block.then) && sequenceTerminates(block.else)
      );
    case 'switch':
      return switchTerminates(block);
    default:
      return false;
  }
}

function switchTerminates(block: SwitchBlock): boolean {
  if (block.default === undefined) return false;
  const columns = [
    ...block.cases.map((item) => ({ body: item.body, fallthrough: item.fallthrough === true })),
    { body: block.default, fallthrough: false },
  ];
  if (columns.some((column) => breaksOutOfSwitch(column.body))) return false;
  return columns.every((column) => column.fallthrough || sequenceTerminates(column.body));
}

function breaksOutOfSwitch(blocks: readonly Block[]): boolean {
  return blocks.some((block) => {
    switch (block.kind) {
      case 'break':
        return true;
      case 'if':
        return (
          breaksOutOfSwitch(block.then) ||
          (block.else !== undefined && breaksOutOfSwitch(block.else))
        );
      default:
        return false;
    }
  });
}

function containsContinue(blocks: readonly Block[]): boolean {
  return blocks.some((block) => {
    switch (block.kind) {
      case 'continue':
        return true;
      case 'if':
        return (
          containsContinue(block.then) || (block.else !== undefined && containsContinue(block.else))
        );
      case 'switch':
        return (
          block.cases.some((item) => containsContinue(item.body)) ||
          (block.default !== undefined && containsContinue(block.default))
        );
      default:
        return false;
    }
  });
}

function stripBreaksInBlocks(blocks: readonly Block[]): Block[] {
  const out: Block[] = [];
  for (const block of blocks) {
    const stripped = stripBreaksInBlock(block);
    if (stripped !== undefined) out.push(stripped);
  }
  return out;
}

function stripBreaksInBlock(block: Block): Block | undefined {
  if (block.kind === 'break') return undefined;
  if (block.kind === 'if') {
    const stripped: IfBlock = { ...block, then: stripBreaksInBlocks(block.then) };
    if (block.else !== undefined) stripped.else = stripBreaksInBlocks(block.else);
    return stripped;
  }
  return block;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function inspectTree(root: Node, language: 'c' | 'cpp'): void {
  const label = language === 'c' ? 'C' : 'C++';
  const cursor = root.walk();
  let count = 0;
  try {
    for (;;) {
      const node = cursor.currentNode;
      count++;
      if (count > MAX_TREE_NODES) {
        throw new Error(`Слишком большое дерево разбора ${label} (более ${MAX_TREE_NODES} узлов).`);
      }
      if (cursor.currentDepth > MAX_DEPTH) {
        throw new Error(
          `Слишком глубокая вложенность конструкций ${label} (более ${MAX_DEPTH} уровней).`,
        );
      }
      if (node.isError || node.isMissing || node.type === 'ERROR') {
        const pos = node.startPosition;
        const line = pos.row + 1;
        const column = pos.column + 1;
        if (node.isMissing) {
          throw new Error(
            `Синтаксическая ошибка ${label} в строке ${line}, столбец ${column}: пропущен обязательный элемент.`,
          );
        }
        const snippet = normalizeText(node.text).trim().replace(/\s+/g, ' ').slice(0, 40);
        const detail = snippet.length > 0 ? `: неожиданный фрагмент «${snippet}»` : '';
        throw new Error(
          `Синтаксическая ошибка ${label} в строке ${line}, столбец ${column}${detail}.`,
        );
      }
      if (cursor.gotoFirstChild()) continue;
      if (cursor.gotoNextSibling()) continue;
      let done = false;
      while (!done) {
        if (!cursor.gotoParent()) {
          done = true;
          break;
        }
        if (cursor.gotoNextSibling()) break;
      }
      if (done) break;
    }
    if (root.hasError) {
      throw new Error(`Синтаксическая ошибка ${label}.`);
    }
  } finally {
    cursor.delete();
  }
}

class CFamilyMapper {
  readonly warnings: ImportWarning[] = [];
  private readonly language: 'c' | 'cpp';
  private readonly knownFunctions = new Set<string>();
  private readonly schemes: Scheme[] = [];
  private readonly prelude: LocatedBlock[] = [];
  private mainScheme: Scheme | undefined;
  private blockCounter = 0;
  private schemeCounter = 0;

  constructor(language: 'c' | 'cpp') {
    this.language = language;
  }

  private nextBlockId(): string {
    this.blockCounter++;
    return `b${this.blockCounter}`;
  }

  private nextSchemeId(): string {
    this.schemeCounter++;
    return `s${this.schemeCounter}`;
  }

  private warnNode(node: Node, message: string): void {
    this.warnings.push({ line: lineOf(node), message });
  }

  private warnLine(line: number, message: string): void {
    this.warnings.push({ line, message });
  }

  private checkDepth(depth: number): void {
    if (depth > MAX_DEPTH) {
      throw new Error(
        `Слишком глубокая вложенность конструкций ${this.language === 'c' ? 'C' : 'C++'} (более ${MAX_DEPTH} уровней).`,
      );
    }
  }

  private processBlock(text: string, line: number, fallback = '...'): LocatedBlock {
    const block: Block = {
      id: this.nextBlockId(),
      kind: 'process',
      text: nonEmpty(text, fallback),
    };
    return { block, line };
  }

  private inputBlock(text: string, line: number): LocatedBlock {
    const block: Block = {
      id: this.nextBlockId(),
      kind: 'input',
      text: nonEmpty(text, 'input'),
    };
    return { block, line };
  }

  private outputBlock(text: string, line: number): LocatedBlock {
    const block: Block = {
      id: this.nextBlockId(),
      kind: 'output',
      text: nonEmpty(text, 'output'),
    };
    return { block, line };
  }

  private callBlock(text: string, line: number): LocatedBlock {
    const block: Block = {
      id: this.nextBlockId(),
      kind: 'call',
      text: nonEmpty(text, 'call()'),
    };
    return { block, line };
  }

  private scanUnsupportedExpressions(root: Node): void {
    const stack: Node[] = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      const label = UNSUPPORTED_EXPRESSIONS[node.type];
      if (label !== undefined) {
        this.warnNode(node, `Неподдерживаемое выражение «${label}» сохранено текстом.`);
      }
      const children = node.namedChildren;
      for (let index = children.length - 1; index >= 0; index--) {
        const child = children[index]!;
        if (child.type !== 'comment') stack.push(child);
      }
    }
  }

  private conditionText(node: Node | null, fallback: string): string {
    if (node === null) return fallback;
    this.scanUnsupportedExpressions(node);
    return nonEmpty(stripOuterParens(textOf(node)), fallback);
  }

  private expressionText(node: Node | null, fallback: string): string {
    if (node === null) return fallback;
    this.scanUnsupportedExpressions(node);
    return nonEmpty(textOf(node), fallback);
  }

  convertDocument(root: Node): GostDocument {
    this.collectKnownFunctions(root);
    if (root.type === 'translation_unit') {
      this.processTopLevelList(root.namedChildren, 0);
    } else {
      this.processTopLevelItem(root, 0);
    }

    const prelude = this.sanitizeSequence(this.prelude);
    const ordered: Scheme[] = [];
    if (this.mainScheme !== undefined) {
      const preludeBlocks = prelude.map((item) => item.block);
      if (preludeBlocks.length > 0) {
        this.mainScheme.body = [...preludeBlocks, ...this.mainScheme.body];
      }
      ordered.push(this.mainScheme);
    }
    ordered.push(...this.schemes);
    if (this.mainScheme === undefined && prelude.length > 0) {
      ordered.unshift({
        id: this.nextSchemeId(),
        kind: 'algorithm',
        name: 'main',
        body: prelude.map((item) => item.block),
      });
    }
    if (ordered.length === 0) {
      ordered.push({
        id: this.nextSchemeId(),
        kind: 'algorithm',
        name: 'main',
        body: [],
      });
    }
    return {
      settings: { ...DEFAULT_SETTINGS },
      schemes: ordered,
    };
  }

  private collectKnownFunctions(root: Node): void {
    const stack: Node[] = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.type === 'function_definition') {
        this.knownFunctions.add(functionInfo(node).name);
        continue;
      }
      if (
        node.type === 'class_specifier' ||
        node.type === 'struct_specifier' ||
        node.type === 'union_specifier' ||
        node.type === 'enum_specifier' ||
        node.type === 'lambda_expression'
      ) {
        continue;
      }
      const children = node.namedChildren;
      for (let index = children.length - 1; index >= 0; index--) {
        const child = children[index]!;
        if (child.type !== 'comment') stack.push(child);
      }
    }
  }

  private processTopLevelList(nodes: readonly Node[], depth: number): void {
    for (const node of nodes) {
      if (node.type === 'comment') continue;
      this.processTopLevelItem(node, depth);
    }
  }

  private processTopLevelItem(node: Node, depth: number): void {
    this.checkDepth(depth);
    switch (node.type) {
      case 'comment':
        return;
      case 'preproc_include':
      case 'using_declaration':
      case 'namespace_alias_definition':
        // Стандартная обвязка, не влияющая на алгоритм.
        return;
      case 'declaration_list':
      case 'translation_unit':
        this.processTopLevelList(node.namedChildren, depth + 1);
        return;
      case 'declaration': {
        if (isFunctionPrototype(node)) return;
        this.scanUnsupportedExpressions(node);
        this.prelude.push(
          this.processBlock(statementText(node, 'declaration'), lineOf(node), 'declaration'),
        );
        return;
      }
      case 'function_definition':
        this.addFunctionScheme(node, depth);
        return;
      case 'template_declaration': {
        this.warnNode(
          node,
          'Конструкция «template» упрощена: содержимое развёрнуто без параметров шаблона.',
        );
        for (const child of node.namedChildren) {
          if (
            child.type === 'template_parameter_list' ||
            child.type === 'comment' ||
            child.type === 'type_identifier'
          ) {
            continue;
          }
          this.processTopLevelItem(child, depth + 1);
        }
        return;
      }
      case 'linkage_specification': {
        this.warnNode(node, 'Конструкция «extern» упрощена: содержимое развёрнуто.');
        for (const child of node.namedChildren) {
          if (child.type === 'string_literal' || child.type === 'comment') continue;
          this.processTopLevelItem(child, depth + 1);
        }
        return;
      }
      case 'namespace_definition': {
        this.warnNode(node, 'Пространство имён упрощено: содержимое развёрнуто.');
        for (const child of node.namedChildren) {
          if (
            child.type === 'namespace_identifier' ||
            child.type === 'nested_namespace_specifier' ||
            child.type === 'comment'
          ) {
            continue;
          }
          this.processTopLevelItem(child, depth + 1);
        }
        return;
      }
      case 'type_definition':
        this.warnNode(node, 'Конструкция «typedef» не поддерживается и сохранена как процесс.');
        this.prelude.push(
          this.processBlock(statementText(node, 'typedef'), lineOf(node), 'typedef'),
        );
        return;
      case 'struct_specifier':
      case 'union_specifier':
      case 'enum_specifier':
        this.warnNode(
          node,
          `Конструкция «${node.type.replace('_specifier', '')}» не поддерживается и сохранена как процесс.`,
        );
        this.prelude.push(
          this.processBlock(statementText(node, node.type), lineOf(node), node.type),
        );
        return;
      case 'class_specifier':
        this.warnNode(node, 'Конструкция «class» не поддерживается и сохранена как процесс.');
        this.prelude.push(this.processBlock(statementText(node, 'class'), lineOf(node), 'class'));
        return;
      case 'preproc_def':
      case 'preproc_function_def':
      case 'preproc_call':
      case 'preproc_directive':
      case 'preproc_if':
      case 'preproc_ifdef':
      case 'preproc_elif':
      case 'preproc_else': {
        const label = CONDITIONAL_STATEMENT_LABELS[node.type] ?? node.type;
        this.warnNode(
          node,
          `Директива препроцессора «${label}» не поддерживается и сохранена как процесс.`,
        );
        this.prelude.push(this.processBlock(statementText(node, label), lineOf(node), label));
        return;
      }
      case 'expression_statement':
      case 'compound_statement':
      case 'static_assert_declaration': {
        const located = this.convertStatement(node, ROOT_CONTEXT, depth + 1);
        this.prelude.push(...located);
        return;
      }
      default: {
        const label = CONDITIONAL_STATEMENT_LABELS[node.type] ?? node.type;
        this.warnNode(node, `Конструкция «${label}» не поддерживается и сохранена как процесс.`);
        const text = statementText(node, label);
        if (text.length > 0) {
          this.prelude.push(this.processBlock(text, lineOf(node), label));
        }
      }
    }
  }

  private addFunctionScheme(node: Node, depth: number): void {
    this.checkDepth(depth);
    const info = functionInfo(node);
    const bodyNode = node.childForFieldName('body');
    let bodyLocated: LocatedBlock[] = [];
    if (bodyNode !== null) {
      if (bodyNode.type === 'compound_statement' || bodyNode.type === 'declaration_list') {
        bodyLocated = this.convertSequence(bodyNode, ROOT_CONTEXT, depth + 1);
      } else {
        bodyLocated = this.sanitizeSequence(
          this.convertStatement(bodyNode, ROOT_CONTEXT, depth + 1),
        );
      }
    }
    const initializerList = node.namedChildren.find(
      (child) => child.type === 'field_initializer_list',
    );
    if (initializerList !== undefined) {
      this.warnNode(initializerList, 'Список инициализации конструктора сохранён как процесс.');
      bodyLocated = [
        this.processBlock(
          statementText(initializerList, ': field initializers'),
          lineOf(initializerList),
          'field initializers',
        ),
        ...bodyLocated,
      ];
    }
    const scheme: Scheme = {
      id: this.nextSchemeId(),
      kind: info.isMain ? 'algorithm' : 'function',
      name: info.isMain ? 'main' : info.signature,
      body: bodyLocated.map((item) => item.block),
    };
    if (info.isMain && this.mainScheme === undefined) {
      this.mainScheme = scheme;
    } else {
      this.schemes.push(scheme);
    }
  }

  private convertSequence(blockNode: Node, ctx: ConvertContext, depth: number): LocatedBlock[] {
    this.checkDepth(depth);
    return this.convertNodeList(blockNode.namedChildren, ctx, depth);
  }

  private convertNodeList(
    nodes: readonly Node[],
    ctx: ConvertContext,
    depth: number,
  ): LocatedBlock[] {
    const located: LocatedBlock[] = [];
    for (const child of nodes) {
      if (child.type === 'comment') continue;
      located.push(...this.convertStatement(child, ctx, depth));
    }
    return this.sanitizeSequence(located);
  }

  private convertEmbedded(node: Node, ctx: ConvertContext, depth: number): LocatedBlock[] {
    this.checkDepth(depth);
    if (node.type === 'compound_statement' || node.type === 'declaration_list') {
      return this.convertSequence(node, ctx, depth);
    }
    return this.sanitizeSequence(this.convertStatement(node, ctx, depth));
  }

  private sanitizeSequence(items: LocatedBlock[]): LocatedBlock[] {
    const out: LocatedBlock[] = [];
    for (let index = 0; index < items.length; index++) {
      const item = items[index]!;
      out.push(item);
      if (blockTerminates(item.block)) {
        const next = items[index + 1];
        if (next !== undefined) {
          this.warnLine(next.line, 'Недостижимый код после перехода пропущен.');
        }
        break;
      }
    }
    return out;
  }

  private convertStatement(node: Node, ctx: ConvertContext, depth: number): LocatedBlock[] {
    this.checkDepth(depth);
    switch (node.type) {
      case 'comment':
      case 'empty_statement':
        return [];
      case 'compound_statement':
      case 'declaration_list':
        return this.convertSequence(node, ctx, depth + 1);
      case 'declaration': {
        if (isFunctionPrototype(node)) return [];
        this.scanUnsupportedExpressions(node);
        return [this.processBlock(statementText(node, 'declaration'), lineOf(node), 'declaration')];
      }
      case 'expression_statement':
        return this.convertExpressionStatement(node, ctx, depth);
      case 'if_statement':
        return [this.convertIf(node, ctx, depth)];
      case 'for_statement':
        return [this.convertFor(node, ctx, depth)];
      case 'for_range_loop':
        return [this.convertRangeFor(node, ctx, depth)];
      case 'while_statement':
        return [this.convertWhile(node, ctx, depth)];
      case 'do_statement':
        return [this.convertDoWhile(node, ctx, depth)];
      case 'switch_statement':
        return this.convertSwitch(node, ctx, depth);
      case 'return_statement':
        return [this.convertReturn(node)];
      case 'break_statement':
        return [this.convertBreak(node, ctx)];
      case 'continue_statement':
        return [this.convertContinue(node, ctx)];
      case 'goto_statement': {
        this.warnNode(node, 'Конструкция «goto» не поддерживается и сохранена как процесс.');
        return [this.processBlock(statementText(node, 'goto'), lineOf(node), 'goto')];
      }
      case 'labeled_statement': {
        const labelNode = node.childForFieldName('label');
        const label = nonEmpty(textOf(labelNode), 'label');
        this.warnNode(node, `Метка «${label}» не поддерживается и пропущена.`);
        for (const child of node.namedChildren) {
          if (child.type === 'comment' || child.type === 'statement_identifier') continue;
          return this.convertStatement(child, ctx, depth);
        }
        return [];
      }
      case 'attributed_statement': {
        const statements: Node[] = [];
        for (const child of node.namedChildren) {
          if (child.type === 'comment') continue;
          if (child.type === 'attribute_declaration' || child.type === 'attribute_specifier') {
            if (!/fallthrough/i.test(child.text)) {
              this.warnNode(child, 'Атрибут не поддерживается и пропущен.');
            }
            continue;
          }
          statements.push(child);
        }
        const located: LocatedBlock[] = [];
        for (const statement of statements) {
          located.push(...this.convertStatement(statement, ctx, depth));
        }
        return located;
      }
      case 'try_statement': {
        this.warnNode(
          node,
          'Конструкция «try» упрощена: тело развёрнуто, обработка исключений пропущена.',
        );
        const body = node.childForFieldName('body') ?? firstCompoundChild(node);
        return body === null ? [] : this.convertSequence(body, ctx, depth + 1);
      }
      case 'throw_statement':
      case 'static_assert_declaration':
      case 'co_return_statement':
      case 'co_yield_statement': {
        const label = CONDITIONAL_STATEMENT_LABELS[node.type] ?? node.type;
        this.warnNode(node, `Конструкция «${label}» не поддерживается и сохранена как процесс.`);
        return [this.processBlock(statementText(node, label), lineOf(node), label)];
      }
      default: {
        const label = CONDITIONAL_STATEMENT_LABELS[node.type] ?? node.type;
        this.warnNode(node, `Конструкция «${label}» не поддерживается и сохранена как процесс.`);
        const text = statementText(node, label);
        if (text.length === 0) return [];
        return [this.processBlock(text, lineOf(node), label)];
      }
    }
  }

  private convertExpressionStatement(
    node: Node,
    _ctx: ConvertContext,
    _depth: number,
  ): LocatedBlock[] {
    const expression = firstNamedNonComment(node);
    if (expression === null) return [];
    const line = lineOf(node);

    if (expression.type === 'call_expression') {
      return [this.convertCallExpression(expression, line)];
    }

    if (expression.type === 'binary_expression') {
      const stream = this.parseStreamChain(expression);
      if (stream !== null) {
        this.scanUnsupportedExpressions(expression);
        const text = nonEmpty(stream.operands.join(', '), stream.kind === 'input' ? 'cin' : 'cout');
        return [
          stream.kind === 'input' ? this.inputBlock(text, line) : this.outputBlock(text, line),
        ];
      }
    }

    this.scanUnsupportedExpressions(expression);
    return [this.processBlock(statementText(expression), line)];
  }

  private parseStreamChain(
    expression: Node,
  ): { kind: 'input' | 'output'; operands: string[] } | null {
    const operator = binaryOperator(expression);
    if (operator !== '<<' && operator !== '>>') return null;
    const rightNodes: Node[] = [];
    let current: Node = expression;
    while (current.type === 'binary_expression' && binaryOperator(current) === operator) {
      const right = current.childForFieldName('right');
      const left = current.childForFieldName('left');
      if (right === null || left === null) return null;
      rightNodes.push(right);
      current = left;
    }
    const base = lastQualifiedName(textOf(current));
    const isInput = operator === '>>' && base === 'cin';
    const isOutput = operator === '<<' && (base === 'cout' || base === 'cerr' || base === 'clog');
    if (!isInput && !isOutput) return null;
    rightNodes.reverse();
    return {
      kind: isInput ? 'input' : 'output',
      operands: rightNodes.map((node) => textOf(node)),
    };
  }

  private convertCallExpression(expression: Node, line: number): LocatedBlock {
    this.scanUnsupportedExpressions(expression);
    const fn = expression.childForFieldName('function');
    const args = expression.childForFieldName('arguments');
    const base = lastQualifiedName(textOf(fn));
    const argumentNodes =
      args === null ? [] : args.namedChildren.filter((child) => child.type !== 'comment');
    const argsInner = args === null ? '' : stripOuterParens(textOf(args));

    if (base === 'scanf' || base === 'fscanf' || base === 'sscanf') {
      const skip = base === 'scanf' ? 1 : 2;
      const targets = argumentNodes
        .slice(skip)
        .map((argument) => stripLeadingAmpersand(textOf(argument)))
        .filter((target) => target.length > 0);
      const text = nonEmpty(targets.join(', '), nonEmpty(argsInner, `${base}()`));
      return this.inputBlock(text, line);
    }

    if (
      base === 'printf' ||
      base === 'fprintf' ||
      base === 'sprintf' ||
      base === 'snprintf' ||
      base === 'puts' ||
      base === 'putchar'
    ) {
      return this.outputBlock(nonEmpty(argsInner, `${base}()`), line);
    }

    if (base === 'getline' && argumentNodes.length >= 2) {
      const source = lastQualifiedName(textOf(argumentNodes[0]));
      if (source === 'cin') {
        const target = textOf(argumentNodes[1]);
        if (target.length > 0) return this.inputBlock(target, line);
      }
    }

    if (base.length > 0 && this.knownFunctions.has(base)) {
      return this.callBlock(statementText(expression), line);
    }
    return this.processBlock(statementText(expression), line);
  }

  private convertIf(node: Node, ctx: ConvertContext, depth: number): LocatedBlock {
    this.checkDepth(depth);
    const line = lineOf(node);
    const condition = this.conditionText(node.childForFieldName('condition'), 'True');
    const consequence = node.childForFieldName('consequence');
    const thenLocated =
      consequence === null ? [] : this.convertEmbedded(consequence, ctx, depth + 1);

    let elseBlocks: Block[] | undefined;
    const alternative = node.childForFieldName('alternative');
    if (alternative !== null) {
      const inner = firstNamedNonComment(alternative);
      if (inner === null) {
        elseBlocks = [];
      } else if (inner.type === 'if_statement') {
        const nested = this.convertIf(inner, ctx, depth + 1);
        elseBlocks = [nested.block];
      } else {
        elseBlocks = this.convertEmbedded(inner, ctx, depth + 1).map((item) => item.block);
      }
    }

    const block: IfBlock = {
      id: this.nextBlockId(),
      kind: 'if',
      cond: condition,
      then: thenLocated.map((item) => item.block),
    };
    if (elseBlocks !== undefined) block.else = elseBlocks;
    return { block, line };
  }

  private convertFor(node: Node, ctx: ConvertContext, depth: number): LocatedBlock {
    this.checkDepth(depth);
    const line = lineOf(node);
    const initializer = node.childForFieldName('initializer');
    const condition = node.childForFieldName('condition');
    const update = node.childForFieldName('update');
    if (initializer !== null) {
      if (initializer.type === 'declaration') this.scanUnsupportedExpressions(initializer);
      else this.scanUnsupportedExpressions(initializer);
    }
    const initText =
      initializer === null
        ? ''
        : initializer.type === 'declaration'
          ? statementText(initializer)
          : textOf(initializer);
    const condText = condition === null ? '' : this.conditionText(condition, '');
    const updateText = update === null ? '' : textOf(update);
    const allEmpty = initText.length === 0 && condText.length === 0 && updateText.length === 0;
    const header = allEmpty
      ? 'for (;;)'
      : nonEmpty([initText, condText, updateText].join('; '), 'for (;;)');
    const body = node.childForFieldName('body');
    const innerCtx: ConvertContext = {
      loopDepth: ctx.loopDepth + 1,
      switchDepth: ctx.switchDepth,
    };
    const bodyLocated = body === null ? [] : this.convertEmbedded(body, innerCtx, depth + 1);
    return this.buildLoopBlock('for', header, bodyLocated, line);
  }

  private convertRangeFor(node: Node, ctx: ConvertContext, depth: number): LocatedBlock {
    this.checkDepth(depth);
    const line = lineOf(node);
    const type = textOf(node.childForFieldName('type'));
    const declarator = textOf(node.childForFieldName('declarator'));
    const rightNode = node.childForFieldName('right');
    const right = this.expressionText(rightNode, '');
    const declaration = [type, declarator].filter((part) => part.length > 0).join(' ');
    let header: string;
    if (declaration.length > 0 && right.length > 0) header = `${declaration} : ${right}`;
    else header = nonEmpty(node.text.split('\n')[0] ?? '', 'for');
    const body = node.childForFieldName('body');
    const innerCtx: ConvertContext = {
      loopDepth: ctx.loopDepth + 1,
      switchDepth: ctx.switchDepth,
    };
    const bodyLocated = body === null ? [] : this.convertEmbedded(body, innerCtx, depth + 1);
    return this.buildLoopBlock('for', header, bodyLocated, line);
  }

  private convertWhile(node: Node, ctx: ConvertContext, depth: number): LocatedBlock {
    this.checkDepth(depth);
    const line = lineOf(node);
    const condition = this.conditionText(node.childForFieldName('condition'), 'True');
    const body = node.childForFieldName('body');
    const innerCtx: ConvertContext = {
      loopDepth: ctx.loopDepth + 1,
      switchDepth: ctx.switchDepth,
    };
    const bodyLocated = body === null ? [] : this.convertEmbedded(body, innerCtx, depth + 1);
    return this.buildLoopBlock('while', condition, bodyLocated, line);
  }

  private convertDoWhile(node: Node, ctx: ConvertContext, depth: number): LocatedBlock {
    this.checkDepth(depth);
    const line = lineOf(node);
    const condition = this.conditionText(node.childForFieldName('condition'), 'True');
    const body = node.childForFieldName('body');
    const innerCtx: ConvertContext = {
      loopDepth: ctx.loopDepth + 1,
      switchDepth: ctx.switchDepth,
    };
    const bodyLocated = body === null ? [] : this.convertEmbedded(body, innerCtx, depth + 1);
    return this.buildLoopBlock('do-while', condition, bodyLocated, line);
  }

  private buildLoopBlock(
    kind: 'for' | 'while' | 'do-while',
    header: string,
    bodyLocated: LocatedBlock[],
    line: number,
  ): LocatedBlock {
    const body = bodyLocated.map((item) => item.block);
    if (sequenceTerminates(body) && !containsContinue(body)) {
      this.warnLine(
        line,
        'Тело цикла всегда завершается переходом, поэтому цикл заменён ветвлением.',
      );
      const ifBlock: IfBlock = {
        id: this.nextBlockId(),
        kind: 'if',
        cond: kind === 'do-while' ? 'True' : nonEmpty(header, 'True'),
        then: stripBreaksInBlocks(body),
      };
      return { block: ifBlock, line };
    }
    const block: Block =
      kind === 'for'
        ? {
            id: this.nextBlockId(),
            kind: 'for',
            header: nonEmpty(header, 'for'),
            body,
          }
        : kind === 'while'
          ? {
              id: this.nextBlockId(),
              kind: 'while',
              cond: nonEmpty(header, 'True'),
              body,
            }
          : {
              id: this.nextBlockId(),
              kind: 'do-while',
              cond: nonEmpty(header, 'True'),
              body,
            };
    return { block, line };
  }

  private convertReturn(node: Node): LocatedBlock {
    const parts: string[] = [];
    for (const child of node.namedChildren) {
      if (child.type === 'comment') continue;
      this.scanUnsupportedExpressions(child);
      const text = textOf(child);
      if (text.length > 0) parts.push(text);
    }
    const block: ReturnBlock = {
      id: this.nextBlockId(),
      kind: 'return',
    };
    const text = parts.join(', ').trim();
    if (text.length > 0) block.text = text;
    return { block, line: lineOf(node) };
  }

  private convertBreak(node: Node, ctx: ConvertContext): LocatedBlock {
    const line = lineOf(node);
    if (ctx.loopDepth > 0 || ctx.switchDepth > 0) {
      const block: Block = { id: this.nextBlockId(), kind: 'break' };
      return { block, line };
    }
    this.warnLine(line, 'Инструкция «break» вне цикла и switch сохранена как процесс.');
    return this.processBlock('break', line, 'break');
  }

  private convertContinue(node: Node, ctx: ConvertContext): LocatedBlock {
    const line = lineOf(node);
    if (ctx.loopDepth > 0) {
      const block: Block = { id: this.nextBlockId(), kind: 'continue' };
      return { block, line };
    }
    this.warnLine(line, 'Инструкция «continue» вне цикла сохранена как процесс.');
    return this.processBlock('continue', line, 'continue');
  }

  private rawCaseBodyExits(bodyNodes: readonly Node[]): boolean {
    for (let index = bodyNodes.length - 1; index >= 0; index--) {
      const node = bodyNodes[index]!;
      if (node.type === 'comment') continue;
      if (node.type === 'attributed_statement') {
        let hasStatement = false;
        for (const child of node.namedChildren) {
          if (
            child.type !== 'attribute_declaration' &&
            child.type !== 'attribute_specifier' &&
            child.type !== 'comment' &&
            !(child.type === 'expression_statement' && textOf(child) === ';')
          ) {
            hasStatement = true;
            break;
          }
        }
        if (!hasStatement) continue;
      }
      if (node.type === 'compound_statement') {
        const inner = node.namedChildren.filter((child) => child.type !== 'comment');
        if (this.rawCaseBodyExits(inner)) return true;
        continue;
      }
      return (
        node.type === 'break_statement' ||
        node.type === 'return_statement' ||
        node.type === 'continue_statement' ||
        node.type === 'goto_statement' ||
        node.type === 'throw_statement' ||
        node.type === 'co_return_statement'
      );
    }
    return false;
  }

  private convertCaseBody(
    bodyNodes: readonly Node[],
    ctx: ConvertContext,
    depth: number,
  ): LocatedBlock[] {
    return this.convertNodeList(bodyNodes, ctx, depth);
  }

  private convertSwitch(node: Node, ctx: ConvertContext, depth: number): LocatedBlock[] {
    this.checkDepth(depth);
    const line = lineOf(node);
    const expression = this.conditionText(node.childForFieldName('condition'), 'switch');
    const body = node.childForFieldName('body') ?? firstCompoundChild(node);
    if (body === null) {
      this.warnNode(node, 'Конструкция «switch» без тела пропущена.');
      return [];
    }

    interface RawCase {
      value: string | null;
      bodyNodes: Node[];
      node: Node;
    }
    const rawCases: RawCase[] = [];
    for (const child of body.namedChildren) {
      if (child.type === 'comment') continue;
      if (child.type !== 'case_statement') {
        this.warnNode(child, 'Оператор внутри switch до первого варианта пропущен.');
        continue;
      }
      const valueNode = child.childForFieldName('value');
      let isDefault = valueNode === null;
      if (!isDefault && valueNode !== null) {
        const firstText = textOf(child)
          .replace(/^case\b/, '')
          .trim();
        if (firstText.startsWith('default')) isDefault = true;
      }
      let value: string | null = null;
      if (!isDefault && valueNode !== null) {
        this.scanUnsupportedExpressions(valueNode);
        value = nonEmpty(textOf(valueNode), 'case');
      }
      const bodyNodes: Node[] = [];
      for (const item of child.namedChildren) {
        if (item.type === 'comment') continue;
        if (valueNode !== null && item.id === valueNode.id) continue;
        bodyNodes.push(item);
      }
      rawCases.push({ value, bodyNodes, node: child });
    }

    if (rawCases.length === 0) {
      this.warnNode(node, 'Конструкция «switch» не содержит вариантов и пропущена.');
      return [];
    }

    const switchCtx: ConvertContext = {
      loopDepth: ctx.loopDepth,
      switchDepth: ctx.switchDepth + 1,
    };

    const converted = rawCases.map((item) => ({
      ...item,
      body: this.convertCaseBody(item.bodyNodes, switchCtx, depth + 1),
    }));

    const defaultEntry = converted.find((item) => item.value === null);
    const defaultIndex = converted.findIndex((item) => item.value === null);
    if (defaultIndex >= 0 && defaultIndex < converted.length - 1) {
      this.warnNode(
        converted[defaultIndex]!.node,
        'Ветка «default» не последняя в switch: порядок ветвей упрощён.',
      );
    }

    const cases: SwitchCase[] = [];
    for (let index = 0; index < converted.length; index++) {
      const item = converted[index]!;
      if (item.value === null) continue;
      const hasNext = index < converted.length - 1;
      const fallsThrough =
        hasNext &&
        !sequenceTerminates(item.body.map((entry) => entry.block)) &&
        !this.rawCaseBodyExits(item.bodyNodes);
      const switchCase: SwitchCase = {
        id: this.nextBlockId(),
        value: nonEmpty(item.value, 'case'),
        body: item.body.map((entry) => entry.block),
      };
      if (fallsThrough) switchCase.fallthrough = true;
      cases.push(switchCase);
    }

    if (cases.length === 0) {
      this.warnNode(node, 'Конструкция «switch» без обычных вариантов развёрнута в тело.');
      return defaultEntry === undefined ? [] : defaultEntry.body;
    }

    const block: SwitchBlock = {
      id: this.nextBlockId(),
      kind: 'switch',
      expr: expression,
      cases,
    };
    if (defaultEntry !== undefined) {
      block.default = defaultEntry.body.map((entry) => entry.block);
    }
    return [{ block, line }];
  }
}

function safeValidate(doc: GostDocument, stage: string): void {
  try {
    const diagnostics = validateDocument(doc).filter(
      (diagnostic) => diagnostic.severity === 'error',
    );
    if (diagnostics.length > 0) {
      throw new Error(
        `Не удалось проверить результат импорта C/C++ (${stage}): ${diagnostics[0]!.message}`,
      );
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith('Не удалось проверить результат импорта C/C++')
    ) {
      throw error;
    }
    throw new Error(`Ошибка ядра при проверке документа .gost (${stage}): ${errorMessage(error)}`);
  }
}

export function convertCFamily(root: Node, language: 'c' | 'cpp'): ImportResult {
  inspectTree(root, language);
  const mapper = new CFamilyMapper(language);
  let doc: GostDocument;
  try {
    doc = mapper.convertDocument(root);
  } catch (error) {
    throw new Error(
      `Не удалось преобразовать tree-sitter дерево ${language === 'c' ? 'C' : 'C++'}: ${errorMessage(error)}`,
    );
  }
  safeValidate(doc, 'модель');

  let text: string;
  try {
    text = print(doc);
  } catch (error) {
    throw new Error(`Ошибка ядра при печати документа .gost: ${errorMessage(error)}`);
  }
  const byteLength = new TextEncoder().encode(text).length;
  if (byteLength > MAX_RESULT_BYTES) {
    throw new Error(
      `Результат импорта C/C++ превышает допустимый размер (${MAX_RESULT_BYTES} байт).`,
    );
  }

  let parsed;
  try {
    parsed = parse(text);
  } catch (error) {
    throw new Error(`Ошибка ядра при разборе результата .gost: ${errorMessage(error)}`);
  }
  const parseErrors = parsed.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  if (parseErrors.length > 0 || parsed.document === undefined) {
    const first = parseErrors[0];
    const where = first?.line === undefined ? '' : ` (строка ${first.line})`;
    throw new Error(
      `Не удалось проверить результат импорта C/C++${where}: ${first?.message ?? 'неизвестная ошибка'}`,
    );
  }
  safeValidate(parsed.document, 'канонический DSL');

  const warnings = [...mapper.warnings].sort((left, right) => left.line - right.line);
  return { text, warnings };
}
