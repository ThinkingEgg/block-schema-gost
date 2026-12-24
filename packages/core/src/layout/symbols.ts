import { MIN_OUTPUT_FONT, OUTPUT_WIDTH_FACTOR } from '../geometry/profile';
import { anchors, innerSpan, symbolSize } from '../geometry/shapes';
import type { PlacedSymbol, SymbolKind } from '../geometry/types';
import { commentSize, textBlockHeight, wrapForced, wrapInShape, wrapToWidth } from '../text/wrap';
import type { Ctx, Frame } from './frame';
import { emptyFrame } from './frame';

/** Перенос текста символа с учётом кандидата размера (раздел 7.1). Фиксирует непомещающиеся блоки. */
export function fitLines(
  ctx: Ctx,
  symId: string,
  blockId: string | undefined,
  text: string,
  kind: SymbolKind,
  w: number,
  h: number,
): string[] {
  const shaped = wrapInShape(text, kind, w, h, ctx.fontSize, ctx.m, ctx.p);
  if (shaped !== null) return shaped;
  ctx.misfit.push(blockId === undefined ? { symId } : { symId, blockId });
  return wrapForced(text, kind, w, h, ctx.fontSize, ctx.m, ctx.p);
}

/** Символ с центром на оси (x = 0), верх — на y = top. */
export function placeSymbol(
  ctx: Ctx,
  id: string,
  kind: Exclude<SymbolKind, 'comment' | 'connector'>,
  blockId: string | undefined,
  text: string,
  top: number,
): PlacedSymbol {
  const { w, h } = symbolSize(kind, ctx.p);
  const lines = text === '' ? [] : fitLines(ctx, id, blockId, text, kind, w, h);
  const sym: PlacedSymbol = {
    id,
    kind,
    x: -w / 2,
    y: top,
    w,
    h,
    textLines: lines,
    fontSize: ctx.fontSize,
  };
  if (blockId !== undefined) sym.blockId = blockId;
  return sym;
}

/** Подбираем размер до компоновки колонок, чтобы соседние ветви учитывали новые габариты. */
export function placeOutput(
  ctx: Ctx,
  blockId: string,
  text: string,
  canGrowScheme: boolean,
): PlacedSymbol {
  const { p, m, fontSize } = ctx;
  const id = `sym-${blockId}`;
  if (fontSize > 2.5) return placeSymbol(ctx, id, 'data', blockId, text, 0);

  const normal = wrapInShape(text, 'data', p.b, p.a, fontSize, m, p);
  if (normal !== null) {
    return {
      id,
      blockId,
      kind: 'data',
      x: -p.b / 2,
      y: 0,
      w: p.b,
      h: p.a,
      fontSize,
      textLines: normal,
    };
  }
  const w = p.b * OUTPUT_WIDTH_FACTOR;
  const expanded = {
    id,
    blockId,
    kind: 'data',
    x: -w / 2,
    y: 0,
    w,
    h: p.a,
    expandedOutput: true,
  } as const;
  // Сначала расширение при 2,5 мм. В auto даём шанс следующему размеру до уменьшения текста.
  for (let tenths = 25; tenths >= MIN_OUTPUT_FONT * 10; tenths--) {
    const size = tenths / 10;
    const lines = wrapInShape(text, 'data', w, p.a, size, m, p);
    if (lines !== null) return { ...expanded, fontSize: size, textLines: lines };
    if (canGrowScheme) return placeSymbol(ctx, id, 'data', blockId, text, 0);
  }

  // Длинные слова и явные переводы строк: сохраняем читаемый кегль и весь текст.
  const narrowest = innerSpan('data', w, p.a, p.a / 2, p);
  const lines = wrapToWidth(text, narrowest, MIN_OUTPUT_FONT, m);
  const h = Math.max(p.a, textBlockHeight(lines.length, MIN_OUTPUT_FONT) + 2 * p.pad);
  return { ...expanded, h, fontSize: MIN_OUTPUT_FONT, textLines: lines };
}

/** Фрейм одного символа с входом сверху и выходом снизу. */
export function symbolFrame(sym: PlacedSymbol): Frame {
  const f = emptyFrame(sym.h, true);
  f.entry = 'symbol';
  f.exit = 'symbol';
  f.symbols.push(sym);
  f.left = sym.w / 2;
  f.right = sym.w / 2;
  return f;
}

/**
 * Комментарий справа от символа блока (раздел 7.2): левый край на hGap от правого края символа,
 * по вертикали — по центру символа; штриховая выноска от правой точки символа до левой точки
 * комментария. Вызывается, если у блока есть comment.
 */
export function attachComment(
  ctx: Ctx,
  frame: Frame,
  blockId: string,
  text: string,
  blockSym: PlacedSymbol,
): void {
  const lines = wrapToWidth(text, ctx.p.commentMaxTextWidth, ctx.fontSize, ctx.m);
  const { w, h } = commentSize(lines, ctx.fontSize, ctx.m, ctx.p);
  const cy = blockSym.y + blockSym.h / 2;
  const x0 = blockSym.x + blockSym.w + ctx.p.hGap;
  const y0 = cy - h / 2;
  frame.symbols.push({
    id: `cmt-${blockId}`,
    kind: 'comment',
    blockId,
    x: x0,
    y: y0,
    w,
    h,
    textLines: lines,
    fontSize: ctx.fontSize,
  });
  frame.lines.push({
    id: `cmt-line-${blockId}`,
    points: [
      // правая точка подключения: у «Данных» — на наклонной стороне (раздел 6)
      { x: anchors(blockSym, ctx.p).right.x, y: cy },
      { x: x0, y: cy },
    ],
    arrow: false,
    role: 'comment',
    startsOn: 'symbol',
    endsOn: 'symbol',
  });
  frame.right = Math.max(frame.right, x0 + w);
}

/** Соединитель с меткой n (раздел 7.7): окружность D × D, метка — номер пары. */
export function connectorSymbol(
  ctx: Ctx,
  id: string,
  n: number,
  x: number,
  y: number,
  blockId?: string,
): PlacedSymbol {
  const d = ctx.p.connectorD;
  const sym: PlacedSymbol = {
    id,
    kind: 'connector',
    x,
    y,
    w: d,
    h: d,
    textLines: [String(n)],
    fontSize: ctx.fontSize,
  };
  if (blockId !== undefined) sym.blockId = blockId;
  return sym;
}
