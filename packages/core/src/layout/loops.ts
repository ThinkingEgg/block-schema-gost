import type { ForBlock } from '../model/types';
import type { Polyline } from '../geometry/types';
import type { Ctx, DirectRoute, Frame } from './frame';
import { absorb, emptyFrame } from './frame';
import { flow, seg } from './lines';
import { landing } from './jumps';
import { placeSymbol } from './symbols';
import { emitRoute, takeAll } from './direct';
import { bodyEnd, bodyEntry, type LoopSlots } from './slots';

function withId(l: Polyline, id: string): Polyline {
  return { ...l, id };
}

/** Прямые маршруты сливаются с полосой лane в точках своих концов (раздел 7.7). */
function emitRoutes(out: Frame, routes: DirectRoute[], laneId: string, laneX: number): void {
  for (const r of routes) emitRoute(out, r, laneId, laneX);
}

/** Тело цикла на оси вместе с посадочным местом «continue» (раздел 7.7). */
interface LoopBody {
  bodyBottom: number;
  // низ участка, с которого идёт возвратная линия или линия к нижней границе; undefined — линии нет
  sY: number | undefined;
  sKind: 'symbol' | 'free' | 'line';
  bodyLeft: number; // протяжённость влево от оси (тело и посадочный отрезок «continue»)
  bodyRight: number;
  contRoutes: DirectRoute[]; // прямые «continue», сливающиеся с возвратной линией
}

/**
 * Тело на оси от `bodyTop`. Переходы «continue» проводятся через посадочный отрезок: если тело
 * выходит — он продолжает выход тела, иначе первый соединитель стоит на самой оси.
 */
function loopBody(ctx: Ctx, out: Frame, body: Frame, bodyTop: number, id: string): LoopBody {
  const { p } = ctx;
  absorb(out, body, 0, bodyTop);
  const bodyBottom = bodyTop + body.height;
  const { ns: contNs, routes: contRoutes } = takeAll(out, `loop:${id}:continue`);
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
  return {
    bodyBottom,
    sY,
    sKind,
    bodyLeft,
    bodyRight: body.right,
    contRoutes,
  };
}

/** Низ самого нижнего прямого «continue»: с него начинается возвратная линия, если тело не выходит. */
function lowestRouteY(routes: DirectRoute[]): number {
  return Math.max(...routes.map((r) => r.pts[r.pts.length - 1].y));
}

/**
 * Посадочное место «break» под точкой выхода из цикла (раздел 7.7): продолжение выхода.
 * Возвращает низ фрейма после посадочного отрезка.
 */
function breakLanding(
  ctx: Ctx,
  out: Frame,
  ns: number[],
  exitY: number,
  startKind: 'symbol' | 'free',
): number {
  if (ns.length === 0) return exitY;
  const L = landing(ctx, ns, true, startKind);
  absorb(out, L, 0, exitY);
  out.left = Math.max(out.left, L.left);
  return exitY + L.height;
}

function xLeft(ctx: Ctx, bodyLeft: number): number {
  return -Math.max(ctx.p.b / 2 + ctx.p.hStub, bodyLeft + ctx.p.hGap);
}

function xRight(ctx: Ctx, bodyRight: number): number {
  return Math.max(ctx.p.b / 2 + ctx.p.hStub, bodyRight + ctx.p.hGap);
}

/** Классический `for` (раздел 7.4): шестиугольник «Подготовка», возврат влево, выход вправо. */
export function forFrame(
  ctx: Ctx,
  block: ForBlock,
  text: string,
  body: Frame,
  sl: LoopSlots,
): Frame {
  const { p } = ctx;
  const a = p.a;
  const b = p.b;
  const id = block.id;
  const out = emptyFrame(0, true);
  out.entry = 'symbol';
  out.left = b / 2;
  out.right = b / 2;
  out.symbols.push(placeSymbol(ctx, `sym-${id}`, 'preparation', id, text, 0));
  const bodyTop = a + p.vGap;
  out.lines.push(flow(seg({ x: 0, y: a }, { x: 0, y: bodyTop }), 'symbol', body.entry));
  bodyEntry(out, sl, 0, a, bodyTop);
  const lb = loopBody(ctx, out, body, bodyTop, id);
  const yBack = (lb.sY ?? lb.bodyBottom) + Math.max(p.vGap / 2, body.hang);
  if (lb.sY !== undefined) bodyEnd(out, sl, 0, lb.sY, yBack);
  const xL = xLeft(ctx, lb.bodyLeft);
  const xR = xRight(ctx, lb.bodyRight);
  const backLane = `lane:back:${id}`;
  if (lb.sY !== undefined) {
    out.lines.push(
      withId(
        flow(
          [
            { x: 0, y: lb.sY },
            { x: 0, y: yBack },
            { x: xL, y: yBack },
            { x: xL, y: a / 2 },
            { x: -b / 2, y: a / 2 },
          ],
          lb.sKind,
          'symbol',
          true,
        ),
        backLane,
      ),
    );
  } else if (lb.contRoutes.length > 0) {
    // Тело не выходит: возвратная линия начинается от самого нижнего прямого «continue» (раздел 7.7).
    const yLow = lowestRouteY(lb.contRoutes);
    out.lines.push(
      withId(
        flow(
          [
            { x: xL, y: yLow },
            { x: xL, y: a / 2 },
            { x: -b / 2, y: a / 2 },
          ],
          'line',
          'symbol',
          true,
        ),
        backLane,
      ),
    );
  }
  emitRoutes(out, lb.contRoutes, backLane, xL);
  const yExit = yBack + p.vGap / 2;
  const exitLane = `lane:exit:${id}`;
  out.lines.push(
    withId(
      flow(
        [
          { x: b / 2, y: a / 2 },
          { x: xR, y: a / 2 },
          { x: xR, y: yExit },
          { x: 0, y: yExit },
        ],
        'symbol',
        'free',
      ),
      exitLane,
    ),
  );
  const brk = takeAll(out, `loop:${id}:break`);
  emitRoutes(out, brk.routes, exitLane, xR);
  out.height = breakLanding(ctx, out, brk.ns, yExit, 'free');
  out.exit = 'free';
  out.hasExit = true;
  out.left = Math.max(
    out.left,
    lb.bodyLeft,
    lb.sY !== undefined || lb.contRoutes.length > 0 ? -xL : 0,
  );
  out.right = Math.max(out.right, xR, lb.bodyRight);
  return out;
}
