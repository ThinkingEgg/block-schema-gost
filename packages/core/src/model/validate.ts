import type {
  Block,
  Diagnostic,
  DocumentSettings,
  DoWhileBlock,
  ForBlock,
  GostDocument,
  SwitchBlock,
  WhileBlock,
} from './types';

interface Context {
  inLoop: boolean; // внутри цикла (ближайший объемлющий цикл существует)
  inBreakable: boolean; // внутри цикла или switch
}

const ROOT_CONTEXT: Context = { inLoop: false, inBreakable: false };
const LOOP_CONTEXT: Context = { inLoop: true, inBreakable: true };

/**
 * Семантическая проверка модели. Возвращает диагностики уровня error.
 * Синтаксис здесь не проверяется: модель считается корректной по форме.
 */
export function validateDocument(doc: GostDocument): Diagnostic[] {
  const out: Diagnostic[] = [];
  checkDuplicateIds(doc, out);
  for (const scheme of doc.schemes) {
    checkSequence(scheme.body, ROOT_CONTEXT, doc.settings, out);
  }
  return out;
}

function error(code: string, message: string, blockId: string): Diagnostic {
  return { severity: 'error', code, message, blockId };
}

/** Идентификаторы схем, блоков и вариантов switch — одно пространство имён в документе. */
function checkDuplicateIds(doc: GostDocument, out: Diagnostic[]): void {
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) {
      out.push(error('MODEL-DUPLICATE-ID', `идентификатор «${id}» повторяется в документе`, id));
    }
    seen.add(id);
  };
  const walk = (blocks: Block[]): void => {
    for (const block of blocks) {
      visit(block.id);
      switch (block.kind) {
        case 'if':
          walk(block.then);
          if (block.else !== undefined) walk(block.else);
          break;
        case 'for':
        case 'while':
        case 'do-while':
          walk(block.body);
          break;
        case 'switch':
          for (const c of block.cases) {
            visit(c.id);
            walk(c.body);
          }
          if (block.default !== undefined) walk(block.default);
          break;
        default:
          break;
      }
    }
  };
  for (const scheme of doc.schemes) {
    visit(scheme.id);
    walk(scheme.body);
  }
}

function checkSequence(
  blocks: Block[],
  ctx: Context,
  settings: DocumentSettings,
  out: Diagnostic[],
): void {
  for (const block of blocks) {
    checkBlock(block, ctx, settings, out);
  }
  for (let i = 0; i < blocks.length - 1; i++) {
    if (terminates(blocks[i]!)) {
      out.push(
        error(
          'MODEL-UNREACHABLE',
          'блок недостижим: предыдущий блок в этой последовательности завершает её',
          blocks[i + 1]!.id,
        ),
      );
      break;
    }
  }
}

function checkBlock(
  block: Block,
  ctx: Context,
  settings: DocumentSettings,
  out: Diagnostic[],
): void {
  if (block.comment !== undefined && !commentSupported(block, settings)) {
    out.push(
      error(
        'MODEL-COMMENT-UNSUPPORTED',
        'комментарий не поддерживается для этого блока: допустим у процесса, ввода, вывода, вызова и вернуть с текстом',
        block.id,
      ),
    );
  }

  switch (block.kind) {
    case 'process':
    case 'input':
    case 'output':
    case 'call':
      checkText(block.text, 'текст', block.id, out);
      return;
    case 'return':
      if (block.text !== undefined) checkText(block.text, 'текст', block.id, out);
      return;
    case 'break':
      if (!ctx.inBreakable) {
        out.push(
          error(
            'MODEL-JUMP-OUTSIDE',
            '«прервать» допустимо только внутри цикла или выбор',
            block.id,
          ),
        );
      }
      return;
    case 'continue':
      if (!ctx.inLoop) {
        out.push(
          error('MODEL-JUMP-OUTSIDE', '«продолжить» допустимо только внутри цикла', block.id),
        );
      }
      return;
    case 'if':
      checkText(block.cond, 'условие', block.id, out);
      checkSequence(block.then, ctx, settings, out);
      if (block.else !== undefined) checkSequence(block.else, ctx, settings, out);
      return;
    case 'for':
      checkText(block.header, 'заголовок цикла', block.id, out);
      checkSequence(block.body, LOOP_CONTEXT, settings, out);
      checkLoopRepeats(block, out);
      return;
    case 'while':
    case 'do-while':
      checkText(block.cond, 'условие', block.id, out);
      checkSequence(block.body, LOOP_CONTEXT, settings, out);
      checkLoopRepeats(block, out);
      return;
    case 'switch': {
      checkText(block.expr, 'выражение', block.id, out);
      const switchCtx: Context = { inLoop: ctx.inLoop, inBreakable: true };
      for (const c of block.cases) {
        checkText(c.value, 'значение варианта', c.id, out);
        checkSequence(c.body, switchCtx, settings, out);
      }
      if (block.default !== undefined) checkSequence(block.default, switchCtx, settings, out);
      return;
    }
  }
}

