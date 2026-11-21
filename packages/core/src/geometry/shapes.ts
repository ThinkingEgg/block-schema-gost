import type { Profile } from './profile';
import type { Point, PlacedSymbol, SymbolKind } from './types';

/**
 * Число для SVG и путей: не более 3 знаков после запятой, без хвостовых нулей, -0 → 0.
 */
export function fmtNum(n: number): string {
  const rounded = Number(n.toFixed(3));
  if (rounded === 0) return '0';
  return rounded.toFixed(3).replace(/\.?0+$/, '');
}

/** Размер символа (раздел 6). Комментарий размеров не имеет: см. commentSize в text/wrap.ts. */
export function symbolSize(
  kind: Exclude<SymbolKind, 'comment'>,
  p: Profile,
): { w: number; h: number } {
  switch (kind) {
    case 'terminator':
      return { w: p.b, h: p.terminatorH };
    case 'connector':
      return { w: p.connectorD, h: p.connectorD };
    default:
      return { w: p.b, h: p.a };
  }
}

/**
 * Точки подключения символа с габаритом (x, y, w, h). У «Данных» (`kind === 'data'`) при заданном
 * профиле боковые точки лежат на наклонных сторонах: на dataSkew/2 внутрь от габарита.
 * Без профиля — по габариту, как у остальных фигур.
 */
export function anchors(
  s: { x: number; y: number; w: number; h: number; kind?: SymbolKind },
  p?: Profile,
): {
  top: Point;
  bottom: Point;
  left: Point;
  right: Point;
} {
  const skew = s.kind === 'data' && p !== undefined ? p.dataSkew / 2 : 0;
  return {
    top: { x: s.x + s.w / 2, y: s.y },
    bottom: { x: s.x + s.w / 2, y: s.y + s.h },
    left: { x: s.x + skew, y: s.y + s.h / 2 },
    right: { x: s.x + s.w - skew, y: s.y + s.h / 2 },
  };
}

function polyPath(points: Point[], closed: boolean): string {
  const parts = points.map((q, i) => `${i === 0 ? 'M' : 'L'} ${fmtNum(q.x)} ${fmtNum(q.y)}`);
  if (closed) parts.push('Z');
  return parts.join(' ');
}

/** Атрибут `d` контура символа (раздел 6). Комментарий — незамкнутая скобка «[». */
export function outlinePath(s: PlacedSymbol, p: Profile): string {
  const { x, y, w, h } = s;
  switch (s.kind) {
    case 'process':
    case 'predefined':
      return polyPath(
        [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
        true,
      );
    case 'terminator': {
      const r = h / 2;
      return [
        `M ${fmtNum(x + r)} ${fmtNum(y)}`,
        `L ${fmtNum(x + w - r)} ${fmtNum(y)}`,
        `A ${fmtNum(r)} ${fmtNum(r)} 0 0 1 ${fmtNum(x + w - r)} ${fmtNum(y + h)}`,
        `L ${fmtNum(x + r)} ${fmtNum(y + h)}`,
        `A ${fmtNum(r)} ${fmtNum(r)} 0 0 1 ${fmtNum(x + r)} ${fmtNum(y)}`,
        'Z',
      ].join(' ');
    }
    case 'data':
      return polyPath(
        [
          { x: x + p.dataSkew, y },
          { x: x + w, y },
          { x: x + w - p.dataSkew, y: y + h },
          { x, y: y + h },
        ],
        true,
      );
    case 'decision':
      return polyPath(
        [
          { x: x + w / 2, y },
          { x: x + w, y: y + h / 2 },
          { x: x + w / 2, y: y + h },
          { x, y: y + h / 2 },
        ],
        true,
      );
    case 'preparation': {
      const i = p.preparationInset;
      return polyPath(
        [
          { x: x + i, y },
          { x: x + w - i, y },
          { x: x + w, y: y + h / 2 },
          { x: x + w - i, y: y + h },
          { x: x + i, y: y + h },
          { x, y: y + h / 2 },
        ],
        true,
      );
    }
    case 'loop-open': {
      const c = p.loopCut;
      return polyPath(
        [
          { x: x + c, y },
          { x: x + w - c, y },
          { x: x + w, y: y + c },
          { x: x + w, y: y + h },
          { x, y: y + h },
          { x, y: y + c },
        ],
        true,
      );
    }
    case 'loop-close': {
      const c = p.loopCut;
      return polyPath(
        [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h - c },
          { x: x + w - c, y: y + h },
          { x: x + c, y: y + h },
          { x, y: y + h - c },
        ],
        true,
      );
    }
    case 'connector': {
      const r = Math.min(w, h) / 2;
      const cx = x + w / 2;
      const cy = y + h / 2;
      return [
        `M ${fmtNum(cx - r)} ${fmtNum(cy)}`,
        `A ${fmtNum(r)} ${fmtNum(r)} 0 0 1 ${fmtNum(cx + r)} ${fmtNum(cy)}`,
        `A ${fmtNum(r)} ${fmtNum(r)} 0 0 1 ${fmtNum(cx - r)} ${fmtNum(cy)}`,
        'Z',
      ].join(' ');
    }
    case 'comment':
      return polyPath(
        [
          { x: x + p.commentBracket, y },
          { x, y },
          { x, y: y + h },
          { x: x + p.commentBracket, y: y + h },
        ],
        false,
      );
  }
}

