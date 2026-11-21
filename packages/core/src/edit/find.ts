import type { ContainerField, GostDocument } from '../model/types';
import { childNodes, getContainer, isBlock } from './tree';
import type { NodeInfo, TreeNode } from './types';

const FIELDS: readonly ContainerField[] = ['body', 'then', 'else', 'default'];

/** Поиск узла по id: схема, блок или вариант switch. */
export function findNode(doc: GostDocument, id: string): NodeInfo | undefined {
  for (const scheme of doc.schemes) {
    if (scheme.id === id) return { kind: 'scheme', schemeId: scheme.id, node: scheme };
    const found = searchIn(scheme, id, scheme.id);
    if (found !== undefined) return found;
  }
  return undefined;
}

function searchIn(owner: TreeNode, id: string, schemeId: string): NodeInfo | undefined {
  for (const field of FIELDS) {
    const blocks = getContainer(owner, field);
    if (blocks === undefined) continue;
    for (let index = 0; index < blocks.length; index++) {
      const block = blocks[index];
      if (block.id === id) {
        return {
          kind: 'block',
          schemeId,
          node: block,
          parent: { ownerId: owner.id, field, index },
        };
      }
      const inner = searchIn(block, id, schemeId);
      if (inner !== undefined) return inner;
    }
  }
  if (isBlock(owner) && owner.kind === 'switch') {
    for (const variant of owner.cases) {
      if (variant.id === id) {
        return { kind: 'case', schemeId, node: variant, switchId: owner.id };
      }
      const inner = searchIn(variant, id, schemeId);
      if (inner !== undefined) return inner;
    }
  }
  return undefined;
}

/** Путь индексов от документа до узла: [индекс схемы, индекс ребёнка, …]. */
export function pathOf(doc: GostDocument, id: string): number[] | undefined {
  for (let s = 0; s < doc.schemes.length; s++) {
    const scheme = doc.schemes[s];
    if (scheme.id === id) return [s];
    const rest = pathWithin(scheme, id);
    if (rest !== undefined) return [s, ...rest];
  }
  return undefined;
}

function pathWithin(node: TreeNode, id: string): number[] | undefined {
  const children = childNodes(node);
  for (let k = 0; k < children.length; k++) {
    if (children[k].id === id) return [k];
    const rest = pathWithin(children[k], id);
    if (rest !== undefined) return [k, ...rest];
  }
  return undefined;
}

/** id узла по пути из pathOf; для некорректного пути — undefined. */
export function nodeAtPath(doc: GostDocument, path: readonly number[]): string | undefined {
  const [first, ...rest] = path;
  if (first === undefined) return undefined;
  let node: TreeNode | undefined = doc.schemes[first];
  for (const k of rest) {
    if (node === undefined) return undefined;
    node = childNodes(node)[k];
  }
  return node?.id;
}
