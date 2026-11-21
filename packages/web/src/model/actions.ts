import { blockOrder, neighbourSlot, insertionSlot, type PaletteEntry } from './edit';
import { findNode, type EditResult } from '@gost/core';
import type { EditorStore } from '../store/EditorStore';

/** Вставка палитрой или клавишей: место по выделению, операция `insert` (раздел 7.2). */
export function insertBlock(store: EditorStore, entry: PaletteEntry, inside: boolean): EditResult {
  const { doc, activeSchemeId, selection } = store.getState();
  const at = insertionSlot(doc, activeSchemeId, selection, inside);
  return store.edit({ op: 'insert', at, block: entry.block });
}

/** Переход к предыдущему/следующему блоку схемы (раздел 7.3); без выделения — первый или последний. */
export function selectStep(store: EditorStore, direction: -1 | 1): void {
  const { doc, activeSchemeId, selection } = store.getState();
  const order = blockOrder(doc, activeSchemeId);
  if (order.length === 0) return;
  const current = selection === null ? -1 : order.indexOf(selection);
  if (current < 0) {
    store.select(direction > 0 ? order[0] : order[order.length - 1]);
    return;
  }
  const next = order[Math.min(Math.max(current + direction, 0), order.length - 1)];
  store.select(next);
}

/**
 * Сдвиг блока в его контейнере на одну позицию (раздел 7.1). По умолчанию — выделенный блок.
 * У границы контейнера ничего не делает.
 */
export function moveSelected(
  store: EditorStore,
  direction: -1 | 1,
  id: string | null = store.getState().selection,
): EditResult | undefined {
  const { doc } = store.getState();
  if (id === null) return undefined;
  const to = neighbourSlot(doc, id, direction);
  if (to === undefined) return undefined;
  return store.edit({ op: 'move', id, to });
}

/**
 * Удаление блока или варианта (раздел 7.3). По умолчанию — выделенный узел. Схема здесь не удаляется.
 */
export function deleteSelected(
  store: EditorStore,
  id: string | null = store.getState().selection,
): EditResult | undefined {
  const { doc } = store.getState();
  if (id === null) return undefined;
  const kind = findNode(doc, id)?.kind;
  if (kind !== 'block' && kind !== 'case') return undefined;
  return store.edit({ op: 'delete', id });
}
