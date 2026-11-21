import type { Ctx, DirectRoute, EndKind, Frame, PendingJump } from './frame';
import { emptyFrame } from './frame';
import { connectorSymbol } from './symbols';
import { flow, seg } from './lines';

/**
 * Переходы через пару соединителей (раздел 7.7). Прямые линии в этой задаче не строятся.
 *
 * Ключи посадочных мест (site):
 *  - `loop:<blockId>:break`, `loop:<blockId>:continue` — цикл;
 *  - `switch:<blockId>:break` — выход из switch;
 *  - `case:<caseId>:fall` — проваливание в колонку варианта;
 *  - `return` — конец схемы.
 */

/**
 * Фрейм перехода (раздел 7.7, «Исходный соединитель»): линия от входа до верха соединителя,
 * соединитель D × D, выхода нет. Номер пары берётся из счётчика в порядке обхода.
 */
export function jumpFrame(ctx: Ctx, blockId: string, site: string): Frame {
  const { p } = ctx;
  const n = ctx.nextLabel++;
  const f = emptyFrame(p.vGap / 2 + p.connectorD, false);
  f.entry = 'free';
  f.exit = 'free';
  f.lines.push(flow(seg({ x: 0, y: 0 }, { x: 0, y: p.vGap / 2 }), 'free', 'symbol'));
  f.symbols.push(connectorSymbol(ctx, `conn-${n}-src`, n, -p.connectorD / 2, p.vGap / 2, blockId));
  f.left = p.connectorD / 2;
  f.right = p.connectorD / 2;
  f.pending.push({ n, site });
  return f;
}

/**
 * Прямая линия перехода, стоящего в конце колонки (раздел 7.7): фрейм высотой vGap/2 без соединителя
 * и без выхода. Маршрут начинается у входа фрейма и идёт вниз по отрезку перехода, а затем горизонтально
 * до полосы посадочного фрейма (строится там).
 */
export function directStub(ctx: Ctx, jumpId: string, site: string): Frame {
  const { p } = ctx;
  const f = emptyFrame(p.vGap / 2, false);
  f.entry = 'free';
  f.exit = 'free';
  f.pending.push({
    n: 0,
    site,
    route: {
      jumpId,
      owner: '',
      pts: [
        { x: 0, y: 0 },
        { x: 0, y: p.vGap / 2 },
      ],
      startKind: 'free',
    },
  });
  return f;
}

/**
 * Забирает переходы, адресованные данному месту, из списка ожидающих; остальные остаются.
 * `taken` — номера соединителей, `routes` — прямые маршруты.
 */
export function takeSite(
  pending: PendingJump[],
  site: string,
): { taken: number[]; routes: DirectRoute[]; rest: PendingJump[] } {
  const taken: number[] = [];
  const routes: DirectRoute[] = [];
  const rest: PendingJump[] = [];
  for (const j of pending) {
    if (j.site !== site) rest.push(j);
    else if (j.route !== undefined) routes.push(j.route);
    else taken.push(j.n);
  }
  return { taken, routes, rest };
}

/**
 * Посадочный отрезок (раздел 7.7) с k целевыми соединителями, подаваемыми слева.
 *
 * `incoming` = true: отрезок продолжает линию сверху; соединители j — на cy_j = top + mo + j(D+mo) + D/2,
 *   L = mo + k(D + mo).
 * `incoming` = false: первый соединитель стоит на самой оси (габарит (−D/2, 0)), ось начинается
 *   от его нижней точки (startsOn 'symbol'); остальные k − 1 — слева, начиная ниже первого;
 *   L = D + (k − 1)(D + mo) + mo.
 *
 * Возвращает фрейм высотой L с линией оси, соединителями и подачами. Вход — (0, 0), выход — (0, L).
 */
export function landing(
  ctx: Ctx,
  ns: number[],
  incoming: boolean,
  startKind: EndKind = 'free',
): Frame {
  const { p } = ctx;
  const k = ns.length;
  const f = emptyFrame(0, true);
  f.entry = incoming ? startKind : 'symbol';
  f.exit = 'free';
  if (k === 0) return f;
  const D = p.connectorD;
  const mo = p.mergeOffset;
  const cell = D + mo;
  f.left = p.hStub + D;
  f.right = 0;

  if (incoming) {
    f.height = mo + k * cell;
    f.lines.push(flow(seg({ x: 0, y: 0 }, { x: 0, y: f.height }), startKind, 'free'));
    ns.forEach((n, j) => {
      const cy = mo + j * cell + D / 2;
      addFeed(ctx, f, n, cy);
    });
    return f;
  }

  f.height = D + (k - 1) * cell + mo;
  f.lines.push(flow(seg({ x: 0, y: D }, { x: 0, y: f.height }), 'symbol', 'free'));
  f.symbols.push(connectorSymbol(ctx, `conn-${ns[0]}-dst`, ns[0], -D / 2, 0));
  for (let j = 1; j < k; j++) {
    const cy = D + mo + (j - 1) * cell + D / 2;
    addFeed(ctx, f, ns[j], cy);
  }
  return f;
}

/** Целевой соединитель слева и линия подачи от его правой точки до оси (arrow, endsOn 'line'). */
function addFeed(ctx: Ctx, f: Frame, n: number, cy: number): void {
  const { p } = ctx;
  const D = p.connectorD;
  f.symbols.push(connectorSymbol(ctx, `conn-${n}-dst`, n, -p.hStub - D, cy - D / 2));
  f.lines.push(flow(seg({ x: -p.hStub, y: cy }, { x: 0, y: cy }), 'symbol', 'line', true));
}
