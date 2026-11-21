import type { DoWhileBlock, ForBlock, WhileBlock } from '../model/types';
import type { Polyline } from '../geometry/types';
import type { Ctx, DirectRoute, Frame } from './frame';
import { absorb, emptyFrame } from './frame';
import { flow, seg } from './lines';
import { landing } from './jumps';
import { placeSymbol } from './symbols';
import { labelOf, widenByLabel } from './labels';
import { breaksWithoutExit, emitRoute, exitLane, takeAll } from './direct';
import { bodyEnd, bodyEntry, type LoopSlots } from './slots';
import { t } from '../text/strings';

/** Прямые маршруты допустимы не у всех переходов; у остальных их быть не может (проверка). */
function expectNoRoutes(routes: DirectRoute[], site: string): void {
  if (routes.length > 0) throw new Error(`внутренняя ошибка раскладки: прямой переход в «${site}»`);
}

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
  hasContinue: boolean;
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
    hasContinue: contNs.length > 0 || contRoutes.length > 0,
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
        true,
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

/**
 * Цикл с ромбом (раздел 7.4). `pre` — `while`: ромб сверху, тело под ромбом, возврат к отрезку
 * над ромбом, «нет» — вправо вниз. `post` — `do-while`: отрезок 0.5a, тело, ромб ниже; «да» —
 * влево и назад к отрезку, «нет» — вниз (нормальный выход).
 */
