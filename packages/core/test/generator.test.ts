import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  fromJSON,
  parse,
  print,
  toJSON,
  validateDocument,
  type Block,
  type GostDocument,
} from '../src/index';
import { arbDocument } from './arbitraries';

const NUM_RUNS = 200;

const BLOCK_KINDS = [
  'process',
  'input',
  'output',
  'call',
  'if',
  'for',
  'while',
  'do-while',
  'switch',
  'break',
  'continue',
  'return',
];

const SETTING_VALUES = [
  'notation=math',
  'notation=code',
  'loops=classic',
  'loops=loop-limit',
  'returnStyle=line',
  'returnStyle=terminator',
  'size=auto',
  'size=10',
  'size=15',
  'size=20',
  'language=ru',
  'language=en',
];

interface Seen {
  kinds: Set<string>;
  features: Set<string>;
}

function visit(blocks: Block[], seen: Seen): void {
  for (const block of blocks) {
    seen.kinds.add(block.kind);
    if (block.comment !== undefined) seen.features.add('comment');
    if (block.pageBreak) seen.features.add('pageBreak');
    switch (block.kind) {
      case 'if':
        if (block.invert) seen.features.add('invert');
        visit(block.then, seen);
        if (block.else !== undefined) {
          seen.features.add('else');
          if (block.else.length === 0) seen.features.add('empty else');
          if (block.else.length === 1 && block.else[0]?.kind === 'if') {
            seen.features.add('else if');
          }
          visit(block.else, seen);
        }
        break;
      case 'for':
      case 'while':
      case 'do-while':
        visit(block.body, seen);
        break;
      case 'switch':
        for (const c of block.cases) {
          if (c.fallthrough) seen.features.add('fallthrough');
          visit(c.body, seen);
        }
        if (block.default !== undefined) {
          seen.features.add('default');
          visit(block.default, seen);
        }
        break;
      case 'return':
        if (block.text !== undefined) seen.features.add('return text');
        break;
      default:
        break;
    }
  }
}

describe('генератор документов (fast-check)', () => {
  it('каждый документ проходит validateDocument без диагностик', () => {
    fc.assert(
      fc.property(arbDocument(), (doc) => {
        expect(validateDocument(doc)).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('print(parse(print(doc)).document) совпадает с print(doc)', () => {
    fc.assert(
      fc.property(arbDocument(), (doc) => {
        const text = print(doc);
        const reparsed = parse(text).document;
        expect(reparsed).toBeDefined();
        expect(print(reparsed as GostDocument)).toBe(text);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('parse(print(doc)).document глубоко равен doc', () => {
    fc.assert(
      fc.property(arbDocument(), (doc) => {
        expect(parse(print(doc)).document).toEqual(doc);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('fromJSON(toJSON(doc)).document глубоко равен doc', () => {
    fc.assert(
      fc.property(arbDocument(), (doc) => {
        expect(fromJSON(toJSON(doc)).document).toEqual(doc);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('за 200 примеров встречаются все виды блоков, значения настроек и синтаксические возможности', () => {
    const docs = fc.sample(arbDocument(), { seed: 20260, numRuns: NUM_RUNS });
    expect(docs).toHaveLength(NUM_RUNS);

    const seen: Seen = { kinds: new Set(), features: new Set() };
    const values = new Set<string>();
    for (const doc of docs) {
      const s = doc.settings;
      values.add(`notation=${s.notation}`);
      values.add(`loops=${s.loops}`);
      values.add(`returnStyle=${s.returnStyle}`);
      values.add(`size=${s.size}`);
      values.add(`language=${s.language}`);
      if (doc.title !== undefined) seen.features.add('title');
      for (const scheme of doc.schemes) {
        if (scheme.startText !== undefined) seen.features.add('startText');
        if (scheme.endText !== undefined) seen.features.add('endText');
        visit(scheme.body, seen);
      }
    }

    expect([...seen.kinds].sort()).toEqual([...BLOCK_KINDS].sort());
    for (const value of SETTING_VALUES) expect(values).toContain(value);
    for (const feature of [
      'title',
      'startText',
      'endText',
      'comment',
      'pageBreak',
      'invert',
      'else',
      'empty else',
      'else if',
      'default',
      'fallthrough',
      'return text',
    ]) {
      expect(seen.features, feature).toContain(feature);
    }
  });
});
