import type { Block, DocumentSettings, IfBlock, Scheme } from '../model/types';
import { blockSymbolText, loopLimitTexts } from '../text/display';
import { toMath } from '../text/notation';
import type { Ctx, Frame } from './frame';
import { attachComment, placeSymbol, symbolFrame } from './symbols';
import { directStub, jumpFrame } from './jumps';
import { sequence } from './sequence';
import { ifFrame } from './if';
import { forFrame, decisionFrame } from './loops';
import { loopLimitFrame } from './loop-limit';
import { switchFrame } from './switch';
import { vertexIfFrame, type VertexJump } from './vertex';
import type { SlotOwner } from './sequence';
import { endReachable, newOwner, type LoopSlots } from './slots';

/**
 * Окружение разбора блоков: настройки, схема, посадочные места ближайшего цикла/switch и признаки,
 * может ли переход этого вида идти прямой линией (раздел 7.7).
 */
export interface Env {
  settings: DocumentSettings;
  scheme: Scheme;
  breakSite: string | undefined;
  contSite: string | undefined;
  breakDirect: boolean; // break ближайшего цикла/switch может идти прямой линией
  contDirect: boolean; // continue ближайшего цикла может идти прямой линией
}

const SYMBOL_KIND = {
  process: 'process',
  input: 'data',
  output: 'data',
  call: 'predefined',
} as const;

/** Последовательность блоков как фрейм (раздел 7.2). */
export function composeBlocks(ctx: Ctx, env: Env, blocks: Block[], owner: SlotOwner): Frame {
  return sequence(
    ctx,
    blocks.map((block) => blockFrame(ctx, env, block)),
    owner,
  );
}

/** Фрейм одного блока (раздел 7.2–7.7). Порядок вызовов — порядок обхода модели. */
export function blockFrame(ctx: Ctx, env: Env, block: Block): Frame {
  const { settings, scheme } = env;
  switch (block.kind) {
    case 'process':
    case 'input':
    case 'output':
    case 'call': {
      const text = blockSymbolText(block, settings, scheme) ?? '';
      const sym = placeSymbol(ctx, `sym-${block.id}`, SYMBOL_KIND[block.kind], block.id, text, 0);
      const f = symbolFrame(sym);
      if (block.comment !== undefined) attachComment(ctx, f, block.id, block.comment, sym);
      return f;
    }
    case 'return':
      return returnFrame(ctx, env, block);
    case 'break':
    case 'continue':
      return jumpBlock(ctx, env, block);
    case 'if': {
      const text = blockSymbolText(block, settings, scheme) ?? '';
      const vertex = vertexOf(ctx, env, block);
      if (vertex !== null) return vertexIfFrame(ctx, block, text, vertex);
      return ifFrame(ctx, block, text, (bs, owner) => composeBlocks(ctx, env, bs, owner));
    }
    case 'for':
    case 'while':
    case 'do-while':
      return loopBlock(ctx, env, block);
    case 'switch': {
      const exprText = blockSymbolText(block, settings, scheme) ?? '';
      const inner: Env = { ...env, breakSite: `switch:${block.id}:break`, breakDirect: false };
      return switchFrame(
        ctx,
        block,
        exprText,
        (value) => (settings.notation === 'math' ? toMath(value, settings.language) : value),
        (bs, owner) => composeBlocks(ctx, inner, bs, owner),
      );
    }
  }
}

function requireSite(site: string | undefined, id: string): string {
  if (site === undefined) throw new Error(`переход «${id}» вне цикла или switch`);
  return site;
}

/** Переход пойдёт прямой линией: вид перехода это допускает и он не помечен итерациями. */
function isDirect(ctx: Ctx, env: Env, id: string, kind: 'break' | 'continue' | 'return'): boolean {
  if (ctx.marks.has(id)) return false;
  if (kind === 'break') return env.breakDirect;
  if (kind === 'continue') return env.contDirect;
  return env.settings.returnStyle === 'line';
}

/** Переход без символа: прямая линия (фрейм-отрезок) или пара соединителей. */
function jumpBlock(
  ctx: Ctx,
  env: Env,
  block: Extract<Block, { kind: 'break' | 'continue' }>,
): Frame {
  const site =
    block.kind === 'break'
      ? requireSite(env.breakSite, block.id)
      : requireSite(env.contSite, block.id);
  return isDirect(ctx, env, block.id, block.kind)
    ? directStub(ctx, block.id, site)
    : jumpFrame(ctx, block.id, site);
}

/**
 * Единственный переход в «да» без else (раздел 7.3, последняя строка таблицы): break/return — вправо,
 * continue — влево. Возвращает null, если ветвление раскладывается по общим правилам.
 */
