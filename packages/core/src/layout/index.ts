import type { Diagnostic, DocumentSettings, GostDocument, Scheme } from '../model/types';
import { profileFor } from '../geometry/profile';
import type { Layout } from '../geometry/types';
import { gostMeasurer, type TextMeasurer } from '../text/measure';
import type { Ctx, Frame } from './frame';
import type { Env } from './blocks';
import { schemeFrame } from './scheme';
import { finalize } from './finalize';
import { collidingJumps } from './direct';

/** Кандидаты (a, шрифт) по порядку (раздел 7.1). */
const AUTO_CANDIDATES: ReadonlyArray<readonly [number, number]> = [
  [15, 3.5],
  [15, 2.5],
  [20, 3.5],
  [20, 2.5],
];

/** Кандидаты для настроек размера: при фиксированном `a` перебирается только шрифт. */
function candidatesFor(settings: DocumentSettings): ReadonlyArray<readonly [number, number]> {
  if (typeof settings.size === 'number') {
    return [
      [settings.size, 3.5],
      [settings.size, 2.5],
    ];
  }
  return AUTO_CANDIDATES;
}

interface Attempt {
  layout: Layout;
  frame: Frame; // сырой фрейм схемы до сборки: по нему проверяются столкновения прямых линий
  misfit: Ctx['misfit'];
}

function build(
  doc: GostDocument,
  scheme: Scheme,
  a: number,
  fontSize: number,
  m: TextMeasurer,
  marks: ReadonlySet<string>,
): Attempt {
  const p = profileFor(a);
  const ctx: Ctx = {
    p,
    m,
    fontSize,
    schemeId: scheme.id,
    lang: doc.settings.language,
    misfit: [],
    nextLabel: 1,
    nextLoop: 1,
    nextSeq: 1,
    marks,
  };
  const env: Env = {
    settings: doc.settings,
    scheme,
    breakSite: undefined,
    contSite: undefined,
    breakDirect: false,
    contDirect: false,
  };
  const frame = schemeFrame(ctx, env, scheme);
  const layout = finalize(frame, { schemeId: scheme.id, a, b: p.b, fontSize }, m);
  return { layout, frame, misfit: ctx.misfit };
}

/**
 * Итерации раскладки (раздел 7.7): проход 1 считает все разрешённые переходы прямыми; переходы, чьи
 * прямые маршруты столкнулись с чем-либо, помечаются «через соединители», и раскладка повторяется.
 * Пометки только добавляются, поэтому цикл завершается не позже чем за число переходов + 1 проходов.
 */
function converge(
  doc: GostDocument,
  scheme: Scheme,
  a: number,
  fontSize: number,
  m: TextMeasurer,
): Attempt {
  const marks = new Set<string>();
  for (;;) {
    const attempt = build(doc, scheme, a, fontSize, m, marks);
    const failed = collidingJumps(attempt.frame, m).filter((id) => !marks.has(id));
    if (failed.length === 0) return attempt;
    for (const id of failed) marks.add(id);
  }
}

/**
 * Раскладка одной схемы документа (раздел 7). Детерминированна. Бросает Error, если схемы с таким id нет.
 * Если ни один кандидат размера не вмещает текст, берётся последний кандидат, а каждый непомещающийся
 * блок получает предупреждение GOST-TEXT-FIT (раздел 7.1).
 */
export function layoutScheme(
  doc: GostDocument,
  schemeId: string,
  measurer: TextMeasurer = gostMeasurer,
): Layout {
  const scheme = doc.schemes.find((s) => s.id === schemeId);
  if (scheme === undefined) throw new Error(`схема с идентификатором «${schemeId}» не найдена`);
  const candidates = candidatesFor(doc.settings);
  let last: Attempt | undefined;
  for (const [a, fontSize] of candidates) {
    const attempt = converge(doc, scheme, a, fontSize, measurer);
    if (attempt.misfit.length === 0) return attempt.layout;
    last = attempt;
  }
  if (last === undefined) throw new Error('пустой список кандидатов размера');
  const warnings: Diagnostic[] = last.misfit.map(({ symId, blockId }) => {
    const d: Diagnostic = {
      severity: 'warning',
      code: 'GOST-TEXT-FIT',
      message: `текст символа «${symId}» не помещается в символ даже при минимальном шрифте и наибольшем размере`,
    };
    if (blockId !== undefined) d.blockId = blockId;
    return d;
  });
  return { ...last.layout, diagnostics: [...last.layout.diagnostics, ...warnings] };
}
