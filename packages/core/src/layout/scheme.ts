import type { Scheme } from '../model/types';
import { blockSymbolText, schemeEndText, schemeStartText } from '../text/display';
import type { Ctx, Frame } from './frame';
import { absorb, emptyFrame } from './frame';
import { flow, seg } from './lines';
import { blockFrame, composeBlocks, type Env } from './blocks';
import { landing } from './jumps';
import { laneFromRoutes, takeAll } from './direct';
import { placeSymbol, symbolFrame, attachComment } from './symbols';
import { sequence, type SlotOwner } from './sequence';
import { bodyEnd, bodyEntry, endReachable, newOwner, type LoopSlots } from './slots';

/**
 * Фрейм схемы (раздел 7.2): терминатор «Начало», тело, при необходимости посадочные места переходов
 * «return» и терминатор «Конец». Последний `return` верхнего уровня в режиме `line` — не переход: это
 * процесс «Возврат text» (или ничего, если текста нет) и обычный выход в «Конец». В режиме `terminator`
 * последний `return` сам — терминатор, и «Конец» не рисуется.
 *
 * Прямые `return` (раздел 7.7) сливаются с полосой `xRet` справа от всей схемы: она спускается до уровня
 * над «Концом» и входит влево в ось. Id полосы — `lane:ret`.
 */
export function schemeFrame(ctx: Ctx, env: Env, scheme: Scheme): Frame {
  const { p } = ctx;
  const out = emptyFrame(0, false);
  const startSym = placeSymbol(
    ctx,
    'start',
    'terminator',
    undefined,
    schemeStartText(scheme, env.settings),
    0,
  );
  out.symbols.push(startSym);
  out.left = p.b / 2;
  out.right = p.b / 2;
  const y0 = startSym.h + p.vGap;

  // Тело схемы — контейнер точек вставки (раздел 7.9); последний return без текста не рисуется.
  const owner = newOwner(ctx, scheme.id, 'body');
  const lastBlock = scheme.body[scheme.body.length - 1];
  const sl: LoopSlots = {
    owner,
    n: scheme.body.length,
    dropped:
      env.settings.returnStyle === 'line' &&
      lastBlock?.kind === 'return' &&
      lastBlock.text === undefined,
    endOk: endReachable(scheme.body),
  };
  const body = bodyFrame(ctx, env, scheme, owner);
  out.lines.push(flow(seg({ x: 0, y: startSym.h }, { x: 0, y: y0 }), 'symbol', body.entry));
  bodyEntry(out, sl, 0, startSym.h, y0);
  absorb(out, body, 0, y0);
  out.left = Math.max(out.left, body.left);
  out.right = Math.max(out.right, body.right);
  const bodyBottom = y0 + body.height;

  const returns = takeAll(out, 'return');
  const retNs = returns.ns;
  const retRoutes = returns.routes;
  const hasReturns = retNs.length + retRoutes.length > 0;
  if (!body.hasExit && !hasReturns) {
    out.height = bodyBottom;
    out.hasExit = false;
    return out;
  }

  // yB — точка, в которой полоса (прямых) return входит в ось над «Концом».
  let endTop: number;
  let yB = 0;
  if (body.hasExit && retNs.length === 0) {
    // Подписи, свисающие из тела, не должны попасть на полосу возврата (GOST-LABEL-OVERLAP).
    endTop = bodyBottom + Math.max(p.vGap, body.hang + p.vGap / 2);
    out.lines.push(flow(seg({ x: 0, y: bodyBottom }, { x: 0, y: endTop }), body.exit, 'symbol'));
    bodyEnd(out, sl, 0, bodyBottom, endTop);
    yB = endTop - p.vGap / 2;
  } else if (body.hasExit) {
    const L = landing(ctx, retNs, true, body.exit);
    absorb(out, L, 0, bodyBottom);
    out.left = Math.max(out.left, L.left);
    const lowY = bodyBottom + L.height;
    endTop = lowY + p.vGap;
    out.lines.push(flow(seg({ x: 0, y: lowY }, { x: 0, y: endTop }), 'free', 'symbol'));
    bodyEnd(out, sl, 0, lowY, endTop);
    yB = endTop - p.vGap / 2;
  } else if (retNs.length > 0) {
    // Тело не выходит: посадочный отрезок без входящей линии сверху.
    const top = bodyBottom + p.vGap / 2;
    const L = landing(ctx, retNs, false);
    absorb(out, L, 0, top);
    out.left = Math.max(out.left, L.left);
    const lowY = top + L.height;
    endTop = lowY + p.vGap;
    out.lines.push(flow(seg({ x: 0, y: lowY }, { x: 0, y: endTop }), 'free', 'symbol'));
    yB = endTop - p.vGap / 2;
  } else {
    // Конец достижим только прямыми return: ось от точки входа полосы до «Конца».
    yB = bodyBottom + Math.max(p.vGap / 2, body.hang);
    endTop = yB + p.vGap;
    out.lines.push(flow(seg({ x: 0, y: yB }, { x: 0, y: endTop }), 'line', 'symbol'));
  }

  if (retRoutes.length > 0) {
    const xRet = Math.max(out.right, p.b / 2) + p.hGap;
    // Самый верхний return создаёт полосу (его линия включает полосу до оси), остальные сливаются с ней.
    laneFromRoutes(out, retRoutes, 'lane:ret', xRet, yB);
    out.right = Math.max(out.right, xRet);
  }

  const endSym = placeSymbol(
    ctx,
    'end',
    'terminator',
    undefined,
    schemeEndText(scheme, env.settings),
    endTop,
  );
  out.symbols.push(endSym);
  out.height = endTop + endSym.h;
  out.hasExit = false;
  return out;
}

/** Тело схемы с учётом последнего `return` верхнего уровня (см. комментарий к schemeFrame). */
function bodyFrame(ctx: Ctx, env: Env, scheme: Scheme, owner: SlotOwner): Frame {
  const { settings } = env;
  const blocks = scheme.body;
  const last = blocks[blocks.length - 1];
  if (settings.returnStyle !== 'line' || last === undefined || last.kind !== 'return') {
    return composeBlocks(ctx, env, blocks, owner);
  }
  const frames = blocks.slice(0, -1).map((b) => blockFrame(ctx, env, b));
  if (last.text !== undefined) {
    const text = blockSymbolText(last, settings, scheme) ?? '';
    const sym = placeSymbol(ctx, `sym-${last.id}`, 'process', last.id, text, 0);
    const f = symbolFrame(sym);
    if (last.comment !== undefined) attachComment(ctx, f, last.id, last.comment, sym);
    frames.push(f);
  }
  return sequence(ctx, frames, owner);
}
