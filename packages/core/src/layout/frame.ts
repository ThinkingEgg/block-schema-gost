import type { ContainerField, Diagnostic } from '../model/types';
import type { Profile } from '../geometry/profile';
import type { PlacedSymbol, Point, Polyline, TextLabel } from '../geometry/types';
import type { TextMeasurer } from '../text/measure';

/** Как линия касается точки входа/выхода фрейма (см. startsOn/endsOn в Polyline). */
export type EndKind = 'symbol' | 'free' | 'line';

/** Ключ точки вставки (раздел 7.9): порядок контейнера в обходе, владелец, поле и индекс. */
export interface SlotKey {
  seq: number;
  ownerId: string;
  field: ContainerField;
  index: number;
}

/** Отрезок линии потока с точкой вставки в координатах фрейма: вертикальный или горизонтальный. */
export type SlotSeg = SlotKey &
  (
    | { orient: 'v'; x: number; y0: number; y1: number }
    | { orient: 'h'; y: number; x0: number; x1: number }
  );

export function shiftSlot(s: SlotSeg, dx: number, dy: number): SlotSeg {
  return s.orient === 'v'
    ? { ...s, x: s.x + dx, y0: s.y0 + dy, y1: s.y1 + dy }
    : { ...s, y: s.y + dy, x0: s.x0 + dx, x1: s.x1 + dx };
}

/** Переход, ещё не проведённый: ждёт посадочного места (site) в объемлющем фрейме. */
export interface PendingJump {
  n: number; // сквозной номер пары соединителей (для соединителя)
  site: string; // ключ посадочного места, например 'loop:b3:break'
  route?: DirectRoute; // прямая линия: начало маршрута (без соединителя)
}

/** Маршрут прямой линии перехода до посадочной линии (раздел 7.7). Координаты — локальные фрейма. */
export interface DirectRoute {
  jumpId: string; // id блока перехода: по нему итерации помечают переход как соединитель
  owner: string; // id символа, от которого идёт маршрут (исключается при проверке столкновений), или ''
  pts: Point[]; // начало маршрута и его вертикаль/горизонталь до точки, где известна полоса
  startKind: EndKind; // как маршрут начинается: от символа или продолжает линию
  // точка вставки на горизонтальном отрезке маршрута (вершина ромба → полоса), если переход — единственный блок then/else
  slot?: SlotKey;
}

/**
 * Фрейм раскладки (раздел 7.2). Локальные координаты: ось — x = 0, вход — (0, 0),
 * нормальный выход — (0, height). Протяжённости left/right — от оси (≥ 0).
 */
export interface Frame {
  height: number;
  left: number;
  right: number;
  hasExit: boolean;
  entry: EndKind; // на входе: символ или свободное продолжение
  exit: EndKind; // на выходе: символ, свободное продолжение или слияние с линией
  symbols: PlacedSymbol[];
  lines: Polyline[];
  labels: TextLabel[];
  pending: PendingJump[];
  diagnostics: Diagnostic[];
  // подписи, свисающие ниже выхода фрейма (глубина от выхода); горизонтали под выходом — ниже этой глубины
  hang: number;
  slots: SlotSeg[]; // отрезки линий потока с точками вставки (раздел 7.9)
}

export function emptyFrame(height: number, hasExit: boolean): Frame {
  return {
    height,
    left: 0,
    right: 0,
    hasExit,
    entry: 'free',
    exit: 'free',
    symbols: [],
    lines: [],
    labels: [],
    pending: [],
    diagnostics: [],
    hang: 0,
    slots: [],
  };
}

/** Перенос содержимого дочернего фрейма в родительский со сдвигом (dx, dy). */
export function absorb(into: Frame, child: Frame, dx: number, dy: number): void {
  for (const s of child.symbols) into.symbols.push({ ...s, x: s.x + dx, y: s.y + dy });
  for (const l of child.lines) into.lines.push(shiftLine(l, dx, dy));
  for (const t of child.labels) into.labels.push({ ...t, x: t.x + dx, y: t.y + dy });
  for (const sl of child.slots) into.slots.push(shiftSlot(sl, dx, dy));
  for (const j of child.pending) {
    const route = j.route;
    into.pending.push(
      route === undefined
        ? j
        : { ...j, route: { ...route, pts: route.pts.map((q) => ({ x: q.x + dx, y: q.y + dy })) } },
    );
  }
  into.diagnostics.push(...child.diagnostics);
}

export function shiftLine(l: Polyline, dx: number, dy: number): Polyline {
  return { ...l, points: l.points.map((q) => ({ x: q.x + dx, y: q.y + dy })) };
}

/** Общее состояние раскладки одной схемы. */
export interface Ctx {
  p: Profile;
  m: TextMeasurer;
  fontSize: number;
  schemeId: string;
  lang: 'ru' | 'en';
  // символы, текст которых не помещается при wrapInShape (раздел 7.1); blockId — если есть
  misfit: Array<{ symId: string; blockId?: string }>;
  // переходы, которые в этом проходе раскладываются через соединители (итерации, раздел 7.7)
  marks: ReadonlySet<string>;
  nextLabel: number; // сквозной номер пары соединителей (1-based)
  nextLoop: number; // номер цикла для «Цикл N»
  nextSeq: number; // порядок контейнеров блоков в обходе модели (точки вставки, раздел 7.9)
}
