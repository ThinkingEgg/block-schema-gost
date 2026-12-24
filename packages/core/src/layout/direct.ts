import type { Point, Polyline, PlacedSymbol, TextLabel } from '../geometry/types';
import type { TextMeasurer } from '../text/measure';
import type { Ctx, DirectRoute, Frame } from './frame';
import { absorb } from './frame';
import { landing, takeSite } from './jumps';
import { labelSpan } from './labels';
import { flow, seg } from './lines';
import { hSlot } from './slots';

/** Допуск для сравнения координат, мм. */
const EPS = 1e-6;

/** Забирает соединители и прямые маршруты, адресованные месту `site`. */
export function takeAll(frame: Frame, site: string): { ns: number[]; routes: DirectRoute[] } {
  const { taken, routes, rest } = takeSite(frame.pending, site);
  frame.pending = rest;
  return { ns: taken, routes };
}

/**
 * Выпускает линию маршрута, сливающегося с полосой, и, если у перехода — единственного блока ветки —
 * есть точка вставки (7.9), её горизонтальный отрезок от вершины до полосы.
 */
export function emitRoute(out: Frame, r: DirectRoute, laneId: string, laneX: number): void {
  out.lines.push(routeLine(r, laneId, laneX));
  if (r.slot !== undefined) hSlot(out, r.slot, r.pts[0].y, r.pts[0].x, laneX);
}

/** Ордината последней точки маршрута: уровень, на котором он подходит к полосе. */
function reachY(r: DirectRoute): number {
  return r.pts[r.pts.length - 1].y;
}

/**
 * Линия прямого маршрута, сливающегося с уже существующей полосой (раздел 7.7): от начала маршрута
 * горизонтально до полосы `laneX`. Стрелка, endsOn 'line' — слияние с полосой. Id кодирует переход,
 * полосу и символ-владельца для проверки столкновений (итерации, раздел 7.7).
 */
export function routeLine(r: DirectRoute, laneId: string, laneX: number): Polyline {
  return {
    id: `jump:${r.jumpId}|${laneId}|${r.owner}`,
    points: [...r.pts, { x: laneX, y: reachY(r) }],
    arrow: true,
    role: 'flow',
    startsOn: r.startKind,
    endsOn: 'line',
  };
}

/**
 * Полоса, созданная самым верхним прямым переходом (раздел 7.7): ОДНА линия — от начала его маршрута
 * горизонтально до полосы `laneX`, по ней вниз до `yEnd` и влево в ось; на повороте вниз к оси
 * наконечник не ставится. Остальные переходы сливаются с этой линией отдельными короткими отрезками
 * (routeLine). Id линии-создателя помечен суффиксом `|c`: по нему проверка столкновений знает, что полоса — часть маршрута.
 */
export function laneFromRoutes(
  out: Frame,
  routes: DirectRoute[],
  laneId: string,
  laneX: number,
  yEnd: number,
): void {
  if (routes.length === 0) return;
  let creator = routes[0];
  for (const r of routes) if (reachY(r) < reachY(creator)) creator = r;
  const yTop = reachY(creator);
  if (creator.slot !== undefined)
    hSlot(out, creator.slot, creator.pts[0].y, creator.pts[0].x, laneX);
  out.lines.push({
    id: `jump:${creator.jumpId}|${laneId}|${creator.owner}|c`,
    points: [...creator.pts, { x: laneX, y: yTop }, { x: laneX, y: yEnd }, { x: 0, y: yEnd }],
    arrow: false,
    role: 'flow',
    startsOn: creator.startKind,
    endsOn: 'line',
  });
  for (const r of routes) if (r !== creator) emitRoute(out, r, laneId, laneX);
  out.right = Math.max(out.right, laneX);
}

