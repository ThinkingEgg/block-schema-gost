import { describe, expect, it } from 'vitest';
import { parse, type GostDocument } from '@gost/core';
import { PAGE_PADDING_MM, renderScheme } from '../src/store/derive';
import { NEW_DOCUMENT_TEXT } from '../src/store/template';

function docOf(text: string): GostDocument {
  const result = parse(text);
  if (result.document === undefined) throw new Error('текст не разбирается');
  return result.document;
}

describe('renderScheme', () => {
  it('SVG имеет viewBox с полями вокруг раскладки', () => {
    const doc = docOf(NEW_DOCUMENT_TEXT);
    const rendered = renderScheme(doc, doc.schemes[0].id);
    const match = /viewBox="(\S+) (\S+) (\S+) (\S+)"/.exec(rendered.svg);
    expect(match).not.toBeNull();
    const [, x, y, w, h] = (match as RegExpExecArray).map(Number);
    const p = PAGE_PADDING_MM;
    expect(x).toBeCloseTo(-p, 3);
    expect(y).toBeCloseTo(-p, 3);
    expect(w).toBeCloseTo(rendered.layout.width + 2 * p, 3);
    expect(h).toBeCloseTo(rendered.layout.height + 2 * p, 3);
  });

  it('результат мемоизируется по документу и схеме', () => {
    const doc = docOf(NEW_DOCUMENT_TEXT);
    const first = renderScheme(doc, doc.schemes[0].id);
    expect(renderScheme(doc, doc.schemes[0].id)).toBe(first);
  });

  it('неизвестная схема заменяется первой', () => {
    const doc = docOf(NEW_DOCUMENT_TEXT);
    expect(renderScheme(doc, 'нет-такой').schemeId).toBe(doc.schemes[0].id);
  });
});
