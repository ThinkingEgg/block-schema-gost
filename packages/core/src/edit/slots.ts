import type { Block, ContainerField, GostDocument, SlotRef } from '../model/types';
import { findNode } from './find';
import { applyEdit } from './ops';

/** Все места вставки схемы в порядке обхода: перед каждым блоком и в конце каждого контейнера. */
export function allSlots(doc: GostDocument, schemeId: string): SlotRef[] {
  const scheme = doc.schemes.find((s) => s.id === schemeId);
  if (scheme === undefined) return [];
  const out: SlotRef[] = [];
  slotsOf(scheme, 'body', scheme.body, out);
  return out;
}

function slotsOf(
  owner: { id: string },
  field: ContainerField,
  blocks: Block[],
  out: SlotRef[],
): void {
  for (let index = 0; index <= blocks.length; index++) {
    out.push({ ownerId: owner.id, field, index });
    if (index < blocks.length) slotsIn(blocks[index], out);
  }
}

function slotsIn(block: Block, out: SlotRef[]): void {
  switch (block.kind) {
    case 'if':
      slotsOf(block, 'then', block.then, out);
      if (block.else !== undefined) slotsOf(block, 'else', block.else, out);
      return;
    case 'for':
    case 'while':
    case 'do-while':
      slotsOf(block, 'body', block.body, out);
      return;
    case 'switch':
      for (const variant of block.cases) slotsOf(variant, 'body', variant.body, out);
      if (block.default !== undefined) slotsOf(block, 'default', block.default, out);
      return;
    default:
      return;
  }
}

/**
 * Места, куда допустим move блока `id` в его схеме. Индексы — в нумерации, которую принимает
 * move (после удаления блока). Слоты внутри самого блока не допускаются: проверка выполняется
 * применением операции, поэтому результат совпадает с applyEdit.
 */
export function validMoveTargets(doc: GostDocument, id: string): SlotRef[] {
  const info = findNode(doc, id);
  if (info === undefined || info.kind !== 'block') return [];
  return allSlots(doc, info.schemeId).filter((to) => applyEdit(doc, { op: 'move', id, to }).ok);
}
