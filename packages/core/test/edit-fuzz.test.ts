import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  allSlots,
  applyEdit,
  parse,
  print,
  validMoveTargets,
  validateDocument,
  type Block,
  type ContainerField,
  type EditOp,
  type GostDocument,
  type NewBlock,
  type SlotRef,
} from '../src/index';
import { arbDocument } from './arbitraries';

/** Замораживает документ рекурсивно: мутация входа бросит исключение. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as object)) deepFreeze(child);
  }
  return value;
}

/** Все узлы документа: [id, категория:вид] в порядке обхода (дубликаты сохраняются). */
function entries(doc: GostDocument): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const walkBlocks = (blocks: Block[]): void => {
    for (const block of blocks) {
      out.push([block.id, `block:${block.kind}`]);
      switch (block.kind) {
        case 'if':
          walkBlocks(block.then);
          if (block.else !== undefined) walkBlocks(block.else);
          break;
        case 'for':
        case 'while':
        case 'do-while':
          walkBlocks(block.body);
          break;
        case 'switch':
          for (const variant of block.cases) {
            out.push([variant.id, 'case']);
            walkBlocks(variant.body);
          }
          if (block.default !== undefined) walkBlocks(block.default);
          break;
        default:
          break;
      }
    }
  };
  for (const scheme of doc.schemes) {
    out.push([scheme.id, `scheme:${scheme.kind}`]);
    walkBlocks(scheme.body);
  }
  return out;
}

function blockIds(doc: GostDocument): string[] {
  return entries(doc)
    .filter(([, kind]) => kind.startsWith('block:'))
    .map(([id]) => id);
}

interface Place {
  ownerId: string;
  field: ContainerField;
  index: number;
}

function placeKey(place: Place): string {
  return `${place.ownerId}|${place.field}`;
}

/** Списки блоков по контейнерам (owner|field) и место каждого блока в документе. */
function indexDoc(doc: GostDocument): { lists: Map<string, Block[]>; places: Map<string, Place> } {
  const lists = new Map<string, Block[]>();
  const places = new Map<string, Place>();
  const walkList = (ownerId: string, field: ContainerField, blocks: Block[]): void => {
    lists.set(`${ownerId}|${field}`, blocks);
    blocks.forEach((block, index) => {
      places.set(block.id, { ownerId, field, index });
      walkBlock(block);
    });
  };
  const walkBlock = (block: Block): void => {
    switch (block.kind) {
      case 'if':
        walkList(block.id, 'then', block.then);
        if (block.else !== undefined) walkList(block.id, 'else', block.else);
        return;
      case 'for':
      case 'while':
      case 'do-while':
        walkList(block.id, 'body', block.body);
        return;
      case 'switch':
        for (const variant of block.cases) walkList(variant.id, 'body', variant.body);
        if (block.default !== undefined) walkList(block.id, 'default', block.default);
        return;
      default:
        return;
    }
  };
  for (const scheme of doc.schemes) walkList(scheme.id, 'body', scheme.body);
  return { lists, places };
}

const arbText = fc.constantFrom('x', 'a = 1', 'f(n)', 'y > 0', 'k', 'print("q")');

const arbNewBlock: fc.Arbitrary<NewBlock> = fc.oneof(
  arbText.map((text): NewBlock => ({ kind: 'process', text })),
  arbText.map((text): NewBlock => ({ kind: 'output', text })),
  arbText.map((cond): NewBlock => ({ kind: 'if', cond })),
  fc
    .tuple(arbText, fc.boolean())
    .map(([cond, withElse]): NewBlock => ({ kind: 'if', cond, withElse })),
  arbText.map((header): NewBlock => ({ kind: 'for', header })),
  arbText.map((cond): NewBlock => ({ kind: 'while', cond })),
  arbText.map((cond): NewBlock => ({ kind: 'do-while', cond })),
  fc
    .tuple(arbText, fc.array(arbText, { minLength: 1, maxLength: 3 }), fc.boolean())
    .map(([expr, cases, withDefault]): NewBlock => ({ kind: 'switch', expr, cases, withDefault })),
  fc.constant<NewBlock>({ kind: 'break' }),
  fc.constant<NewBlock>({ kind: 'continue' }),
  fc.option(arbText, { nil: undefined }).map((text): NewBlock => ({ kind: 'return', text })),
);

type AttrPair = [Extract<EditOp, { op: 'setAttr' }>['attr'], string | boolean | null];

const ATTR_PAIRS: AttrPair[] = [
  ['comment', 'комм'],
  ['comment', null],
  ['pageBreak', true],
  ['pageBreak', false],
  ['invert', true],
  ['fallthrough', true],
  ['startText', 'Старт'],
  ['endText', null],
];

const SETTING_OPS: EditOp[] = [
  { op: 'setSetting', key: 'loops', value: 'loop-limit' },
  { op: 'setSetting', key: 'returnStyle', value: 'terminator' },
  { op: 'setSetting', key: 'size', value: 20 },
  { op: 'setSetting', key: 'language', value: 'en' },
  { op: 'setSetting', key: 'notation', value: 'code' },
];