function vertexOf(ctx: Ctx, env: Env, block: IfBlock): VertexJump | null {
  if (block.else !== undefined || block.invert === true || block.then.length !== 1) return null;
  const j = block.then[0];
  if (j.comment !== undefined || j.pageBreak === true) return null;
  switch (j.kind) {
    case 'break':
      return {
        jumpId: j.id,
        owner: newOwner(ctx, block.id, 'then'),
        side: 'right',
        site: requireSite(env.breakSite, j.id),
        direct: isDirect(ctx, env, j.id, 'break'),
      };
    case 'continue':
      return {
        jumpId: j.id,
        owner: newOwner(ctx, block.id, 'then'),
        side: 'left',
        site: requireSite(env.contSite, j.id),
        direct: isDirect(ctx, env, j.id, 'continue'),
      };
    case 'return':
      if (env.settings.returnStyle !== 'line' || j.text !== undefined) return null;
      return {
        jumpId: j.id,
        owner: newOwner(ctx, block.id, 'then'),
        side: 'right',
        site: 'return',
        direct: isDirect(ctx, env, j.id, 'return'),
      };
    default:
      return null;
  }
}

/**
 * `return` (раздел 7.7). В режиме `terminator` — терминатор без соединителей. В режиме `line` —
 * символ «Возврат text» (если есть текст) и переход к «Концу»: прямой линией или парой соединителей.
 */
function returnFrame(ctx: Ctx, env: Env, block: Extract<Block, { kind: 'return' }>): Frame {
  const { settings, scheme } = env;
  if (settings.returnStyle === 'terminator') {
    const text = blockSymbolText(block, settings, scheme) ?? '';
    const sym = placeSymbol(ctx, `sym-${block.id}`, 'terminator', block.id, text, 0);
    const f = symbolFrame(sym);
    f.hasExit = false;
    if (block.comment !== undefined) attachComment(ctx, f, block.id, block.comment, sym);
    return f;
  }
  const direct = isDirect(ctx, env, block.id, 'return');
  if (block.text === undefined) {
    return direct ? directStub(ctx, block.id, 'return') : jumpFrame(ctx, block.id, 'return');
  }
  const text = blockSymbolText(block, settings, scheme) ?? '';
  const sym = placeSymbol(ctx, `sym-${block.id}`, 'process', block.id, text, 0);
  const f = symbolFrame(sym);
  if (block.comment !== undefined) attachComment(ctx, f, block.id, block.comment, sym);
  if (direct) {
    // Прямой маршрут выходит из нижней точки подключения «Возврата» одной линией (раздел 7.7):
    // вертикальный отрезок vGap/2 и далее горизонталь к полосе строятся в посадочном фрейме.
    f.height = sym.h + ctx.p.vGap / 2;
    f.hasExit = false;
    f.pending.push({
      n: 0,
      site: 'return',
      route: {
        jumpId: block.id,
        owner: `sym-${block.id}`,
        pts: [
          { x: 0, y: sym.h },
          { x: 0, y: sym.h + ctx.p.vGap / 2 },
        ],
        startKind: 'symbol',
      },
    });
    return f;
  }
  return sequence(ctx, [f, jumpFrame(ctx, block.id, 'return')]);
}

/** Циклы: классический стиль или стиль «Граница цикла» (раздел 7.4, 7.5). */
function loopBlock(
  ctx: Ctx,
  env: Env,
  block: Extract<Block, { kind: 'for' | 'while' | 'do-while' }>,
): Frame {
  const { settings, scheme } = env;
  const n = ctx.nextLoop++;
  // Прямые линии пока только у классических for/while: break — в выход, continue — в возврат (7.7).
  const classicDirect = settings.loops === 'classic' && block.kind !== 'do-while';
  const inner: Env = {
    ...env,
    breakSite: `loop:${block.id}:break`,
    contSite: `loop:${block.id}:continue`,
    breakDirect: true,
    contDirect: classicDirect,
  };
  // Завершающий continue верхнего уровня тела — пустая операция (раздел 7.7): тело кончается нормально.
  const last = block.body[block.body.length - 1];
  const bodyBlocks =
    last !== undefined && last.kind === 'continue' ? block.body.slice(0, -1) : block.body;
  // Контейнер тела открывается до его содержимого (порядок обхода); dropped — завершающий continue не рисуется.
  const owner = newOwner(ctx, block.id, 'body');
  const slots: LoopSlots = {
    owner,
    n: block.body.length,
    dropped: bodyBlocks.length !== block.body.length,
    endOk: endReachable(block.body),
  };
  const body = composeBlocks(ctx, inner, bodyBlocks, owner);
  if (settings.loops === 'loop-limit') {
    return loopLimitFrame(ctx, block, loopLimitTexts(block, n, settings), body, slots);
  }
  const text = blockSymbolText(block, settings, scheme) ?? '';
  switch (block.kind) {
    case 'for':
      return forFrame(ctx, block, text, body, slots);
    case 'while':
      return decisionFrame(ctx, 'pre', block, text, body, slots);
    case 'do-while':
      return decisionFrame(ctx, 'post', block, text, body, slots);
  }
}