/**
 * Тело цикла всегда завершается переходом и не содержит «продолжить» этого цикла:
 * цикл никогда не повторяется, условие (do-while) или нижняя граница недостижимы.
 */
function checkLoopRepeats(loop: ForBlock | WhileBlock | DoWhileBlock, out: Diagnostic[]): void {
  if (!sequenceTerminates(loop.body) || containsContinue(loop.body)) return;
  out.push(
    error(
      'MODEL-LOOP-NO-REPEAT',
      'тело цикла всегда завершается переходом и не содержит «продолжить»: цикл никогда не повторяется',
      loop.id,
    ),
  );
}

/** Есть ли continue, относящийся к объемлющему циклу: поиск в if и switch, но не во вложенных циклах. */
function containsContinue(blocks: Block[]): boolean {
  return blocks.some((b) => {
    switch (b.kind) {
      case 'continue':
        return true;
      case 'if':
        return containsContinue(b.then) || (b.else !== undefined && containsContinue(b.else));
      case 'switch':
        return (
          b.cases.some((c) => containsContinue(c.body)) ||
          (b.default !== undefined && containsContinue(b.default))
        );
      default:
        return false;
    }
  });
}

function checkText(text: string, label: string, blockId: string, out: Diagnostic[]): void {
  if (text === '') {
    out.push(error('MODEL-EMPTY-TEXT', `${label} не может быть пустым`, blockId));
  }
}

function commentSupported(block: Block, settings: DocumentSettings): boolean {
  switch (block.kind) {
    case 'process':
    case 'input':
    case 'output':
    case 'call':
      return true;
    case 'return':
      // return рисуется символом, только если у него есть текст или режим терминатора
      return block.text !== undefined || settings.returnStyle === 'terminator';
    default:
      return false;
  }
}

/** Блок завершает последовательность: управление не доходит до следующего блока. */
export function terminates(block: Block): boolean {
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

export function sequenceTerminates(blocks: Block[]): boolean {
  return blocks.length > 0 && terminates(blocks[blocks.length - 1]!);
}

/**
 * switch завершающий: есть default; ни в одной колонке нет break, относящегося к этому switch;
 * каждая колонка либо завершающая, либо с fallthrough (управление перейдёт в следующую колонку,
 * которая проверяется сама). У default fallthrough не бывает.
 */
function switchTerminates(block: SwitchBlock): boolean {
  if (block.default === undefined) return false;
  const columns = [
    ...block.cases.map((c) => ({ body: c.body, fallthrough: c.fallthrough === true })),
    { body: block.default, fallthrough: false },
  ];
  if (columns.some((column) => breaksOutOfSwitch(column.body))) return false;
  return columns.every((column) => column.fallthrough || sequenceTerminates(column.body));
}

/** Есть ли break, относящийся к объемлющему switch (не вложенному в цикл или switch). */
function breaksOutOfSwitch(blocks: Block[]): boolean {
  return blocks.some((b) => {
    switch (b.kind) {
      case 'break':
        return true;
      case 'if':
        return breaksOutOfSwitch(b.then) || (b.else !== undefined && breaksOutOfSwitch(b.else));
      default:
        return false;
    }
  });
}
