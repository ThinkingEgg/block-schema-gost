/**
 * Константы размеров (раздел 6). Все величины выражены через `a`.
 * Пропорции фигур подлежат сверке с ГОСТ 19.003-80; меняются только в этом файле.
 */

/** Множитель межстрочного шага: шаг = LINE_STEP · fontSize (раздел 4.5). */
export const LINE_STEP = 1.7;

export interface Profile {
  a: number;
  b: number;
  terminatorH: number; // 0.5a
  connectorD: number; // 0.5a
  predefinedInset: number; // 0.1b
  dataSkew: number; // 0.25a
  preparationInset: number; // 0.25a
  loopCut: number; // 0.25a
  vGap: number;
  hGap: number;
  hStub: number;
  mergeOffset: number;
  lineWidth: number; // 0.5
  thinLineWidth: number; // 0.25
  dash: [number, number]; // [3, 1.5]
  arrowLength: number; // 3
  arrowHalfWidth: number; // 1
  pad: number; // 1
  lineStep: number; // 1.7
  commentBracket: number; // 2
  commentMaxTextWidth: number; // 2b
}

export const SIZE_STEPS: readonly number[] = [15, 20];
export const FONT_SIZES: readonly number[] = [3.5, 2.5];
export const OUTPUT_WIDTH_FACTOR = 1.5;
export const MIN_OUTPUT_FONT = 1.8;

/** Профиль размеров для символа размера `a` (мм). */
export function profileFor(a: number): Profile {
  const b = 1.5 * a;
  return {
    a,
    b,
    terminatorH: 0.5 * a,
    connectorD: 0.5 * a,
    predefinedInset: 0.1 * b,
    dataSkew: 0.25 * a,
    preparationInset: 0.25 * a,
    loopCut: 0.25 * a,
    vGap: 0.5 * a,
    hGap: 0.5 * a,
    hStub: 0.5 * a,
    mergeOffset: 0.25 * a,
    lineWidth: 0.5,
    thinLineWidth: 0.25,
    dash: [3, 1.5],
    arrowLength: 3,
    arrowHalfWidth: 1,
    pad: 1,
    lineStep: LINE_STEP,
    commentBracket: 2,
    commentMaxTextWidth: 2 * b,
  };
}
