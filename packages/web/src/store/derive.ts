import {
  checkLayout,
  layoutScheme,
  renderSvg,
  type Diagnostic,
  type GostDocument,
  type Layout,
} from '@gost/core';

/** Поле страницы вокруг схемы, мм: совпадает с padding в renderSvg (раздел 8). */
export const PAGE_PADDING_MM = 5;

export interface RenderedScheme {
  schemeId: string;
  layout: Layout;
  svg: string;
  /** Ошибки checkLayout; считаются только в режиме разработки (раздел 4.3). */
  internalErrors: Diagnostic[];
}

const cache = new WeakMap<GostDocument, Map<string, RenderedScheme>>();

/**
 * Раскладка и SVG схемы. Мемоизируется по ссылке на документ и идентификатору схемы.
 * Неизвестный идентификатор заменяется первой схемой документа.
 */
export function renderScheme(doc: GostDocument, schemeId: string): RenderedScheme {
  const scheme = doc.schemes.find((s) => s.id === schemeId) ?? doc.schemes[0];
  let perDoc = cache.get(doc);
  if (perDoc === undefined) {
    perDoc = new Map();
    cache.set(doc, perDoc);
  }
  const hit = perDoc.get(scheme.id);
  if (hit !== undefined) return hit;

  const layout = layoutScheme(doc, scheme.id);
  const svg = renderSvg(layout, { padding: PAGE_PADDING_MM, fitText: true });
  const internalErrors = import.meta.env.DEV
    ? checkLayout(layout).filter((d) => d.severity === 'error')
    : [];
  for (const error of internalErrors) {
    console.error('внутренняя ошибка раскладки', error.code, error.message);
  }
  const rendered: RenderedScheme = { schemeId: scheme.id, layout, svg, internalErrors };
  perDoc.set(scheme.id, rendered);
  return rendered;
}
