import type { IfBlock } from '../model/types';
import { t } from '../text/strings';
import type { Ctx, Frame } from './frame';
import { emptyFrame } from './frame';
import { flow, seg } from './lines';
import { labelOf, widenByLabel } from './labels';
import { connectorSymbol, placeSymbol } from './symbols';
import type { SlotOwner } from './sequence';
import { hSlot, keyOf } from './slots';

/** Единственный переход в «да» ветвления без else (раздел 7.3, последняя строка таблицы). */
export interface VertexJump {
  jumpId: string; // id блока перехода внутри then
  side: 'left' | 'right'; // break и return — вправо, continue — влево
  site: string; // посадочное место перехода
  direct: boolean; // true — прямая линия из вершины; false — соединитель на отрезке hStub
  owner: SlotOwner; // контейнер then: единственный блок (переход) — точка вставки перед ним (7.9)
}

/**
 * Ветвление, у которого «да» — один переход без символа (раздел 7.3). «Да» уходит из вершины ромба,
 * «нет» — вниз (нормальный выход). Прямая линия выходит из вершины; иначе из вершины отходит
 * горизонтальный отрезок hStub (длиннее подписи «да») и в его конце стоит соединитель.
 */
export function vertexIfFrame(ctx: Ctx, block: IfBlock, text: string, v: VertexJump): Frame {
  const { p } = ctx;
  const a = p.a;
  const b = p.b;
  const cy = a / 2;
  const symId = `sym-${block.id}`;
  const sign = v.side === 'right' ? 1 : -1;
  const dec = placeSymbol(ctx, symId, 'decision', block.id, text, 0);
  dec.expectedExitLabels = 2;

  const out = emptyFrame(a, true);
  out.entry = 'symbol';
  out.exit = 'symbol';
  out.symbols.push(dec);
  out.left = b / 2;
  out.right = b / 2;

  const yes = t('yes', ctx.lang);
  const no = t('no', ctx.lang);
  const vertexX = (sign * b) / 2;
  if (v.direct) {
    out.pending.push({
      n: 0,
      site: v.site,
      route: {
        jumpId: v.jumpId,
        owner: symId,
        pts: [{ x: vertexX, y: cy }],
        startKind: 'symbol',
        slot: keyOf(v.owner, 0),
      },
    });
  } else {
    // Отрезок hStub, но не короче, чем нужно, чтобы соединитель не задел подпись «да».
    const labelWidth = ctx.m.width(yes, ctx.fontSize);
    const stub = Math.max(p.hStub, 1 + labelWidth + p.hGap / 2);
    const n = ctx.nextLabel++;
    const d = p.connectorD;
    const stubEnd = sign * (b / 2 + stub);
    out.lines.push(flow(seg({ x: vertexX, y: cy }, { x: stubEnd, y: cy }), 'symbol', 'symbol'));
    // Точка вставки перед переходом — на горизонтальном отрезке от вершины к соединителю (7.9, исключение).
    hSlot(out, keyOf(v.owner, 0), cy, vertexX, stubEnd);
    const cx = sign > 0 ? b / 2 + stub : -b / 2 - stub - d;
    out.symbols.push(connectorSymbol(ctx, `conn-${n}-src`, n, cx, cy - d / 2, v.jumpId));
    out.pending.push({ n, site: v.site });
    if (sign > 0) out.right = Math.max(out.right, b / 2 + stub + d);
    else out.left = Math.max(out.left, b / 2 + stub + d);
  }

  const yesLabel =
    sign > 0
      ? labelOf(ctx, symId, yes, b / 2 + 1, cy - 0.5, 'start', 'exit')
      : labelOf(ctx, symId, yes, -b / 2 - 1, cy - 0.5, 'end', 'exit');
  const noLabel = labelOf(ctx, symId, no, 1, a + ctx.fontSize + 0.5, 'start', 'exit');
  // «нет» подписано ниже нижнего выхода: линии под выходом (слияния, полосы) ставим ниже подписи.
  out.hang = ctx.fontSize + 1;
  out.labels.push(yesLabel, noLabel);
  widenByLabel(out, yesLabel, ctx.m);
  widenByLabel(out, noLabel, ctx.m);
  return out;
}
