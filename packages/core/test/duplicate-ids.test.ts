import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, fromJSON } from '../src/index';

/** Диагностики для JSON-документа с данными схемами; документа быть не должно. */
function diagnosticsOf(schemes: unknown[]) {
  const result = fromJSON(JSON.stringify({ settings: DEFAULT_SETTINGS, schemes }));
  expect(result).not.toHaveProperty('document');
  return result.diagnostics;
}

describe('MODEL-DUPLICATE-ID', () => {
  it('два блока с одинаковым id: одна диагностика на повтор', () => {
    const diagnostics = diagnosticsOf([
      {
        id: 's1',
        kind: 'algorithm',
        name: 'A',
        body: [
          { id: 'b1', kind: 'process', text: 'x' },
          { id: 'b1', kind: 'process', text: 'y' },
        ],
      },
    ]);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'MODEL-DUPLICATE-ID',
        blockId: 'b1',
        message: expect.stringContaining('b1'),
      }),
    ]);
  });

  it('три вхождения одного id: две диагностики', () => {
    const diagnostics = diagnosticsOf([
      {
        id: 's1',
        kind: 'algorithm',
        name: 'A',
        body: [
          { id: 'b1', kind: 'process', text: 'x' },
          { id: 'b1', kind: 'process', text: 'y' },
          { id: 'b1', kind: 'process', text: 'z' },
        ],
      },
    ]);
    expect(diagnostics.map((d) => d.code)).toEqual(['MODEL-DUPLICATE-ID', 'MODEL-DUPLICATE-ID']);
  });

  it('id схемы совпадает с id блока', () => {
    const diagnostics = diagnosticsOf([
      {
        id: 's1',
        kind: 'algorithm',
        name: 'A',
        body: [{ id: 's1', kind: 'process', text: 'x' }],
      },
    ]);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'MODEL-DUPLICATE-ID', blockId: 's1' }),
    ]);
  });

  it('id варианта switch совпадает с id блока внутри другой схемы', () => {
    const diagnostics = diagnosticsOf([
      {
        id: 's1',
        kind: 'algorithm',
        name: 'A',
        body: [
          {
            id: 'b1',
            kind: 'switch',
            expr: 'k',
            cases: [{ id: 'b2', value: '1', body: [{ id: 'b3', kind: 'process', text: 'x' }] }],
          },
        ],
      },
      {
        id: 's2',
        kind: 'function',
        name: 'f',
        body: [{ id: 'b2', kind: 'process', text: 'y' }],
      },
    ]);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'MODEL-DUPLICATE-ID', blockId: 'b2' }),
    ]);
  });

  it('уникальные id в документе — диагностик нет', () => {
    const result = fromJSON(
      JSON.stringify({
        settings: DEFAULT_SETTINGS,
        schemes: [
          {
            id: 's1',
            kind: 'algorithm',
            name: 'A',
            body: [{ id: 'b1', kind: 'process', text: 'x' }],
          },
        ],
      }),
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.document).toBeDefined();
  });
});
