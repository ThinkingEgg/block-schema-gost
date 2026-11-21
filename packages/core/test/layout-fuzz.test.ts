import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkLayout, layoutScheme, type Diagnostic } from '../src/index';
import { arbDocument } from './arbitraries';

function errorsOf(diagnostics: Diagnostic[]): Diagnostic[] {
  return diagnostics.filter((d) => d.severity === 'error');
}

describe('генеративные тесты раскладки', () => {
  it('для любого корректного документа checkLayout не даёт ошибок ни в одной схеме', () => {
    fc.assert(
      fc.property(arbDocument(), (doc) => {
        for (const scheme of doc.schemes) {
          const found = errorsOf(checkLayout(layoutScheme(doc, scheme.id)));
          if (found.length > 0) {
            throw new Error(
              `схема ${scheme.id}: ${found.map((d) => `[${d.code}] ${d.message}`).join('; ')}`,
            );
          }
        }
      }),
      { numRuns: 150 },
    );
  });

  it('раскладка детерминирована для случайных документов', () => {
    fc.assert(
      fc.property(arbDocument(), (doc) => {
        for (const scheme of doc.schemes) {
          expect(layoutScheme(doc, scheme.id)).toEqual(layoutScheme(doc, scheme.id));
        }
      }),
      { numRuns: 50 },
    );
  });
});
