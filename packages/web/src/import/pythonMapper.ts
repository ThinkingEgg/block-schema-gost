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
/** Предел числа узлов дерева tree-sitter (защита от огромных деревьев). */
const MAX_TREE_NODES = 200_000;
/** Предел вложенности конструкций (защита от глубокой рекурсии). */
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
  lambda: 'lambda',
  conditional_expression: 'тернарный оператор',
  generator_expression: 'генераторное выражение',
  list_comprehension: 'списочное включение (генератор)',
  set_comprehension: 'множественное включение (генератор)',
  dictionary_comprehension: 'словарное включение (генератор)',
  yield: 'yield',
  await: 'await',
};

const INPUT_WRAPPERS: ReadonlySet<string> = new Set([
  'int',
  'float',
  'str',
  'bool',
  'list',
  'tuple',
  'set',
]);
const INPUT_METHODS: ReadonlySet<string> = new Set([
  'split',
  'strip',
  'rstrip',
  'lstrip',
  'splitlines',
]);

function lineOf(node: Node): number {
  return node.startPosition.row + 1;
}

function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

function textOf(node: Node | null | undefined): string {
  return node === null || node === undefined ? '' : normalizeText(node.text).trim();
}

function nonEmpty(text: string, fallback: string): string {
  const trimmed = normalizeText(text).trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function firstBlockChild(node: Node): Node | null {
  for (const child of node.namedChildren) {
    if (child.type === 'block') return child;
  }
  return null;
}

function bodyBlock(node: Node, field = 'body'): Node | null {
  return node.childForFieldName(field) ?? firstBlockChild(node);
}

function hasAsyncToken(node: Node): boolean {
  for (let index = 0; index < node.childCount; index++) {
    if (node.child(index)?.type === 'async') return true;
  }
  return false;
}

function stripOuterParens(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isMainGuard(node: Node): boolean {
  if (node.type !== 'if_statement') return false;
  const condition = node.childForFieldName('condition');
  const text = condition === null ? '' : condition.text.replace(/\s+/g, ' ').trim();
  return /^\(?\s*__name__\s*==\s*(['"])__main__\1\s*\)?$/.test(text);
}

function isMainFunction(scheme: Scheme): boolean {
  return scheme.kind === 'function' && /^main\s*\(/.test(scheme.name);
}

function isMainAlgorithm(scheme: Scheme): boolean {
  return scheme.kind === 'algorithm' && scheme.name === 'main';
}

function orderSchemes(schemes: Scheme[]): Scheme[] {
  const mainAlgorithm = schemes.find(isMainAlgorithm);
  const mainFunction = schemes.find(isMainFunction);
  const rest = schemes.filter((scheme) => scheme !== mainAlgorithm && scheme !== mainFunction);
  return [
    ...(mainAlgorithm === undefined ? [] : [mainAlgorithm]),
    ...(mainFunction === undefined ? [] : [mainFunction]),
    ...rest,
  ];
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

function unsupportedStatementLabel(type: string): string {
  switch (type) {
    case 'import_statement':
      return 'import';
    case 'import_from_statement':
      return 'from import';
    case 'future_import_statement':
      return 'from __future__ import';
    case 'raise_statement':
      return 'raise';
    case 'assert_statement':
      return 'assert';
    case 'delete_statement':
      return 'del';
    case 'global_statement':
      return 'global';
    case 'nonlocal_statement':
      return 'nonlocal';
    case 'exec_statement':
      return 'exec';
    case 'type_alias_statement':
      return 'type';
    default:
      return type;
  }
}

/**
 * Проверяет дерево до преобразования: синтаксические ошибки, глубина и число узлов.
 * Обход итеративный (TreeCursor), без рекурсии по дереву.
 */
function inspectTree(root: Node): void {
  const cursor = root.walk();
  let count = 0;
  try {
    for (;;) {
      const node = cursor.currentNode;
      count++;
      if (count > MAX_TREE_NODES) {
        throw new Error(`Слишком большое дерево разбора Python (более ${MAX_TREE_NODES} узлов).`);
      }
      if (cursor.currentDepth > MAX_DEPTH) {
        throw new Error(
          `Слишком глубокая вложенность конструкций Python (более ${MAX_DEPTH} уровней).`,
        );
      }
      if (node.isError || node.isMissing || node.type === 'ERROR') {
        const pos = node.startPosition;
        const line = pos.row + 1;
        const column = pos.column + 1;
        if (node.isMissing) {
          throw new Error(
            `Синтаксическая ошибка Python в строке ${line}, столбец ${column}: пропущен обязательный элемент.`,
          );
        }
        const snippet = node.text.trim().replace(/\s+/g, ' ').slice(0, 40);
        const detail = snippet.length > 0 ? `: неожиданный фрагмент «${snippet}»` : '';
        throw new Error(
          `Синтаксическая ошибка Python в строке ${line}, столбец ${column}${detail}.`,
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
      throw new Error('Синтаксическая ошибка Python.');
    }
  } finally {
    cursor.delete();
  }
}

class PythonMapper {
  readonly warnings: ImportWarning[] = [];
  private readonly knownFunctions = new Set<string>();
  private blockCounter = 0;
  private schemeCounter = 0;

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
        `Слишком глубокая вложенность конструкций Python (более ${MAX_DEPTH} уровней).`,
      );
    }
  }

  private process(text: string, line: number, fallback = '...'): LocatedBlock {
    const block: Block = {
      id: this.nextBlockId(),
      kind: 'process',
      text: nonEmpty(text, fallback),
    };
    return { block, line };
  }

  private input(text: string, line: number): LocatedBlock {
    const block: Block = {
      id: this.nextBlockId(),
      kind: 'input',
      text: nonEmpty(text, 'input()'),
    };
    return { block, line };
  }

  private output(text: string, line: number): LocatedBlock {
    const block: Block = {
      id: this.nextBlockId(),
      kind: 'output',
      text: nonEmpty(text, 'print()'),
    };
    return { block, line };
  }

  private call(text: string, line: number): LocatedBlock {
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

  private expressionText(node: Node | null, fallback: string): string {
    if (node === null) return fallback;
    this.scanUnsupportedExpressions(node);
    return nonEmpty(node.text, fallback);
  }

  convertDocument(root: Node): GostDocument {
    this.collectKnownFunctions(root);
    const children = root.namedChildren;
    const schemes: Scheme[] = [];
    let mainLocated: LocatedBlock[] = [];

    for (const child of children) {
      if (child.type === 'comment') continue;
      if (child.type === 'function_definition') {
        schemes.push(this.convertFunction(child, 1));
        continue;
      }
      if (child.type === 'decorated_definition') {
        this.warnDecorators(child);
        const definition = child.childForFieldName('definition');
        if (definition?.type === 'function_definition') {
          schemes.push(this.convertFunction(definition, 1));
        } else if (definition !== null) {
          mainLocated.push(...this.convertStatement(definition, ROOT_CONTEXT, 1));
        }
        continue;
      }
      if (
        child.type === 'if_statement' &&
        isMainGuard(child) &&
        child.childForFieldName('alternative') === null
      ) {
        const consequence = bodyBlock(child, 'consequence');
        if (consequence !== null) {
          mainLocated.push(...this.convertSequence(consequence, ROOT_CONTEXT, 2));
        }
        continue;
      }
      if (child.type === 'pass_statement') continue;
      mainLocated.push(...this.convertStatement(child, ROOT_CONTEXT, 1));
    }

    mainLocated = this.sanitizeSequence(mainLocated);
    if (mainLocated.length > 0 || schemes.length === 0) {
      schemes.push({
        id: this.nextSchemeId(),
        kind: 'algorithm',
        name: 'main',
        body: mainLocated.map((item) => item.block),
      });
    }

    return {
      settings: { ...DEFAULT_SETTINGS },
      schemes: orderSchemes(schemes),
    };
  }

  private collectKnownFunctions(root: Node): void {
    for (const child of root.namedChildren) {
      if (child.type === 'comment') continue;
      let definition: Node | null = null;
      if (child.type === 'function_definition') definition = child;
      else if (child.type === 'decorated_definition') {
        const inner = child.childForFieldName('definition');
        if (inner?.type === 'function_definition') definition = inner;
      }
      if (definition === null) continue;
      const name = textOf(definition.childForFieldName('name'));
      if (name.length > 0) this.knownFunctions.add(name);
    }
  }

  private warnDecorators(node: Node): void {
    for (const child of node.namedChildren) {
      if (child.type === 'decorator') {
        this.warnNode(child, 'Декоратор не поддерживается и пропущен.');
      }
    }
  }

  private convertFunction(node: Node, depth: number): Scheme {
    this.checkDepth(depth);
    if (hasAsyncToken(node)) {
      this.warnNode(node, 'Асинхронная функция импортирована как обычная.');
    }
    const name = nonEmpty(textOf(node.childForFieldName('name')), 'function');
    const parametersNode = node.childForFieldName('parameters');
    const parameters = parametersNode === null ? '()' : nonEmpty(parametersNode.text, '()');
    const bodyNode = bodyBlock(node);
    const body =
      bodyNode === null
        ? []
        : this.convertSequence(bodyNode, ROOT_CONTEXT, depth + 1).map((item) => item.block);
    return {
      id: this.nextSchemeId(),
      kind: 'function',
      name: nonEmpty(`${name}${parameters}`, name),
      body,
    };
  }

  private convertSequence(blockNode: Node, ctx: ConvertContext, depth: number): LocatedBlock[] {
    this.checkDepth(depth);
    const located: LocatedBlock[] = [];
    for (const child of blockNode.namedChildren) {
      if (child.type === 'comment') continue;
      located.push(...this.convertStatement(child, ctx, depth));
    }
    return this.sanitizeSequence(located);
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
        return [];
      case 'pass_statement':
        return [];
      case 'expression_statement':
        return this.convertExpressionStatement(node, ctx, depth);
      case 'if_statement':
        return [this.convertIf(node, ctx, depth)];
      case 'for_statement':
      case 'while_statement':
        return this.convertLoop(node, ctx, depth);
      case 'return_statement':
        return [this.convertReturn(node)];
      case 'break_statement':
        return [this.convertBreak(node, ctx)];
      case 'continue_statement':
        return [this.convertContinue(node, ctx)];
      case 'print_statement':
        return [this.convertPrintStatement(node)];
      case 'decorated_definition': {
        this.warnDecorators(node);
        const definition = node.childForFieldName('definition');
        return definition === null ? [] : this.convertStatement(definition, ctx, depth);
      }
      case 'function_definition':
        this.warnNode(node, 'Вложенная функция не поддерживается и сохранена как процесс.');
        return [this.process(node.text, lineOf(node), 'def')];
      case 'class_definition':
        this.warnNode(node, 'Конструкция «class» не поддерживается и сохранена как процесс.');
        return [this.process(node.text, lineOf(node), 'class')];
      case 'try_statement': {
        this.warnNode(
          node,
          'Конструкция «try» упрощена: тело развёрнуто, обработка исключений пропущена.',
        );
        const body = bodyBlock(node);
        return body === null ? [] : this.convertSequence(body, ctx, depth + 1);
      }
      case 'with_statement': {
        const isAsync = hasAsyncToken(node);
        this.warnNode(
          node,
          `Конструкция «${isAsync ? 'async with' : 'with'}» упрощена: тело развёрнуто.`,
        );
        const body = bodyBlock(node);
        return body === null ? [] : this.convertSequence(body, ctx, depth + 1);
      }
      case 'match_statement':
        return this.convertMatch(node, ctx, depth);
      case 'raise_statement':
      case 'assert_statement':
      case 'delete_statement':
      case 'global_statement':
      case 'nonlocal_statement':
      case 'import_statement':
      case 'import_from_statement':
      case 'future_import_statement':
      case 'exec_statement':
      case 'type_alias_statement': {
        const label = unsupportedStatementLabel(node.type);
        this.warnNode(node, `Конструкция «${label}» не поддерживается и сохранена как процесс.`);
        return [this.process(node.text, lineOf(node), label)];
      }
      default: {
        const label = unsupportedStatementLabel(node.type);
        this.warnNode(node, `Конструкция «${label}» не поддерживается и сохранена как процесс.`);
        return [this.process(node.text, lineOf(node), label)];
      }
    }
  }

  private convertExpressionStatement(
    node: Node,
    _ctx: ConvertContext,
    _depth: number,
  ): LocatedBlock[] {
    let expression: Node | null = null;
    for (const child of node.namedChildren) {
      if (child.type !== 'comment') {
        expression = child;
        break;
      }
    }
    if (expression === null) return [];

    if (expression.type === 'string' || expression.type === 'concatenated_string') {
      // Строка-документация или выражение без эффекта.
      return [];
    }

    if (expression.type === 'assignment') {
      this.scanUnsupportedExpressions(expression);
      const left = expression.childForFieldName('left');
      const right = expression.childForFieldName('right');
      if (left !== null && right !== null && this.isInputValue(right)) {
        return [this.input(textOf(left), lineOf(node))];
      }
      return [this.process(expression.text, lineOf(node))];
    }

    if (expression.type === 'augmented_assignment') {
      this.scanUnsupportedExpressions(expression);
      return [this.process(expression.text, lineOf(node))];
    }

    if (expression.type === 'call') {
      this.scanUnsupportedExpressions(expression);
      const fn = expression.childForFieldName('function');
      const args = expression.childForFieldName('arguments');
      const fnName = fn !== null && fn.type === 'identifier' ? textOf(fn) : '';
      if (fnName === 'print') {
        const inner = args === null ? '' : stripOuterParens(args.text);
        return [this.output(nonEmpty(inner, 'print()'), lineOf(node))];
      }
      if (fnName === 'input') {
        return [this.input(nonEmpty(expression.text, 'input()'), lineOf(node))];
      }
      if (fnName.length > 0 && this.knownFunctions.has(fnName)) {
        return [this.call(expression.text, lineOf(node))];
      }
      return [this.process(expression.text, lineOf(node))];
    }

    this.scanUnsupportedExpressions(expression);
    return [this.process(expression.text, lineOf(node))];
  }

  private isInputValue(node: Node): boolean {
    switch (node.type) {
      case 'parenthesized_expression': {
        for (const child of node.namedChildren) {
          if (child.type !== 'comment') return this.isInputValue(child);
        }
        return false;
      }
      case 'call': {
        const fn = node.childForFieldName('function');
        if (fn === null) return false;
        if (fn.type === 'identifier') {
          const name = textOf(fn);
          if (name === 'input') return true;
          if (INPUT_WRAPPERS.has(name)) {
            const args = node.childForFieldName('arguments');
            if (args === null) return false;
            return args.namedChildren.some(
              (argument) => argument.type !== 'comment' && this.isInputValue(argument),
            );
          }
          if (name === 'map') {
            const args = node.childForFieldName('arguments');
            if (args === null) return false;
            return args.namedChildren.some(
              (argument) => argument.type !== 'comment' && this.isInputValue(argument),
            );
          }
          return false;
        }
        if (fn.type === 'attribute') {
          const attr = textOf(fn.childForFieldName('attribute'));
          const object = fn.childForFieldName('object');
          if (object === null) return false;
          if (INPUT_METHODS.has(attr)) return this.isInputValue(object);
          if (attr === 'readline' || attr === 'read' || attr === 'readlines') {
            return object.text.replace(/\s+/g, '').endsWith('stdin');
          }
        }
        return false;
      }
      default:
        return false;
    }
  }

  private convertPrintStatement(node: Node): LocatedBlock {
    const text = node.text
      .trim()
      .replace(/^print\b/, '')
      .trim();
    return this.output(nonEmpty(text, 'print'), lineOf(node));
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
    if (ctx.loopDepth > 0) {
      const block: Block = { id: this.nextBlockId(), kind: 'break' };
      return { block, line };
    }
    this.warnLine(line, 'Инструкция «break» вне цикла сохранена как процесс.');
    return this.process('break', line, 'break');
  }

  private convertContinue(node: Node, ctx: ConvertContext): LocatedBlock {
    const line = lineOf(node);
    if (ctx.loopDepth > 0) {
      const block: Block = { id: this.nextBlockId(), kind: 'continue' };
      return { block, line };
    }
    this.warnLine(line, 'Инструкция «continue» вне цикла сохранена как процесс.');
    return this.process('continue', line, 'continue');
  }

  private convertIf(node: Node, ctx: ConvertContext, depth: number): LocatedBlock {
    this.checkDepth(depth);
    const line = lineOf(node);
    const rootCondition = this.expressionText(node.childForFieldName('condition'), 'True');
    const thenNode = bodyBlock(node, 'consequence');
    const thenBody =
      thenNode === null
        ? []
        : this.convertSequence(thenNode, ctx, depth + 1).map((item) => item.block);

    const elifs: Array<{ cond: string; body: Block[] }> = [];
    let elseBody: Block[] | undefined;
    let alternative = node.childForFieldName('alternative');
    while (alternative !== null) {
      if (alternative.type === 'elif_clause') {
        this.checkDepth(depth + elifs.length + 1);
        const cond = this.expressionText(alternative.childForFieldName('condition'), 'True');
        const bodyNode = bodyBlock(alternative, 'consequence');
        const body =
          bodyNode === null
            ? []
            : this.convertSequence(bodyNode, ctx, depth + 1).map((item) => item.block);
        elifs.push({ cond, body });
        alternative = alternative.childForFieldName('alternative');
      } else if (alternative.type === 'else_clause') {
        const bodyNode = bodyBlock(alternative);
        elseBody =
          bodyNode === null
            ? []
            : this.convertSequence(bodyNode, ctx, depth + 1).map((item) => item.block);
        alternative = null;
      } else if (alternative.type === 'block') {
        elseBody = this.convertSequence(alternative, ctx, depth + 1).map((item) => item.block);
        alternative = null;
      } else {
        const extra = this.convertStatement(alternative, ctx, depth);
        elseBody = [...(elseBody ?? []), ...extra.map((item) => item.block)];
        alternative = null;
      }
    }

    let nested: IfBlock | undefined;
    for (let index = elifs.length - 1; index >= 0; index--) {
      const clause = elifs[index]!;
      const block: IfBlock = {
        id: this.nextBlockId(),
        kind: 'if',
        cond: clause.cond,
        then: clause.body,
      };
      if (nested !== undefined) block.else = [nested];
      else if (elseBody !== undefined) block.else = elseBody;
      nested = block;
    }

    const rootBlock: IfBlock = {
      id: this.nextBlockId(),
      kind: 'if',
      cond: rootCondition,
      then: thenBody,
    };
    if (nested !== undefined) rootBlock.else = [nested];
    else if (elseBody !== undefined) rootBlock.else = elseBody;
    return { block: rootBlock, line };
  }

  private convertLoop(node: Node, ctx: ConvertContext, depth: number): LocatedBlock[] {
    this.checkDepth(depth);
    const kind: 'for' | 'while' = node.type === 'for_statement' ? 'for' : 'while';
    const line = lineOf(node);
    if (hasAsyncToken(node)) {
      this.warnNode(node, `Асинхронный цикл ${kind} импортирован как обычный.`);
    }

    let header: string;
    if (kind === 'for') {
      const left = textOf(node.childForFieldName('left'));
      const right = this.expressionText(node.childForFieldName('right'), '');
      if (left.length > 0 && right.length > 0) header = `${left} in ${right}`;
      else header = nonEmpty(node.text.split('\n')[0] ?? '', `for`);
    } else {
      header = this.expressionText(node.childForFieldName('condition'), 'True');
    }

    const bodyNode = bodyBlock(node);
    const innerCtx: ConvertContext = {
      loopDepth: ctx.loopDepth + 1,
      switchDepth: ctx.switchDepth,
    };
    const bodyLocated =
      bodyNode === null ? [] : this.convertSequence(bodyNode, innerCtx, depth + 1);
    const loopLocated = this.buildLoopBlock(kind, header, bodyLocated, line);

    const result: LocatedBlock[] = [loopLocated];
    const alternative = node.childForFieldName('alternative');
    if (alternative !== null) {
      this.warnNode(
        alternative,
        'Ветка «else» цикла не поддерживается: её тело добавлено после цикла.',
      );
      const alternativeBody = bodyBlock(alternative);
      if (alternativeBody !== null) {
        result.push(...this.convertSequence(alternativeBody, ctx, depth + 1));
      }
    }
    return result;
  }

  private buildLoopBlock(
    kind: 'for' | 'while',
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
        cond: nonEmpty(header, 'True'),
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
        : {
            id: this.nextBlockId(),
            kind: 'while',
            cond: nonEmpty(header, 'True'),
            body,
          };
    return { block, line };
  }

  private hasLoopTargetingBreak(node: Node): boolean {
    const stack: Node[] = [...node.namedChildren];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (
        current.type === 'for_statement' ||
        current.type === 'while_statement' ||
        current.type === 'function_definition' ||
        current.type === 'class_definition' ||
        current.type === 'lambda' ||
        current.type === 'decorated_definition'
      ) {
        continue;
      }
      if (current.type === 'break_statement') return true;
      for (const child of current.namedChildren) stack.push(child);
    }
    return false;
  }

  private convertMatch(node: Node, ctx: ConvertContext, depth: number): LocatedBlock[] {
    this.checkDepth(depth);
    const line = lineOf(node);
    const subject = this.expressionText(node.childForFieldName('subject'), 'match');
    const body = node.childForFieldName('body');
    const caseNodes: Node[] = [];
    if (body !== null) {
      for (const child of body.namedChildren) {
        if (child.type === 'case_clause') caseNodes.push(child);
      }
    }
    if (caseNodes.length === 0) {
      this.warnNode(node, 'Конструкция «match» не содержит вариантов и пропущена.');
      return [];
    }

    const parsedCases: Array<{
      value: string;
      isDefault: boolean;
      guardText: string;
      patternText: string;
      bodyNode: Node | null;
    }> = [];

    for (const caseNode of caseNodes) {
      const guardNode = caseNode.childForFieldName('guard');
      let patternNode: Node | null = null;
      for (const child of caseNode.namedChildren) {
        if (child.type === 'comment' || child.type === 'if_clause' || child.type === 'block') {
          continue;
        }
        if (patternNode === null) patternNode = child;
      }
      const patternText = nonEmpty(textOf(patternNode), '_');
      const guardText = guardNode === null ? '' : textOf(guardNode);
      if (guardNode !== null) this.scanUnsupportedExpressions(guardNode);
      const consequence = bodyBlock(caseNode, 'consequence');
      const isDefault = patternText === '_' && guardNode === null;
      const value =
        guardText.length > 0
          ? nonEmpty(`${patternText} ${guardText}`, patternText)
          : nonEmpty(patternText, '_');
      parsedCases.push({ value, isDefault, guardText, patternText, bodyNode: consequence });
    }

    const hasNormalCase = parsedCases.some((item) => !item.isDefault);
    const loopBreak = ctx.loopDepth > 0 && this.hasLoopTargetingBreak(node);

    if (loopBreak) {
      this.warnNode(
        node,
        'Конструкция «match» с «break» внутри цикла развёрнута в ветвления, чтобы «break» относился к циклу.',
      );
      return this.expandMatchAsBranches(subject, parsedCases, ctx, depth, line);
    }

    if (!hasNormalCase) {
      this.warnNode(node, 'Конструкция «match» без обычных вариантов развёрнута в тело.');
      const flattened: LocatedBlock[] = [];
      for (const item of parsedCases) {
        if (item.bodyNode !== null) {
          flattened.push(...this.convertSequence(item.bodyNode, ctx, depth + 1));
        }
      }
      return flattened;
    }

    const switchCtx: ConvertContext = {
      loopDepth: ctx.loopDepth,
      switchDepth: ctx.switchDepth + 1,
    };
    const cases: SwitchCase[] = [];
    let defaultBody: Block[] | undefined;
    for (const item of parsedCases) {
      const body =
        item.bodyNode === null
          ? []
          : this.convertSequence(item.bodyNode, switchCtx, depth + 1).map((entry) => entry.block);
      if (item.isDefault && defaultBody === undefined) {
        defaultBody = body;
      } else {
        cases.push({
          id: this.nextBlockId(),
          value: nonEmpty(item.value, '_'),
          body,
        });
      }
    }
    const block: SwitchBlock = {
      id: this.nextBlockId(),
      kind: 'switch',
      expr: nonEmpty(subject, 'match'),
      cases,
    };
    if (defaultBody !== undefined) block.default = defaultBody;
    return [{ block, line }];
  }

  private expandMatchAsBranches(
    subject: string,
    parsedCases: Array<{
      value: string;
      isDefault: boolean;
      guardText: string;
      patternText: string;
      bodyNode: Node | null;
    }>,
    ctx: ConvertContext,
    depth: number,
    line: number,
  ): LocatedBlock[] {
    const clauses: Array<{ cond: string; body: Block[] }> = [];
    let elseBody: Block[] | undefined;

    for (const item of parsedCases) {
      const body =
        item.bodyNode === null
          ? []
          : this.convertSequence(item.bodyNode, ctx, depth + 1).map((entry) => entry.block);
      if (item.isDefault && elseBody === undefined) {
        elseBody = body;
        continue;
      }
      let condition: string;
      const guardCondition = item.guardText.replace(/^if\s+/, '').trim();
      if (item.patternText === '_' && guardCondition.length > 0) {
        condition = guardCondition;
      } else {
        const equality = `${nonEmpty(subject, 'match')} == ${item.patternText}`;
        condition = guardCondition.length > 0 ? `${equality} and (${guardCondition})` : equality;
      }
      clauses.push({ cond: nonEmpty(condition, 'True'), body });
    }

    if (clauses.length === 0) {
      const flattened: LocatedBlock[] = [];
      if (elseBody !== undefined) {
        for (const block of elseBody) flattened.push({ block, line });
      }
      return flattened;
    }

    const root: IfBlock = {
      id: this.nextBlockId(),
      kind: 'if',
      cond: clauses[0]!.cond,
      then: clauses[0]!.body,
    };
    let tail: IfBlock | undefined;
    for (let index = clauses.length - 1; index >= 1; index--) {
      const clause = clauses[index]!;
      const block: IfBlock = {
        id: this.nextBlockId(),
        kind: 'if',
        cond: clause.cond,
        then: clause.body,
      };
      if (tail !== undefined) block.else = [tail];
      else if (elseBody !== undefined) block.else = elseBody;
      tail = block;
    }
    if (tail !== undefined) root.else = [tail];
    else if (elseBody !== undefined) root.else = elseBody;
    return [{ block: root, line }];
  }
}

export function convertPython(root: Node): ImportResult {
  inspectTree(root);
  const mapper = new PythonMapper();
  const doc = mapper.convertDocument(root);

  const modelErrors = validateDocument(doc).filter((diagnostic) => diagnostic.severity === 'error');
  if (modelErrors.length > 0) {
    throw new Error(`Не удалось построить корректный документ .gost: ${modelErrors[0]!.message}`);
  }

  const text = print(doc);
  const byteLength = new TextEncoder().encode(text).length;
  if (byteLength > MAX_RESULT_BYTES) {
    throw new Error(`Результат импорта превышает допустимый размер (${MAX_RESULT_BYTES} байт).`);
  }

  const parsed = parse(text);
  const parseErrors = parsed.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  if (parseErrors.length > 0 || parsed.document === undefined) {
    const first = parseErrors[0];
    const where = first?.line === undefined ? '' : ` (строка ${first.line})`;
    throw new Error(
      `Не удалось проверить результат импорта${where}: ${first?.message ?? 'неизвестная ошибка'}`,
    );
  }
  const parsedModelErrors = validateDocument(parsed.document).filter(
    (diagnostic) => diagnostic.severity === 'error',
  );
  if (parsedModelErrors.length > 0) {
    throw new Error(`Не удалось проверить результат импорта: ${parsedModelErrors[0]!.message}`);
  }

  const warnings = [...mapper.warnings].sort((left, right) => left.line - right.line);
  return { text, warnings };
}