/** Случайная операция с id и местами, взятыми из документа (большинство — осмысленные). */
function arbOp(doc: GostDocument): fc.Arbitrary<EditOp> {
  const ids = entries(doc).map(([id]) => id);
  const slots: SlotRef[] = doc.schemes.flatMap((scheme) => allSlots(doc, scheme.id));
  const schemeIds = doc.schemes.map((scheme) => scheme.id);
  const pickId = fc.constantFrom(...ids);
  const pickSlot = fc.constantFrom(...slots);
  return fc.oneof(
    fc.tuple(pickSlot, arbNewBlock).map(([at, block]): EditOp => ({ op: 'insert', at, block })),
    pickId.map((id): EditOp => ({ op: 'delete', id })),
    fc.tuple(pickId, pickSlot).map(([id, to]): EditOp => ({ op: 'move', id, to })),
    fc.tuple(pickId, arbText).map(([id, text]): EditOp => ({ op: 'setText', id, text })),
    fc
      .tuple(pickId, fc.constantFrom(...ATTR_PAIRS))
      .map(([id, [attr, value]]): EditOp => ({ op: 'setAttr', id, attr, value })),
    fc.tuple(pickId, fc.boolean()).map(([id, present]): EditOp => ({ op: 'setElse', id, present })),
    fc
      .tuple(pickId, fc.boolean())
      .map(([id, present]): EditOp => ({ op: 'setDefault', id, present })),
    fc
      .tuple(pickId, fc.integer({ min: 0, max: 3 }), arbText)
      .map(([switchId, index, value]): EditOp => ({ op: 'insertCase', switchId, index, value })),
    fc.constantFrom(...SETTING_OPS),
    fc.option(arbText, { nil: null }).map((title): EditOp => ({ op: 'setTitle', title })),
    fc
      .tuple(
        fc.integer({ min: 0, max: schemeIds.length }),
        fc.constantFrom<'algorithm' | 'function'>('algorithm', 'function'),
        arbText,
      )
      .map(([index, kind, name]): EditOp => ({ op: 'insertScheme', index, kind, name })),
    fc.constantFrom(...schemeIds).map((id): EditOp => ({ op: 'deleteScheme', id })),
  );
}

describe('случайные операции редактирования', () => {
  it('ok ⇒ документ корректен, id уникальны, вид сохранённых узлов не меняется, round trip; вход не меняется', () => {
    fc.assert(
      fc.property(
        arbDocument().chain((doc) => fc.tuple(fc.constant(doc), arbOp(doc))),
        ([input, op]) => {
          const before = JSON.parse(JSON.stringify(input)) as GostDocument;
          const doc = deepFreeze(input);
          const result = applyEdit(doc, op);
          expect(doc).toEqual(before);
          if (!result.ok) {
            expect(result.diagnostics.length).toBeGreaterThan(0);
            return;
          }
          expect(validateDocument(result.doc)).toEqual([]);
          const ids = entries(result.doc).map(([id]) => id);
          expect(new Set(ids).size).toBe(ids.length);
          const kindsAfter = new Map(entries(result.doc));
          for (const [id, kind] of entries(doc)) {
            const after = kindsAfter.get(id);
            if (after !== undefined) expect(after).toBe(kind);
          }
          expect(parse(print(result.doc)).diagnostics).toEqual([]);
        },
      ),
      { numRuns: 150 },
    );
  });

  it('перенос в тот же контейнер: блок встаёт перед блоком, стоявшим на месте j (или в конец); k и k+1 — его место', () => {
    fc.assert(
      fc.property(
        arbDocument()
          .filter((doc) => blockIds(doc).length > 0)
          .chain((doc) => {
            const { lists, places } = indexDoc(doc);
            return fc.constantFrom(...blockIds(doc)).chain((id) => {
              const place = places.get(id);
              const size = place === undefined ? 0 : (lists.get(placeKey(place))?.length ?? 0);
              return fc.tuple(fc.constant(doc), fc.constant(id), fc.integer({ min: 0, max: size }));
            });
          }),
        ([doc, id, j]) => {
          const { lists, places } = indexDoc(doc);
          const place = places.get(id);
          if (place === undefined) throw new Error(`блок ${id} не найден`);
          const ids = (lists.get(placeKey(place)) ?? []).map((b) => b.id);
          const k = place.index;
          const result = applyEdit(doc, {
            op: 'move',
            id,
            to: { ownerId: place.ownerId, field: place.field, index: j },
          });
          if (j === k || j === k + 1) {
            expect(result).toMatchObject({ ok: true });
            if (result.ok) expect(result.doc).toBe(doc);
            return;
          }
          if (!result.ok) {
            // Индекс корректен: отказ возможен только по правилам модели (например, недостижимость).
            expect(result.diagnostics.every((d) => d.code.startsWith('MODEL-'))).toBe(true);
            return;
          }
          const after = (indexDoc(result.doc).lists.get(placeKey(place)) ?? []).map((b) => b.id);
          const rest = ids.filter((x) => x !== id);
          const pos = j === ids.length ? rest.length : j > k ? j - 1 : j;
          expect(after).toEqual([...rest.slice(0, pos), id, ...rest.slice(pos)]);
          if (j < ids.length) expect(after[after.indexOf(id) + 1]).toBe(ids[j]);
          else expect(after[after.length - 1]).toBe(id);
        },
      ),
      { numRuns: 150 },
    );
  });

  it('каждое место из validMoveTargets применяется успешно', () => {
    fc.assert(
      fc.property(
        arbDocument()
          .filter((doc) => blockIds(doc).length > 0)
          .chain((doc) => fc.tuple(fc.constant(doc), fc.constantFrom(...blockIds(doc)))),
        ([doc, id]) => {
          for (const to of validMoveTargets(doc, id)) {
            expect(applyEdit(doc, { op: 'move', id, to }).ok).toBe(true);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
