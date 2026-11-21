import {
  findNode,
  type Block,
  type ContainerField,
  type DocumentSettings,
  type GostDocument,
  type NewBlock,
  type Scheme,
  type SlotRef,
  type SwitchCase,
} from '@gost/core';

export type BlockKind = Block['kind'];

export interface PaletteEntry {
  /** Клавиша без модификаторов (раздел 7.2). */
  key: string;
  kind: BlockKind;
  block: NewBlock;
}

/** Палитра вставки с текстами по умолчанию (раздел 7.2). */
export const PALETTE: readonly PaletteEntry[] = [
  { key: 'P', kind: 'process', block: { kind: 'process', text: 'действие' } },
  { key: 'I', kind: 'input', block: { kind: 'input', text: 'x' } },
  { key: 'O', kind: 'output', block: { kind: 'output', text: 'x' } },
  { key: 'C', kind: 'call', block: { kind: 'call', text: 'f()' } },
  { key: 'E', kind: 'if', block: { kind: 'if', cond: 'условие' } },
  { key: 'F', kind: 'for', block: { kind: 'for', header: 'i = 1, n' } },
  { key: 'W', kind: 'while', block: { kind: 'while', cond: 'условие' } },
  { key: 'D', kind: 'do-while', block: { kind: 'do-while', cond: 'условие' } },
  {
    key: 'S',
    kind: 'switch',
    block: { kind: 'switch', expr: 'x', cases: ['1', '2'], withDefault: true },
  },
  { key: 'B', kind: 'break', block: { kind: 'break' } },
  { key: 'N', kind: 'continue', block: { kind: 'continue' } },
  { key: 'R', kind: 'return', block: { kind: 'return' } },
];

export function paletteEntryFor(key: string): PaletteEntry | undefined {
  const upper = key.toUpperCase();
  return PALETTE.find((entry) => entry.key === upper);
}

/** После вставки этих видов фокус не переходит в поле текста (раздел 7.2). */
export function focusesAfterInsert(kind: BlockKind): boolean {
  return kind !== 'break' && kind !== 'continue' && kind !== 'return';
}

/** Первый контейнер составного блока: куда попадает вставка с Shift (раздел 7.2). */
function firstContainer(block: Block): SlotRef | undefined {
  switch (block.kind) {
    case 'if':
      return { ownerId: block.id, field: 'then', index: 0 };
    case 'for':
    case 'while':
    case 'do-while':
      return { ownerId: block.id, field: 'body', index: 0 };
    case 'switch': {
      const first = block.cases[0];
      return first === undefined ? undefined : { ownerId: first.id, field: 'body', index: 0 };
    }
    default:
      return undefined;
  }
}

/**
 * Место вставки по выделению (раздел 7.2): после выделенного блока в его контейнере; у варианта — в конец его тела;
 * у схемы или без выделения — в конец тела активной схемы. Shift у составного блока — в его первый контейнер.
 */
export function insertionSlot(
  doc: GostDocument,
  activeSchemeId: string,
  selection: string | null,
  inside: boolean,
): SlotRef {
  const scheme: Scheme = doc.schemes.find((s) => s.id === activeSchemeId) ?? doc.schemes[0];
  const endOfScheme: SlotRef = { ownerId: scheme.id, field: 'body', index: scheme.body.length };
  if (selection === null) return endOfScheme;
  const info = findNode(doc, selection);
  if (info === undefined) return endOfScheme;
  if (info.kind === 'block') {
    if (inside) {
      const inner = firstContainer(info.node as Block);
      if (inner !== undefined) return inner;
    }
    if (info.parent === undefined) return endOfScheme;
    return { ownerId: info.parent.ownerId, field: info.parent.field, index: info.parent.index + 1 };
  }
  if (info.kind === 'case') {
    const variant = info.node as SwitchCase;
    return { ownerId: variant.id, field: 'body', index: variant.body.length };
  }
  return endOfScheme;
}

/** Блоки схемы в порядке обхода (как в тексте; варианты `switch` пропускаются). */
export function blockOrder(doc: GostDocument, schemeId: string): string[] {
  const scheme = doc.schemes.find((s) => s.id === schemeId);
  if (scheme === undefined) return [];
  const out: string[] = [];
  const visit = (blocks: Block[]): void => {
    for (const block of blocks) {
      out.push(block.id);
      switch (block.kind) {
        case 'if':
          visit(block.then);
          if (block.else !== undefined) visit(block.else);
          break;
        case 'for':
        case 'while':
        case 'do-while':
          visit(block.body);
          break;
        case 'switch':
          for (const variant of block.cases) visit(variant.body);
          if (block.default !== undefined) visit(block.default);
          break;
        default:
          break;
      }
    }
  };
  visit(scheme.body);
  return out;
}

/** Блоки контейнера узла owner по имени поля. */
export function containerOf(
  owner: Scheme | Block | SwitchCase,
  field: ContainerField,
): Block[] | undefined {
  if (field === 'body') return 'body' in owner ? owner.body : undefined;
  if (!('kind' in owner)) return undefined;
  if (owner.kind === 'if')
    return field === 'then' ? owner.then : field === 'else' ? owner.else : undefined;
  if (owner.kind === 'switch') return field === 'default' ? owner.default : undefined;
  return undefined;
}

/**
 * Место сдвига блока на одну позицию в его контейнере (раздел 7.1): вверх — `to.index = k − 1`,
 * вниз — `to.index = k + 2`. У границы контейнера — undefined.
 */
export function neighbourSlot(
  doc: GostDocument,
  id: string,
  direction: -1 | 1,
): SlotRef | undefined {
  const info = findNode(doc, id);
  if (info === undefined || info.kind !== 'block' || info.parent === undefined) return undefined;
  const parent = info.parent;
  const owner = findNode(doc, parent.ownerId)?.node;
  if (owner === undefined) return undefined;
  const container = containerOf(owner as Scheme | Block | SwitchCase, parent.field);
  if (container === undefined) return undefined;
  const k = parent.index;
  if (direction < 0) {
    if (k === 0) return undefined;
    return { ownerId: parent.ownerId, field: parent.field, index: k - 1 };
  }
  if (k + 1 >= container.length) return undefined;
  return { ownerId: parent.ownerId, field: parent.field, index: k + 2 };
}

/** Есть ли у блока символ «Комментарий» (раздел 2.1 спеки ядра, MODEL-COMMENT-UNSUPPORTED). */
export function commentAllowed(block: Block, settings: DocumentSettings): boolean {
  switch (block.kind) {
    case 'process':
    case 'input':
    case 'output':
    case 'call':
      return true;
    case 'return':
      return block.text !== undefined || settings.returnStyle === 'terminator';
    default:
      return false;
  }
}

export function isCompound(kind: BlockKind): boolean {
  return (
    kind === 'if' || kind === 'for' || kind === 'while' || kind === 'do-while' || kind === 'switch'
  );
}
