import type { Block, IfBlock } from '../model/types';
import { t } from '../text/strings';
import type { Ctx, Frame } from './frame';
import { absorb, emptyFrame } from './frame';
import { flow, seg } from './lines';
import { placeSymbol } from './symbols';
import type { SlotOwner } from './sequence';
import { bodyEnd, bodyEntry, endReachable, newOwner, type LoopSlots } from './slots';
import { widenByLabel } from './labels';

type Compose = (blocks: Block[], owner: SlotOwner) => Frame;

type Label = Frame['labels'][number];

function exitLabel(
  ctx: Ctx,
  forSymbolId: string,
  text: string,
  x: number,
  y: number,
  anchor: 'start' | 'end',
): Label {
  return { text, x, y, anchor, fontSize: ctx.fontSize, forSymbolId, role: 'exit' };
}

/**
 * Ветвление `if` (раздел 7.3). Протяжённости фрейма учитывают подписи «да»/«нет»: соседние колонки,
 * обходы и полосы не должны попасть в их прямоугольники (GOST-LABEL-OVERLAP).
 */
export function ifFrame(ctx: Ctx, block: IfBlock, text: string, compose: Compose): Frame {
  const out = ifLayout(ctx, block, text, compose);
  for (const label of out.labels) widenByLabel(out, label, ctx.m);
  return out;
}

/** Колонка ветки: ось x относительно оси ромба; empty — тело пусто (линия идёт сама). */
interface Column {
  frame: Frame;
  x: number;
  empty: boolean;
  sl: LoopSlots; // точки вставки контейнера ветки (раздел 7.9)
}

/**
 * Ветвление `if` (раздел 7.3). Четыре варианта по таблице: есть else (две колонки, при инверсии
 * поменяны местами), нет else (тело вниз с обходом справа; при инверсии тело справа, «нет» — вниз).
 * Особый случай «один переход» не выделяется: он раскладывается по общим правилам.
 */
function ifLayout(ctx: Ctx, block: IfBlock, text: string, compose: Compose): Frame {
  const { p } = ctx;
  const a = p.a;
  const b = p.b;
  const cy = a / 2;
  const colTop = a + p.vGap;
  const symId = `sym-${block.id}`;
  const dec = placeSymbol(ctx, symId, 'decision', block.id, text, 0);
  dec.expectedExitLabels = 2;

  const out = emptyFrame(0, true);
  out.entry = 'symbol';
  out.symbols.push(dec);
  out.left = b / 2;
  out.right = b / 2;
  const yes = t('yes', ctx.lang);
  const no = t('no', ctx.lang);
  const invert = block.invert === true;

  // Порядок вызова compose — then, затем else: это порядок обхода для нумерации переходов.
  const thenOwner = newOwner(ctx, block.id, 'then');
  const thenSl: LoopSlots = {
    owner: thenOwner,
    n: block.then.length,
    dropped: false,
    endOk: endReachable(block.then),
  };
  const thenF = compose(block.then, thenOwner);
  const thenEmpty = block.then.length === 0;
  const elseOwner = block.else !== undefined ? newOwner(ctx, block.id, 'else') : undefined;
  const elseSl: LoopSlots | undefined =
    block.else !== undefined && elseOwner !== undefined
      ? { owner: elseOwner, n: block.else.length, dropped: false, endOk: endReachable(block.else) }
      : undefined;
  const elseF =
    block.else !== undefined && elseOwner !== undefined ? compose(block.else, elseOwner) : null;

  if (block.else !== undefined && elseF !== null) {
    const elseEmpty = block.else.length === 0;
    const bypassMin = b / 2 + p.hStub;
    const leftIsThen = !invert;
    const leftF = leftIsThen ? thenF : elseF;
    const rightF = leftIsThen ? elseF : thenF;
    const left: Column = {
      frame: leftF,
      x: -Math.max(bypassMin, leftF.right + p.hGap / 2),
      empty: leftIsThen ? thenEmpty : elseEmpty,
      sl: leftIsThen ? thenSl : (elseSl as LoopSlots),
    };
    const right: Column = {
      frame: rightF,
      x: Math.max(bypassMin, rightF.left + p.hGap / 2),
      empty: leftIsThen ? elseEmpty : thenEmpty,
      sl: leftIsThen ? (elseSl as LoopSlots) : thenSl,
    };
    twoColumns(ctx, out, { left, right, cy, colTop });
    const leftLabel = leftIsThen ? yes : no;
    const rightLabel = leftIsThen ? no : yes;
    out.labels.push(
      exitLabel(ctx, symId, leftLabel, -b / 2 - 1, cy - 0.5, 'end'),
      exitLabel(ctx, symId, rightLabel, b / 2 + 1, cy - 0.5, 'start'),
    );
    return out;
  }

  // Таблица 7.3: тело без нормального выхода (завершено переходом) уходит вправо, как при инверсии;
  // инверсия этого случая возвращает тело вниз, а «нет» — обходом справа.
  const bodyRight = invert !== !thenF.hasExit;
  if (!bodyRight) {
    downBody(ctx, out, { body: thenF, colTop, cy, sl: thenSl });
    out.labels.push(
      exitLabel(ctx, symId, yes, 1, a + ctx.fontSize + 0.5, 'start'),
      exitLabel(ctx, symId, no, b / 2 + 1, cy - 0.5, 'start'),
    );
    return out;
  }

  rightBody(ctx, out, { body: thenF, empty: thenEmpty, colTop, cy, sl: thenSl });
  out.labels.push(
    exitLabel(ctx, symId, yes, b / 2 + 1, cy - 0.5, 'start'),
    exitLabel(ctx, symId, no, 1, a + ctx.fontSize + 0.5, 'start'),
  );
  return out;
}

