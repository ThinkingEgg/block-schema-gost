import type { Block, SwitchBlock } from '../model/types';
import type { TextLabel } from '../geometry/types';
import { t } from '../text/strings';
import type { Ctx, Frame } from './frame';
import { absorb, emptyFrame } from './frame';
import { flow, seg } from './lines';
import { jumpFrame, landing, takeSite } from './jumps';
import { placeSymbol } from './symbols';
import { sequence, type SlotOwner } from './sequence';
import { bodyEnd, bodyEntry, endReachable, newOwner, noOwner, type LoopSlots } from './slots';

type Compose = (blocks: Block[], owner: SlotOwner) => Frame;

interface Column {
  frame: Frame;
  label: string;
  caseId: string | undefined; // undefined — колонка «иначе»
  fall: boolean; // колонка заканчивается проваливанием в следующую
  x: number;
  yCol: number;
  receivesFall: boolean;
  sl: LoopSlots; // точки вставки тела колонки (раздел 7.9)
  fallSpan?: [number, number]; // отрезок проваливания от конца тела (относительно yCol)
}

/** Завершающий `break` варианта — обычный конец колонки (раздел 7.6): его не рисуем. */
function dropTrailingBreak(body: Block[]): { body: Block[]; trailing: boolean } {
  const last = body[body.length - 1];
  if (last !== undefined && last.kind === 'break') {
    return { body: body.slice(0, -1), trailing: true };
  }
  return { body, trailing: false };
}

function take(frame: Frame, site: string): number[] {
  const { taken, rest } = takeSite(frame.pending, site);
  frame.pending = rest;
  return taken;
}

/**
 * `switch` (раздел 7.6): ромб, шина на yBus = a + vGap/2, колонка на каждый `вариант` и одна «иначе»;
 * слияние под колонками. `fallthrough` — переход к колонке i+1 через соединители (раздел 7.7).
 */