export function decisionFrame(
  ctx: Ctx,
  kind: 'pre' | 'post',
  block: WhileBlock | DoWhileBlock,
  text: string,
  body: Frame,
  sl: LoopSlots,
): Frame {
  const { p } = ctx;
  const a = p.a;
  const b = p.b;
  const h0 = a / 2;
  const id = block.id;
  const out = emptyFrame(0, true);
  out.entry = 'free';
  out.left = b / 2;
  out.right = b / 2;
  const yes = t('yes', ctx.lang);
  const no = t('no', ctx.lang);
  const sym = `sym-${id}`;

  if (kind === 'pre') {
    const dY = h0;
    const bodyTop = dY + a + p.vGap;
    out.lines.push(flow(seg({ x: 0, y: 0 }, { x: 0, y: dY }), 'free', 'symbol'));
    const dec = placeSymbol(ctx, sym, 'decision', id, text, dY);
    dec.expectedExitLabels = 2;
    out.symbols.push(dec);
    out.lines.push(flow(seg({ x: 0, y: dY + a }, { x: 0, y: bodyTop }), 'symbol', body.entry));
    bodyEntry(out, sl, 0, dY + a, bodyTop);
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
              { x: xL, y: h0 / 2 },
              { x: 0, y: h0 / 2 },
            ],
            lb.sKind,
            'line',
            true,
          ),
          backLane,
        ),
      );
    } else if (lb.contRoutes.length > 0) {
      const yLow = lowestRouteY(lb.contRoutes);
      out.lines.push(
        withId(
          flow(
            [
              { x: xL, y: yLow },
              { x: xL, y: h0 / 2 },
              { x: 0, y: h0 / 2 },
            ],
            'line',
            'line',
            true,
          ),
          backLane,
        ),
      );
    }
    emitRoutes(out, lb.contRoutes, backLane, xL);
    const cy = dY + a / 2;
    const yExit = yBack + p.vGap / 2;
    const exitLane = `lane:exit:${id}`;
    out.lines.push(
      withId(
        flow(
          [
            { x: b / 2, y: cy },
            { x: xR, y: cy },
            { x: xR, y: yExit },
            { x: 0, y: yExit },
          ],
          'symbol',
          'free',
          true,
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
    const yesL = labelOf(ctx, sym, yes, 1, dY + a + ctx.fontSize + 0.5, 'start', 'exit');
    const noL = labelOf(ctx, sym, no, b / 2 + 1, cy - 0.5, 'start', 'exit');
    out.labels.push(yesL, noL);
    widenByLabel(out, yesL, ctx.m);
    widenByLabel(out, noL, ctx.m);
    return out;
  }

  // post: прямых переходов нет (7.7 — continue и break через соединители)
  out.lines.push(flow(seg({ x: 0, y: 0 }, { x: 0, y: h0 }), 'free', body.entry));
  bodyEntry(out, sl, 0, 0, h0);
  const lb = loopBody(ctx, out, body, h0, id);
  expectNoRoutes(lb.contRoutes, `loop:${id}:continue`);
  if (!body.hasExit && !lb.hasContinue) {
    // Недостижимо для корректного документа (MODEL-LOOP-NO-REPEAT): тело всегда заканчивается
    // переходом без continue. Оставлено защитно: ромб не рисуется, выход — через break.
    const top = lb.bodyBottom + p.vGap / 2;
    out.height = lb.bodyBottom;
    const brk = takeAll(out, `loop:${id}:break`);
    breaksWithoutExit(ctx, out, brk, `lane:exit:${id}`, xRight(ctx, lb.bodyRight), top);
    out.left = Math.max(out.left, lb.bodyLeft, p.hStub + p.connectorD);
    out.right = Math.max(out.right, lb.bodyRight);
    return out;
  }
  const startY = lb.sY ?? lb.bodyBottom;
  const startKind = lb.sY !== undefined ? lb.sKind : 'free';
  const dY = startY + p.vGap;
  out.lines.push(flow(seg({ x: 0, y: startY }, { x: 0, y: dY }), startKind, 'symbol'));
  bodyEnd(out, sl, 0, startY, dY);
  const dec = placeSymbol(ctx, sym, 'decision', id, text, dY);
  dec.expectedExitLabels = 2;
  out.symbols.push(dec);
  const cy = dY + a / 2;
  const bottomY = dY + a;
  // Обратная линия «да» поднимается от cy: её вертикаль не должна попасть в прямоугольник подписи «да».
  const yesL = labelOf(ctx, sym, yes, -b / 2 - 1, cy - 0.5, 'end', 'exit');
  const yesReach = b / 2 + 1 + ctx.m.width(yes, ctx.fontSize) + p.hGap / 2;
  const xL = -Math.max(b / 2 + p.hStub, lb.bodyLeft + p.hGap, yesReach);
  out.lines.push(
    flow(
      [
        { x: -b / 2, y: cy },
        { x: xL, y: cy },
        { x: xL, y: h0 / 2 },
        { x: 0, y: h0 / 2 },
      ],
      'symbol',
      'line',
      true,
    ),
  );
  // Прямые break: полоса справа, слияние с осью под «нет» — ниже его подписи (hang), см. 7.7.
  const brk = takeAll(out, `loop:${id}:break`);
  const yExit = bottomY + Math.max(p.vGap / 2, ctx.fontSize + 1);
  if (brk.ns.length > 0) {
    out.height = breakLanding(ctx, out, brk.ns, bottomY, 'symbol');
  } else if (brk.routes.length > 0) {
    out.lines.push(
      flow(seg({ x: 0, y: bottomY }, { x: 0, y: yExit + p.vGap / 2 }), 'symbol', 'free'),
    );
    out.height = yExit + p.vGap / 2;
  } else {
    out.height = bottomY;
  }
  exitLane(out, brk.routes, `lane:exit:${id}`, xRight(ctx, lb.bodyRight), yExit);
  out.exit = out.height === bottomY ? 'symbol' : 'free';
  out.hasExit = true;
  // «нет» подписано ниже нижнего выхода ромба: линии под этим выходом ставим ниже подписи.
  out.hang = ctx.fontSize + 1;
  out.left = Math.max(out.left, lb.bodyLeft, -xL);
  out.right = Math.max(out.right, lb.bodyRight);
  const noL = labelOf(ctx, sym, no, 1, bottomY + ctx.fontSize + 0.5, 'start', 'exit');
  out.labels.push(yesL, noL);
  widenByLabel(out, yesL, ctx.m);
  widenByLabel(out, noL, ctx.m);
  return out;
}