/** Две колонки (раздел 7.3): выходы из вершин влево и вправо, слияние под ромбом на yM. */
function twoColumns(
  ctx: Ctx,
  out: Frame,
  c: { left: Column; right: Column; cy: number; colTop: number },
): void {
  const { p } = ctx;
  const { left, right, cy, colTop } = c;
  const b = p.b;
  const mo = p.mergeOffset;
  const exitBottom = (col: Column): number =>
    col.frame.hasExit ? colTop + (col.empty ? 0 : col.frame.height) : Number.NEGATIVE_INFINITY;

  for (const col of [left, right]) {
    if (col.empty) continue;
    absorb(out, col.frame, col.x, colTop);
  }
  // Линии входа в непустые колонки: из вершины горизонтально до оси колонки, затем вниз.
  const inLine = (vx: number, col: Column): void => {
    if (col.empty) return;
    out.lines.push(
      flow(
        [
          { x: vx, y: cy },
          { x: col.x, y: cy },
          { x: col.x, y: colTop },
        ],
        'symbol',
        col.frame.entry,
      ),
    );
  };
  inLine(-b / 2, left);
  inLine(b / 2, right);
  bodyEntry(out, left.sl, left.x, cy, colTop);
  bodyEntry(out, right.sl, right.x, cy, colTop);

  if (!left.frame.hasExit && !right.frame.hasExit) {
    out.height = Math.max(colTop + left.frame.height, colTop + right.frame.height);
    out.hasExit = false;
    out.exit = 'free';
    out.left = Math.max(out.left, -left.x + left.frame.left);
    out.right = Math.max(out.right, right.x + right.frame.right);
    return;
  }

  // Слияние ниже низа всех колонок, в том числе не выходящих (их соединители не должны задеть линии).
  const hang = Math.max(left.frame.hang, right.frame.hang);
  const yM =
    Math.max(colTop + left.frame.height, colTop + right.frame.height, colTop) +
    Math.max(p.vGap / 2, hang);
  const bottom = yM + 2 * mo;
  const leftExits = left.frame.hasExit;
  const rightExits = right.frame.hasExit;
  // Конец колонки: до слияния (левая — до угла yM, правая — до точки слияния yM + mo).
  if (leftExits) bodyEnd(out, left.sl, left.x, left.empty ? cy : exitBottom(left), yM);
  if (rightExits) {
    bodyEnd(out, right.sl, right.x, right.empty ? cy : exitBottom(right), leftExits ? yM + mo : yM);
  }

  if (leftExits) {
    const pts = left.empty
      ? [
          { x: -b / 2, y: cy },
          { x: left.x, y: cy },
          { x: left.x, y: yM },
        ]
      : [
          { x: left.x, y: exitBottom(left) },
          { x: left.x, y: yM },
        ];
    out.lines.push(
      flow(
        [...pts, { x: 0, y: yM }, { x: 0, y: bottom }],
        left.empty ? 'symbol' : left.frame.exit,
        'free',
      ),
    );
  }
  if (rightExits) {
    const start = right.empty ? { x: b / 2, y: cy } : { x: right.x, y: exitBottom(right) };
    const pts = right.empty ? [start, { x: right.x, y: cy }] : [start];
    if (leftExits) {
      // Слияние: вниз до yM + mo, влево до оси со стрелкой, конец — на линии левой колонки.
      out.lines.push(
        flow(
          [...pts, { x: right.x, y: yM + mo }, { x: 0, y: yM + mo }],
          right.empty ? 'symbol' : right.frame.exit,
          'line',
        ),
      );
    } else {
      out.lines.push(
        flow(
          [...pts, { x: right.x, y: yM }, { x: 0, y: yM }, { x: 0, y: bottom }],
          right.empty ? 'symbol' : right.frame.exit,
          'free',
        ),
      );
    }
  }
  out.height = bottom;
  out.hasExit = true;
  out.exit = 'free';
  out.left = Math.max(out.left, -left.x + (left.empty ? 0 : left.frame.left));
  out.right = Math.max(out.right, right.x + (right.empty ? 0 : right.frame.right));
}

