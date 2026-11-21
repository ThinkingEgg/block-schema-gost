import type { Block, ContainerField, GostDocument, Scheme, SwitchCase } from '../model/types';
import type { TreeNode } from './types';

export type NodeKind = 'scheme' | 'block' | 'case';

export function nodeKind(node: TreeNode): NodeKind {
  if (!('kind' in node)) return 'case';
  return node.kind === 'algorithm' || node.kind === 'function' ? 'scheme' : 'block';
}

export function isScheme(node: TreeNode): node is Scheme {
  return nodeKind(node) === 'scheme';
}

export function isBlock(node: TreeNode): node is Block {
  return nodeKind(node) === 'block';
}

export function isCase(node: TreeNode): node is SwitchCase {
  return nodeKind(node) === 'case';
}

/** Блоки контейнера `field` узла или undefined, если такого контейнера у узла нет. */
export function getContainer(node: TreeNode, field: ContainerField): Block[] | undefined {
  if (isScheme(node) || isCase(node)) return field === 'body' ? node.body : undefined;
  switch (node.kind) {
    case 'if':
      if (field === 'then') return node.then;
      if (field === 'else') return node.else;
      return undefined;
    case 'for':
    case 'while':
    case 'do-while':
      return field === 'body' ? node.body : undefined;
    case 'switch':
      return field === 'default' ? node.default : undefined;
    default:
      return undefined;
  }
}

/** Новый узел с заменённым контейнером `field`. Контейнер должен существовать. */
export function withContainer(node: TreeNode, field: ContainerField, blocks: Block[]): TreeNode {
  if (isScheme(node) || isCase(node)) return { ...node, body: blocks };
  switch (node.kind) {
    case 'if':
      return field === 'then' ? { ...node, then: blocks } : { ...node, else: blocks };
    case 'for':
    case 'while':
    case 'do-while':
      return { ...node, body: blocks };
    case 'switch':
      return { ...node, default: blocks };
    default:
      throw new Error(`внутренняя ошибка: у блока «${node.kind}» нет контейнеров`);
  }
}

/** Дети узла в порядке путей (раздел 13): у if — then, затем else; у switch — варианты, затем default. */
export function childNodes(node: TreeNode): TreeNode[] {
  if (isScheme(node) || isCase(node)) return node.body;
  switch (node.kind) {
    case 'if':
      return node.else === undefined ? node.then : [...node.then, ...node.else];
    case 'for':
    case 'while':
    case 'do-while':
      return node.body;
    case 'switch':
      return node.default === undefined ? node.cases : [...node.cases, ...node.default];
    default:
      return [];
  }
}

/** Обход поддерева в порядке документа (предпорядок). */
export function walk(node: TreeNode, visit: (node: TreeNode) => void): void {
  visit(node);
  for (const child of childNodes(node)) walk(child, visit);
}

export function allNodes(doc: GostDocument): TreeNode[] {
  const nodes: TreeNode[] = [];
  for (const scheme of doc.schemes) {
    walk(scheme, (node) => {
      nodes.push(node);
    });
  }
  return nodes;
}

/** id узла и всех его потомков. */
export function subtreeIds(node: TreeNode): string[] {
  const ids: string[] = [];
  walk(node, (current) => {
    ids.push(current.id);
  });
  return ids;
}

/**
 * Замена узла с id `id` функцией `change`. Возвращает новый список с той же ссылкой
 * на все неизменённые элементы (structural sharing) или undefined, если id не найден.
 */
function rewriteList<T extends TreeNode>(
  list: T[],
  id: string,
  change: (node: TreeNode) => TreeNode,
): T[] | undefined {
  for (let i = 0; i < list.length; i++) {
    const replaced = rewriteNode(list[i], id, change);
    if (replaced !== undefined) {
      const copy = list.slice();
      copy[i] = replaced as T;
      return copy;
    }
  }
  return undefined;
}

export function rewriteNode(
  node: TreeNode,
  id: string,
  change: (node: TreeNode) => TreeNode,
): TreeNode | undefined {
  if (node.id === id) return change(node);
  if (isScheme(node) || isCase(node)) {
    const body = rewriteList(node.body, id, change);
    return body === undefined ? undefined : { ...node, body };
  }
  switch (node.kind) {
    case 'if': {
      const then = rewriteList(node.then, id, change);
      if (then !== undefined) return { ...node, then };
      const otherwise = node.else === undefined ? undefined : rewriteList(node.else, id, change);
      return otherwise === undefined ? undefined : { ...node, else: otherwise };
    }
    case 'for':
    case 'while':
    case 'do-while': {
      const body = rewriteList(node.body, id, change);
      return body === undefined ? undefined : { ...node, body };
    }
    case 'switch': {
      const cases = rewriteList(node.cases, id, change);
      if (cases !== undefined) return { ...node, cases };
      const defaults =
        node.default === undefined ? undefined : rewriteList(node.default, id, change);
      return defaults === undefined ? undefined : { ...node, default: defaults };
    }
    default:
      return undefined;
  }
}

export function rewriteDoc(
  doc: GostDocument,
  id: string,
  change: (node: TreeNode) => TreeNode,
): GostDocument | undefined {
  const schemes = rewriteList(doc.schemes, id, change);
  return schemes === undefined ? undefined : { ...doc, schemes };
}

export function insertAt<T>(list: readonly T[], index: number, item: T): T[] {
  return [...list.slice(0, index), item, ...list.slice(index)];
}

export function removeAt<T>(list: readonly T[], index: number): T[] {
  return [...list.slice(0, index), ...list.slice(index + 1)];
}

/**
 * Копия узла с полем `key`, установленным в `value`; value === undefined — поле убирается
 * (необязательные поля отсутствуют, а не равны undefined).
 */
export function patch<T extends TreeNode>(node: T, key: string, value: unknown): T {
  const copy = { ...node } as unknown as Record<string, unknown>;
  if (value === undefined) delete copy[key];
  else copy[key] = value;
  return copy as unknown as T;
}