/** Дополнительные линии символа (у предопределённого процесса — две вертикали). */
export function extraPaths(s: PlacedSymbol, p: Profile): string[] {
  if (s.kind !== 'predefined') return [];
  const { x, y, w, h } = s;
  const inset = p.predefinedInset;
  return [
    polyPath(
      [
        { x: x + inset, y },
        { x: x + inset, y: y + h },
      ],
      false,
    ),
    polyPath(
      [
        { x: x + w - inset, y },
        { x: x + w - inset, y: y + h },
      ],
      false,
    ),
  ];
}

/**
 * Доступная ширина для центрированной строки текста на высоте yRel от центра фигуры
 * (используется |yRel|), за вычетом 2·pad (раздел 6). Формулы — по фактическому контуру
 * на этой высоте. Не меньше 0.
 */
export function innerSpan(
  kind: SymbolKind,
  w: number,
  h: number,
  yRel: number,
  p: Profile,
): number {
  const nonNeg = (v: number): number => Math.max(0, v);
  const y = Math.abs(yRel);
  switch (kind) {
    case 'process':
      return nonNeg(w - 2 * p.pad);
    case 'predefined':
      return nonNeg(w - 2 * p.predefinedInset - 2 * p.pad);
    case 'data':
      // Ограничивает ближняя наклонная сторона: сдвиг зависит от высоты над центром.
      return nonNeg(w - p.dataSkew - (2 * p.dataSkew * y) / h - 2 * p.pad);
    case 'terminator': {
      // Полуокружности радиуса r = h/2 на торцах.
      const r = h / 2;
      if (y >= r) return 0;
      return nonNeg(w - 2 * (r - Math.sqrt(r * r - y * y)) - 2 * p.pad);
    }
    case 'decision':
      return nonNeg(w * (1 - (2 * y) / h) - 2 * p.pad);
    case 'preparation':
      return nonNeg(w - 2 * p.preparationInset * ((2 * y) / h) - 2 * p.pad);
    case 'loop-open':
    case 'loop-close':
      // Срез loopCut по обеим осям: внутри него для данной высоты.
      return nonNeg(w - 2 * Math.max(0, p.loopCut - (h / 2 - y)) - 2 * p.pad);
    case 'connector': {
      // Окружность диаметра h: ширина хорды на высоте y.
      const r = h / 2;
      return nonNeg(2 * Math.sqrt(Math.max(0, r * r - y * y)) - 2 * p.pad);
    }
    case 'comment':
      return nonNeg(w - p.commentBracket - 2 * p.pad);
  }
}