/**
 * Тело под ромбом и обход справа (раздел 7.3, «Вниз + обход справа»). Тело — на оси под ромбом;
 * обход — от правой вершины вправо до xB, вниз до yM, влево со стрелкой к линии тела.
 */
function downBody(
  ctx: Ctx,
  out: Frame,
  c: { body: Frame; colTop: number; cy: number; sl: LoopSlots },
): void {
  const { p } = ctx;
  const { body, colTop, cy } = c;
  const a = p.a;
  const b = p.b;
  const mo = p.mergeOffset;
  absorb(out, body, 0, colTop);
  out.lines.push(flow(seg({ x: 0, y: a }, { x: 0, y: colTop }), 'symbol', body.entry));
  bodyEntry(out, c.sl, 0, a, colTop);
  const bodyBottom = colTop + body.height;
  // Слияние ниже подписей, свисающих из тела (GOST-LABEL-OVERLAP), иначе не меньше vGap/2.
  const yM = bodyBottom + Math.max(p.vGap / 2, body.hang);
  // Конец тела — до точки слияния обхода (yM); пустое тело — путь из вершины до слияния.
  if (c.sl.n === 0 || body.hasExit) bodyEnd(out, c.sl, 0, c.sl.n === 0 ? a : bodyBottom, yM);
  const bottom = yM + mo;
  const xB = Math.max(b / 2 + p.hStub, body.right + p.hGap);
  const bypass = [
    { x: b / 2, y: cy },
    { x: xB, y: cy },
    { x: xB, y: yM },
  ];
  if (body.hasExit) {
    out.lines.push(flow(seg({ x: 0, y: bodyBottom }, { x: 0, y: bottom }), body.exit, 'free'));
    out.lines.push(flow([...bypass, { x: 0, y: yM }], 'symbol', 'line'));
  } else {
    out.lines.push(flow([...bypass, { x: 0, y: yM }, { x: 0, y: bottom }], 'symbol', 'free'));
  }
  out.height = bottom;
  out.hasExit = true;
  out.exit = 'free';
  out.right = Math.max(out.right, xB, body.right);
  out.left = Math.max(out.left, body.left);
}

/**
 * Инверсия без else: тело справа на колонке xR, «нет» — пустой путь вниз (раздел 7.3).
 */
function rightBody(
  ctx: Ctx,
  out: Frame,
  c: { body: Frame; empty: boolean; colTop: number; cy: number; sl: LoopSlots },
): void {
  const { p } = ctx;
  const { body, empty, colTop, cy } = c;
  const a = p.a;
  const b = p.b;
  const mo = p.mergeOffset;
  const xR = Math.max(b / 2 + p.hStub, body.left + p.hGap / 2);
  bodyEntry(out, c.sl, xR, cy, colTop);
  const bodyBottom = empty ? colTop : colTop + body.height;
  // Слияние ниже подписей, свисающих из тела (GOST-LABEL-OVERLAP), иначе не меньше vGap/2.
  const yM = bodyBottom + Math.max(p.vGap / 2, body.hang);
  // Конец тела — до точки слияния с линией «нет» (yM + mo); пустое тело — путь от вершины.
  if (empty) bodyEnd(out, c.sl, xR, cy, yM + mo);
  else if (body.hasExit) bodyEnd(out, c.sl, xR, bodyBottom, yM + mo);
  const bottom = yM + 2 * mo;
  if (!empty) {
    absorb(out, body, xR, colTop);
    out.lines.push(
      flow(
        [
          { x: b / 2, y: cy },
          { x: xR, y: cy },
          { x: xR, y: colTop },
        ],
        'symbol',
        body.entry,
      ),
    );
  }
  if (empty || body.hasExit) {
    const start = empty ? { x: b / 2, y: cy } : { x: xR, y: bodyBottom };
    const pts = empty ? [start, { x: xR, y: cy }] : [start];
    out.lines.push(
      flow(
        [...pts, { x: xR, y: yM + mo }, { x: 0, y: yM + mo }],
        empty ? 'symbol' : body.exit,
        'line',
      ),
    );
  }
  out.lines.push(flow(seg({ x: 0, y: a }, { x: 0, y: bottom }), 'symbol', 'free'));
  out.height = bottom;
  out.hasExit = true;
  out.exit = 'free';
  out.right = Math.max(out.right, xR + (empty ? 0 : body.right));
  out.left = Math.max(out.left, b / 2);
}