interface Box {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

function segBox(a: Point, b: Point): Box {
  return {
    x1: Math.min(a.x, b.x),
    x2: Math.max(a.x, b.x),
    y1: Math.min(a.y, b.y),
    y2: Math.max(a.y, b.y),
  };
}

/** Пересечение замкнутых прямоугольников с допуском; null — пусто. */
function overlap(p: Box, q: Box): Box | null {
  const x1 = Math.max(p.x1, q.x1);
  const x2 = Math.min(p.x2, q.x2);
  const y1 = Math.max(p.y1, q.y1);
  const y2 = Math.min(p.y2, q.y2);
  if (x1 > x2 + EPS || y1 > y2 + EPS) return null;
  return { x1, x2, y1, y2 };
}

function near(p: Point, q: Point): boolean {
  return Math.abs(p.x - q.x) < EPS && Math.abs(p.y - q.y) < EPS;
}

function symbolBox(s: PlacedSymbol): Box {
  return { x1: s.x, x2: s.x + s.w, y1: s.y, y2: s.y + s.h };
}

function labelBox(l: TextLabel, m: TextMeasurer): Box {
  const span = labelSpan(l, m);
  return { x1: span.x0, x2: span.x1, y1: l.y - l.fontSize, y2: l.y };
}

function segmentsOf(points: readonly Point[]): Array<[Point, Point]> {
  const out: Array<[Point, Point]> = [];
  for (let i = 0; i + 1 < points.length; i++) out.push([points[i], points[i + 1]]);
  return out;
}

/**
 * Полоса выхода цикла для прямых break (раздел 7.7): do-while и loop-limit. Самый верхний break
 * создаёт полосу (его линия включает полосу), остальные сливаются с ней. Классические for/while
 * используют свою линию выхода (там полосы создаёт сама линия выхода) и здесь не применяются.
 */
export function exitLane(
  out: Frame,
  routes: DirectRoute[],
  laneId: string,
  xR: number,
  yExit: number,
): void {
  laneFromRoutes(out, routes, laneId, xR, yExit);
}

/**
 * Защитная ветвь цикла без нормального выхода (раздел 7.7): выход — только через break, которые садятся
 * на отрезок `top` ниже тела. Полоса (если есть прямые break) начинается в точке `top` и идёт вниз,
 * соединители — на продолжении отрезка. Для корректного документа не нужна (MODEL-LOOP-NO-REPEAT).
 */
export function breaksWithoutExit(
  ctx: Ctx,
  out: Frame,
  brk: { ns: number[]; routes: DirectRoute[] },
  laneId: string,
  xR: number,
  top: number,
): void {
  const { p } = ctx;
  out.hasExit = brk.ns.length + brk.routes.length > 0;
  out.exit = 'free';
  if (brk.routes.length > 0) {
    out.lines.push(flow(seg({ x: 0, y: top }, { x: 0, y: top + p.vGap }), 'line', 'free'));
    exitLane(out, brk.routes, laneId, xR, top);
    out.height = top + p.vGap;
    if (brk.ns.length > 0) {
      const L = landing(ctx, brk.ns, true, 'free');
      absorb(out, L, 0, top + p.vGap);
      out.height += L.height;
    }
  } else if (brk.ns.length > 0) {
    const L = landing(ctx, brk.ns, false);
    absorb(out, L, 0, top);
    out.height = top + L.height;
  }
}

/** Отрезок проходит через внутренность прямоугольника (касание границы не считается). */
function entersBox(a: Point, b: Point, box: Box): boolean {
  return (
    Math.max(a.x, b.x) > box.x1 + EPS &&
    Math.min(a.x, b.x) < box.x2 - EPS &&
    Math.max(a.y, b.y) > box.y1 + EPS &&
    Math.min(a.y, b.y) < box.y2 - EPS
  );
}

function laneEntersContent(lane: Polyline, frame: Frame, m: TextMeasurer): boolean {
  for (const [a, b] of segmentsOf(lane.points)) {
    for (const sym of frame.symbols) if (entersBox(a, b, symbolBox(sym))) return true;
    for (const lab of frame.labels) if (entersBox(a, b, labelBox(lab, m))) return true;
  }
  return false;
}

/** Разбор id прямой линии: `jump:<jumpId>|<laneId>|<owner>[|c]`; `c` — линия-создатель полосы. */
function parseRouteId(
  id: string,
): { jumpId: string; laneId: string; owner: string; creator: boolean } | null {
  if (!id.startsWith('jump:')) return null;
  const [jumpId, laneId, owner, flag] = id.slice(5).split('|');
  return { jumpId, laneId: laneId ?? '', owner: owner ?? '', creator: flag === 'c' };
}

/**
 * Столкновения маршрута (раздел 7.7, «Итерации»): маршрут принимается, только если не касается ничего,
 * кроме своего начала (продолжения линии) и точки слияния с полосой. Точка слияния допустима на линии
 * полосы: на существующей линии (classic) или на линии-создателе (для остальных переходов). Касание
 * символа, подписи, другой линии или совпадение точек слияния — столкновение.
 */
function routeCollides(
  route: Polyline,
  info: { laneId: string; owner: string; creator: boolean },
  frame: Frame,
  m: TextMeasurer,
): boolean {
  const start = route.points[0];
  const end = route.points[route.points.length - 1];
  const segs = segmentsOf(route.points);
  for (const sym of frame.symbols) {
    if (sym.id === info.owner) continue;
    const box = symbolBox(sym);
    for (const [a, b] of segs) if (overlap(segBox(a, b), box) !== null) return true;
  }
  for (const lab of frame.labels) {
    const box = labelBox(lab, m);
    for (const [a, b] of segs) if (overlap(segBox(a, b), box) !== null) return true;
  }
  for (const line of frame.lines) {
    if (line === route) continue;
    const other = parseRouteId(line.id);
    const allowed: Point[] = [];
    if (line.points.some((q) => near(q, start))) allowed.push(start);
    // Конец маршрута-создателя полосы — слияние с осью (любая линия); конец обычного маршрута —
    // слияние только с полосой (существующей линией или линией-создателем).
    const onLane =
      line.id === info.laneId || (other !== null && other.creator && other.laneId === info.laneId);
    if (info.creator || onLane) allowed.push(end);
    // У создателя полосы допустимы и слияния обычных маршрутов с его полосой (их концы).
    if (info.creator && other !== null && !other.creator && other.laneId === info.laneId) {
      allowed.push(line.points[line.points.length - 1]);
    }
    for (const [a, b] of segs) {
      for (const [c, d] of segmentsOf(line.points)) {
        const hit = overlap(segBox(a, b), segBox(c, d));
        if (hit === null) continue;
        const isPoint = Math.abs(hit.x1 - hit.x2) < EPS && Math.abs(hit.y1 - hit.y2) < EPS;
        const at = { x: hit.x1, y: hit.y1 };
        if (isPoint && allowed.some((q) => near(q, at))) continue;
        return true;
      }
    }
  }
  return false;
}

/**
 * Переходы, чьи прямые маршруты сталкиваются с чем-либо в раскладке прохода. Возвращает id переходов
 * (в порядке линий), которые надо провести через соединители в следующем проходе.
 */
export function collidingJumps(frame: Frame, m: TextMeasurer): string[] {
  const out: string[] = [];
  for (const line of frame.lines) {
    const info = parseRouteId(line.id);
    if (info === null) continue;
    if (routeCollides(line, info, frame, m) && !out.includes(info.jumpId)) {
      out.push(info.jumpId);
    }
  }
  // Полоса выходов классического цикла (existing line), входящая во внутренность символа или подписи,
  // делает ненадёжными все маршруты, сливающиеся с ней.
  for (const lane of frame.lines) {
    if (!lane.id.startsWith('lane:') || !laneEntersContent(lane, frame, m)) continue;
    for (const line of frame.lines) {
      const info = parseRouteId(line.id);
      if (info !== null && info.laneId === lane.id && !out.includes(info.jumpId))
        out.push(info.jumpId);
    }
  }
  return out;
}
