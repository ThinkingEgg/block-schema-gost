import type { DoWhileBlock, ForBlock, WhileBlock } from '../model/types';
import type { Ctx, Frame } from './frame';
import { absorb, emptyFrame } from './frame';
import { flow, seg } from './lines';
import { landing } from './jumps';
import { placeSymbol } from './symbols';
import { breaksWithoutExit, exitLane, takeAll } from './direct';
import { bodyEnd, bodyEntry, type LoopSlots } from './slots';

/**
 * Цикл в стиле «Граница цикла» (раздел 7.5): открывающая граница сверху, тело на оси, закрывающая
 * граница снизу. Линии возврата нет. Переходы «break» — прямая полоса справа от закрывающей границы
 * (с точкой слияния на оси под ней) или соединители; «continue» — соединители (раздел 7.7).
 *
 * Для корректного документа тело всегда выходит или содержит continue, поэтому закрывающая граница
 * достижима (MODEL-LOOP-NO-REPEAT). Ветвь без неё оставлена защитно.
 */
export function loopLimitFrame(
  ctx: Ctx,
  block: ForBlock | WhileBlock | DoWhileBlock,
  texts: { open: string; close: string },
  body: Frame,
  slots: LoopSlots,
): Frame {
  const { p } = ctx;
  const a = p.a;
  const b = p.b;
  const id = block.id;
  const out = emptyFrame(0, true);
  out.entry = 'symbol';
  out.left = b / 2;
  out.right = b / 2;
  out.symbols.push(placeSymbol(ctx, `sym-${id}-open`, 'loop-open', id, texts.open, 0));
  const bodyTop = a + p.vGap;
  out.lines.push(flow(seg({ x: 0, y: a }, { x: 0, y: bodyTop }), 'symbol', body.entry));
  bodyEntry(out, slots, 0, a, bodyTop);
  absorb(out, body, 0, bodyTop);
  const bodyBottom = bodyTop + body.height;
  // Прямых continue в этом стиле нет (7.7): только соединители.
  const cont = takeAll(out, `loop:${id}:continue`);
  if (cont.routes.length > 0)
    throw new Error(`внутренняя ошибка раскладки: прямой continue в «${id}»`);
  const contNs = cont.ns;
  let sY: number | undefined = body.hasExit ? bodyBottom : undefined;
  let sKind: 'symbol' | 'free' | 'line' = body.exit;
  let bodyLeft = body.left;
  if (contNs.length > 0) {
    if (body.hasExit) {
      const L = landing(ctx, contNs, true, body.exit);
      absorb(out, L, 0, bodyBottom);
      sY = bodyBottom + L.height;
    } else {
      const top = bodyBottom + p.vGap / 2;
      const L = landing(ctx, contNs, false);
      absorb(out, L, 0, top);
      sY = top + L.height;
    }
    sKind = 'free';
    bodyLeft = Math.max(bodyLeft, p.hStub + p.connectorD);
  }
  out.left = Math.max(out.left, bodyLeft);
  out.right = Math.max(out.right, body.right);
  // Полоса прямых break: справа от всего тела, ниже закрывающей границы.
  const xR = Math.max(b / 2 + p.hStub, body.right + p.hGap);
  const laneId = `lane:exit:${id}`;

  if (sY === undefined) {
    // Защитная ветвь: закрывающая граница недостижима; break садятся на отрезок под телом.
    out.height = bodyBottom;
    breaksWithoutExit(
      ctx,
      out,
      takeAll(out, `loop:${id}:break`),
      laneId,
      xR,
      bodyBottom + p.vGap / 2,
    );
    return out;
  }

  const closeTop = sY + p.vGap;
  out.lines.push(flow(seg({ x: 0, y: sY }, { x: 0, y: closeTop }), sKind, 'symbol'));
  bodyEnd(out, slots, 0, sY, closeTop);
  out.symbols.push(placeSymbol(ctx, `sym-${id}-close`, 'loop-close', id, texts.close, closeTop));
  const closeBottom = closeTop + a;
  const brk = takeAll(out, `loop:${id}:break`);
  if (brk.ns.length === 0 && brk.routes.length === 0) {
    out.height = closeBottom;
    out.exit = 'symbol';
    out.hasExit = true;
    return out;
  }
  // Слияние полосы с осью под закрывающей границей — на половине vGap (внутри отрезка выхода).
  const yExit = closeBottom + p.vGap / 2;
  if (brk.ns.length > 0) {
    const L = landing(ctx, brk.ns, true, 'symbol');
    absorb(out, L, 0, closeBottom);
    out.left = Math.max(out.left, L.left);
    out.height = closeBottom + L.height;
  } else {
    out.lines.push(
      flow(seg({ x: 0, y: closeBottom }, { x: 0, y: closeBottom + p.vGap }), 'symbol', 'free'),
    );
    out.height = closeBottom + p.vGap;
  }
  exitLane(out, brk.routes, laneId, xR, yExit);
  out.exit = 'free';
  out.hasExit = true;
  return out;
}