export function switchFrame(
  ctx: Ctx,
  block: SwitchBlock,
  exprText: string,
  caseText: (value: string) => string,
  compose: Compose,
): Frame {
  const { p } = ctx;
  const a = p.a;
  const b = p.b;
  const mo = p.mergeOffset;
  const D = p.connectorD;
  const id = block.id;
  const out = emptyFrame(0, true);
  out.entry = 'symbol';
  out.left = b / 2;
  out.right = b / 2;
  const nCols = block.cases.length + 1;
  const dec = placeSymbol(ctx, `sym-${id}`, 'decision', id, exprText, 0);
  dec.expectedExitLabels = nCols;
  out.symbols.push(dec);

  // Тела колонок в порядке обхода: варианты, затем «иначе».
  const cols: Column[] = block.cases.map((c) => {
    const { body, trailing } = dropTrailingBreak(c.body);
    const owner = newOwner(ctx, c.id, 'body');
    const sl: LoopSlots = {
      owner,
      n: c.body.length,
      dropped: body.length !== c.body.length,
      endOk: endReachable(c.body),
    };
    let frame = compose(body, owner);
    const fall = c.fallthrough === true && !trailing && frame.hasExit;
    const fallSpan: [number, number] | undefined = fall
      ? [frame.height, frame.height + ctx.p.vGap]
      : undefined;
    if (fall) {
      frame = sequence(ctx, [frame, jumpFrame(ctx, c.id, `case:${c.id}:fall`)]);
    }
    return {
      frame,
      label: caseText(c.value),
      caseId: c.id,
      fall,
      x: 0,
      yCol: 0,
      receivesFall: false,
      sl,
      fallSpan,
    };
  });
  {
    const defaultBody = block.default ?? [];
    const { body } = dropTrailingBreak(defaultBody);
    // Колонка «иначе» без default в модели — не контейнер: точек вставки нет (раздел 7.6, 7.9).
    const owner = block.default === undefined ? noOwner() : newOwner(ctx, block.id, 'default');
    const sl: LoopSlots = {
      owner,
      n: defaultBody.length,
      dropped: body.length !== defaultBody.length,
      endOk: endReachable(defaultBody),
    };
    cols.push({
      frame: compose(body, owner),
      label: t('otherwise', ctx.lang),
      caseId: undefined,
      fall: false,
      x: 0,
      yCol: 0,
      receivesFall: false,
      sl,
    });
  }
  cols.forEach((col, i) => {
    const prev = cols[i - 1];
    col.receivesFall = prev !== undefined && prev.fall;
  });

  // Горизонтальные позиции колонок (раздел 7.6): вертикаль, подпись справа, hGap между колонками.
  const rightExt = (col: Column): number =>
    Math.max(col.frame.right, 1 + ctx.m.width(col.label, ctx.fontSize));
  const leftExt = (col: Column): number =>
    col.receivesFall ? Math.max(col.frame.left, p.hStub + D) : col.frame.left;
  cols.forEach((col, i) => {
    col.x = i === 0 ? 0 : cols[i - 1].x + rightExt(cols[i - 1]) + leftExt(col) + p.hGap;
  });

  const yBus = a + p.vGap / 2;

  // Колонки: вход, тело, посадочный отрезок «fall» (если колонка получает проваливание).
  cols.forEach((col, i) => {
    if (i === 0) {
      // Колонка 0 продолжает линию из ромба; шина отходит от этой линии.
      col.yCol = yBus + p.vGap;
      out.lines.push(flow(seg({ x: 0, y: a }, { x: 0, y: col.yCol }), 'symbol', col.frame.entry));
      bodyEntry(out, col.sl, 0, a, col.yCol);
    } else if (col.receivesFall) {
      const ns = take(out, `case:${cols[i - 1].caseId}:fall`);
      const L = landing(ctx, ns, true, 'line');
      absorb(out, L, col.x, yBus);
      col.yCol = yBus + L.height + p.vGap;
      bodyEntry(out, col.sl, col.x, yBus + L.height, col.yCol);
      out.lines.push(
        flow(
          seg({ x: col.x, y: yBus + L.height }, { x: col.x, y: col.yCol }),
          'free',
          col.frame.entry,
        ),
      );
    } else {
      col.yCol = yBus + p.vGap;
      out.lines.push(
        flow(seg({ x: col.x, y: yBus }, { x: col.x, y: col.yCol }), 'line', col.frame.entry),
      );
    }
    if (i !== 0 && !col.receivesFall) bodyEntry(out, col.sl, col.x, yBus, col.yCol);
    absorb(out, col.frame, col.x, col.yCol);
    // Проваливание: конец тела — отрезок до перехода fall (его точка вставки — перед ним).
    if (col.fallSpan !== undefined) {
      bodyEnd(out, col.sl, col.x, col.yCol + col.fallSpan[0], col.yCol + col.fallSpan[1]);
    }
  });
  const last = cols[cols.length - 1];
  out.lines.push(flow(seg({ x: 0, y: yBus }, { x: last.x, y: yBus }), 'line', 'line'));

  // Подписи вариантов: справа от вертикали колонки в 1 мм (раздел 7.6).
  for (const col of cols) {
    const lbl: TextLabel = {
      text: col.label,
      x: col.x + 1,
      y: yBus + ctx.fontSize + 0.5,
      anchor: 'start',
      fontSize: ctx.fontSize,
      forSymbolId: `sym-${id}`,
      role: 'case',
    };
    out.labels.push(lbl);
  }

  const exits = cols.map((c, i) => ({ c, i })).filter(({ c }) => c.frame.hasExit);
  const bottomOf = (c: Column): number => c.yCol + (c.frame.hasExit ? c.frame.height : 0);
  if (exits.length === 0) {
    const maxBottom = Math.max(...cols.map((c) => c.yCol + c.frame.height));
    const ns = take(out, `switch:${id}:break`);
    out.hasExit = ns.length > 0;
    out.exit = 'free';
    out.height = maxBottom;
    if (ns.length > 0) {
      const top = maxBottom + p.vGap / 2;
      const L = landing(ctx, ns, false);
      absorb(out, L, 0, top);
      out.height = top + L.height;
    }
  } else {
    // Слияние ниже низа всех колонок, в том числе не выходящих (их соединители не должны задеть линии).
    const hang = Math.max(...cols.map((c) => c.frame.hang));
    const yM = Math.max(...cols.map((c) => c.yCol + c.frame.height)) + Math.max(p.vGap / 2, hang);
    const R = exits[exits.length - 1];
    const col0Exit = cols[0].frame.hasExit;
    for (const { c, i } of exits) {
      if (i === 0 || i === R.i) continue;
      out.lines.push(
        flow(seg({ x: c.x, y: bottomOf(c) }, { x: c.x, y: yM }), c.frame.exit, 'line'),
      );
    }
    // Конец каждой колонки с выходом — до слияния.
    for (const { c } of exits) bodyEnd(out, c.sl, c.x, bottomOf(c), yM);
    if (R.i === 0) {
      out.lines.push(
        flow(seg({ x: 0, y: bottomOf(cols[0]) }, { x: 0, y: yM + mo }), cols[0].frame.exit, 'free'),
      );
    } else {
      out.lines.push(
        flow(
          [
            { x: R.c.x, y: bottomOf(R.c) },
            { x: R.c.x, y: yM },
            { x: 0, y: yM },
          ],
          R.c.frame.exit,
          'line',
          true,
        ),
      );
      if (col0Exit) {
        out.lines.push(
          flow(
            seg({ x: 0, y: bottomOf(cols[0]) }, { x: 0, y: yM + mo }),
            cols[0].frame.exit,
            'free',
          ),
        );
      } else {
        out.lines.push(flow(seg({ x: 0, y: yM }, { x: 0, y: yM + mo }), 'line', 'free'));
      }
    }
    out.height = yM + mo;
    out.hasExit = true;
    out.exit = 'free';
    out.height = breakLandingSwitch(ctx, out, id, yM + mo);
  }

  out.left = Math.max(out.left, cols[0].frame.left);
  out.right = Math.max(out.right, ...cols.map((c) => c.x + rightExt(c)));
  return out;
}

/** Посадочный отрезок «break» под слиянием switch (раздел 7.7). Возвращает низ фрейма. */
function breakLandingSwitch(ctx: Ctx, out: Frame, id: string, exitY: number): number {
  const ns = take(out, `switch:${id}:break`);
  if (ns.length === 0) return exitY;
  const L = landing(ctx, ns, true, 'free');
  absorb(out, L, 0, exitY);
  out.left = Math.max(out.left, L.left);
  return exitY + L.height;
}
