import { validateDocument } from '../model/validate';
import type {
  Block,
  DocumentSettings,
  GostDocument,
  IfBlock,
  ReturnBlock,
  Scheme,
  SlotRef,
  SwitchBlock,
  SwitchCase,
} from '../model/types';
import { findNode } from './find';
import { IdSource } from './ids';
import {
  getContainer,
  insertAt,
  isBlock,
  isCase,
  isScheme,
  patch,
  removeAt,
  rewriteDoc,
  subtreeIds,
  withContainer,
} from './tree';
import {
  EditError,
  type AttrName,
  type EditOp,
  type EditResult,
  type NewBlock,
  type NodeInfo,
  type TreeNode,
} from './types';

interface Outcome {
  doc: GostDocument;
  newIds: string[];
}

/**
 * Применяет операцию редактирования. Результат проходит validateDocument: при ошибках
 * возвращается ok: false с ними, документ не меняется. Входной документ не мутируется.
 */
export function applyEdit(doc: GostDocument, op: EditOp): EditResult {
  let outcome: Outcome;
  try {
    outcome = perform(doc, op);
  } catch (error) {
    if (error instanceof EditError) return { ok: false, diagnostics: [error.diagnostic] };
    throw error;
  }
  const diagnostics = validateDocument(outcome.doc);
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return { ok: true, doc: outcome.doc, newIds: outcome.newIds };
}

function perform(doc: GostDocument, op: EditOp): Outcome {
  switch (op.op) {
    case 'insert':
      return insertBlock(doc, op.at, op.block);
    case 'delete':
      return { doc: deleteNode(doc, op.id), newIds: [] };
    case 'move':
      return moveBlock(doc, op.id, op.to);
    case 'setText':
      return { doc: setText(doc, op.id, op.text), newIds: [] };
    case 'setAttr':
      return { doc: setAttr(doc, op.id, op.attr, op.value), newIds: [] };
    case 'setElse':
      return { doc: setIfElse(doc, op.id, op.present), newIds: [] };
    case 'setDefault':
      return { doc: setSwitchDefault(doc, op.id, op.present), newIds: [] };
    case 'insertCase':
      return insertCase(doc, op.switchId, op.index, op.value);
    case 'setSetting':
      return { doc: setSetting(doc, op.key, op.value), newIds: [] };
    case 'setTitle':
      return { doc: setTitle(doc, op.title), newIds: [] };
    case 'insertScheme':
      return insertScheme(doc, op.index, op.kind, op.name);
    case 'deleteScheme':
      return { doc: deleteScheme(doc, op.id), newIds: [] };
  }
}

// ---- общие помощники ----

function notFound(id: string): EditError {
  return new EditError('EDIT-NOT-FOUND', `узел «${id}» не найден`);
}

function badSlot(reason: string): EditError {
  return new EditError('EDIT-BAD-SLOT', `некорректное место: ${reason}`);
}

function wrongKind(id: string, reason: string): EditError {
  return new EditError('EDIT-WRONG-KIND', reason, id);
}

function requireNode(doc: GostDocument, id: string): NodeInfo {
  const info = findNode(doc, id);
  if (info === undefined) throw notFound(id);
  return info;
}

function asSwitch(node: TreeNode, id: string): SwitchBlock {
  if (!isBlock(node) || node.kind !== 'switch') {
    throw wrongKind(id, 'операция применима только к «выбор»');
  }
  return node;
}

function requireSwitch(doc: GostDocument, id: string): SwitchBlock {
  return asSwitch(requireNode(doc, id).node, id);
}

function checkIndex(index: number, length: number): void {
  if (!Number.isInteger(index) || index < 0 || index > length) {
    throw badSlot(`индекс ${index} вне диапазона 0..${length}`);
  }
}

function updateNode(
  doc: GostDocument,
  id: string,
  change: (node: TreeNode) => TreeNode,
): GostDocument {
  const next = rewriteDoc(doc, id, change);
  if (next === undefined) throw notFound(id);
  return next;
}

/** Удаление блока из контейнера места `slot` (вместе с поддеревом). */
function removeChild(doc: GostDocument, slot: SlotRef): GostDocument {
  return updateNode(doc, slot.ownerId, (owner) => {
    const blocks = getContainer(owner, slot.field);
    if (blocks === undefined)
      throw badSlot(`у узла «${slot.ownerId}» нет контейнера «${slot.field}»`);
    return withContainer(owner, slot.field, removeAt(blocks, slot.index));
  });
}

// ---- сборка новых блоков ----

/** Блок из спецификации с пустыми телами; id — в порядке обхода, записываются в newIds. */
function buildBlock(spec: NewBlock, ids: IdSource, newIds: string[]): Block {
  const take = (): string => {
    const id = ids.block();
    newIds.push(id);
    return id;
  };
  switch (spec.kind) {
    case 'process':
    case 'input':
    case 'output':
    case 'call':
      return { id: take(), kind: spec.kind, text: spec.text };
    case 'if': {
      const block: IfBlock = { id: take(), kind: 'if', cond: spec.cond, then: [] };
      if (spec.withElse === true) block.else = [];
      return block;
    }
    case 'for':
      return { id: take(), kind: 'for', header: spec.header, body: [] };
    case 'while':
    case 'do-while':
      return { id: take(), kind: spec.kind, cond: spec.cond, body: [] };
    case 'switch': {
      if (spec.cases.length === 0) {
        throw new EditError('EDIT-LAST-CASE', 'у «выбор» должен быть хотя бы один вариант');
      }
      const block: SwitchBlock = { id: take(), kind: 'switch', expr: spec.expr, cases: [] };
      block.cases = spec.cases.map((value): SwitchCase => ({ id: take(), value, body: [] }));
      if (spec.withDefault === true) block.default = [];
      return block;
    }
    case 'break':
      return { id: take(), kind: 'break' };
    case 'continue':
      return { id: take(), kind: 'continue' };
    case 'return': {
      const block: ReturnBlock = { id: take(), kind: 'return' };
      if (spec.text !== undefined && spec.text !== '') block.text = spec.text;
      return block;
    }
  }
}

// ---- операции ----

function insertBlock(doc: GostDocument, at: SlotRef, spec: NewBlock): Outcome {
  const owner = findNode(doc, at.ownerId)?.node;
  if (owner === undefined) throw badSlot(`контейнер «${at.ownerId}» не найден`);
  const blocks = getContainer(owner, at.field);
  if (blocks === undefined) throw badSlot(`у узла «${at.ownerId}» нет контейнера «${at.field}»`);
  checkIndex(at.index, blocks.length);
  const newIds: string[] = [];
  const block = buildBlock(spec, new IdSource(doc), newIds);
  const next = updateNode(doc, at.ownerId, (node) =>
    withContainer(node, at.field, insertAt(blocks, at.index, block)),
  );
  return { doc: next, newIds };
}

function deleteNode(doc: GostDocument, id: string): GostDocument {
  const info = requireNode(doc, id);
  if (info.kind === 'scheme') throw wrongKind(id, 'схему удаляют операцией deleteScheme');
  if (info.kind === 'case' && info.switchId !== undefined) {
    return removeCase(doc, info.switchId, id);
  }
  if (info.kind === 'block' && info.parent !== undefined) return removeChild(doc, info.parent);
  throw new Error(`внутренняя ошибка: у узла «${id}» нет места в документе`);
}

function removeCase(doc: GostDocument, switchId: string, caseId: string): GostDocument {
  const sw = requireSwitch(doc, switchId);
  if (sw.cases.length <= 1) {
    throw new EditError(
      'EDIT-LAST-CASE',
      'нельзя удалить последний вариант: в «выбор» должен остаться хотя бы один',
      caseId,
    );
  }
  return updateNode(doc, switchId, (node) => ({
    ...asSwitch(node, switchId),
    cases: sw.cases.filter((variant) => variant.id !== caseId),
  }));
}

/** Блоки контейнера, заданного местом `slot`, в текущем документе. */
function blocksAt(doc: GostDocument, slot: SlotRef): Block[] {
  const owner = findNode(doc, slot.ownerId)?.node;
  if (owner === undefined) throw badSlot(`контейнер «${slot.ownerId}» не найден`);
  const blocks = getContainer(owner, slot.field);
  if (blocks === undefined) {
    throw badSlot(`у узла «${slot.ownerId}» нет контейнера «${slot.field}»`);
  }
  return blocks;
}

/**
 * Перенос блока. `to.index` — в нумерации текущего документа: «перед блоком, стоящим сейчас
 * на месте to.index». В том же контейнере на месте k слоты k и k + 1 — его же место; для
 * to.index > k + 1 итоговый индекс to.index − 1. В другом контейнере индекс не сдвигается.
 */
function moveBlock(doc: GostDocument, id: string, to: SlotRef): Outcome {
  const info = requireNode(doc, id);
  if (!isBlock(info.node) || info.parent === undefined) {
    throw wrongKind(id, 'переносить можно только блок');
  }
  const moved = info.node;
  const from = info.parent;
  if (subtreeIds(moved).includes(to.ownerId)) {
    throw new EditError('EDIT-MOVE-INTO-SELF', 'блок нельзя перенести внутрь самого себя', id);
  }
  checkIndex(to.index, blocksAt(doc, to).length);

  if (to.ownerId === from.ownerId && to.field === from.field) {
    const k = from.index;
    if (to.index === k || to.index === k + 1) return { doc, newIds: [] };
    const finalIndex = to.index > k + 1 ? to.index - 1 : to.index;
    const reordered = insertAt(removeAt(blocksAt(doc, from), k), finalIndex, moved);
    return {
      doc: updateNode(doc, from.ownerId, (node) => withContainer(node, from.field, reordered)),
      newIds: [],
    };
  }

  // Другой контейнер. Узел назначения может быть предком старого места, поэтому его список
  // берём уже из документа без удалённого блока.
  const without = removeChild(doc, from);
  const current = blocksAt(without, to);
  const next = updateNode(without, to.ownerId, (node) =>
    withContainer(node, to.field, insertAt(current, to.index, moved)),
  );
  return { doc: next, newIds: [] };
}

function applyText(node: TreeNode, id: string, text: string): TreeNode {
  if (isScheme(node)) return { ...node, name: text };
  if (isCase(node)) return { ...node, value: text };
  switch (node.kind) {
    case 'process':
    case 'input':
    case 'output':
    case 'call':
      return { ...node, text };
    case 'return':
      return text === '' ? patch(node, 'text', undefined) : { ...node, text };
    case 'if':
    case 'while':
    case 'do-while':
      return { ...node, cond: text };
    case 'for':
      return { ...node, header: text };
    case 'switch':
      return { ...node, expr: text };
    default:
      throw wrongKind(id, 'у этого узла нет текстового поля');
  }
}

function setText(doc: GostDocument, id: string, text: string): GostDocument {
  return updateNode(doc, id, (node) => applyText(node, id, text));
}

function optionalString(
  id: string,
  attr: AttrName,
  value: string | boolean | null,
): string | undefined {
  if (value === null || value === false) return undefined;
  if (typeof value === 'string') return value;
  throw wrongKind(id, `атрибут «${attr}» принимает строку или null`);
}

function optionalFlag(
  id: string,
  attr: AttrName,
  value: string | boolean | null,
): true | undefined {
  if (value === null || value === false) return undefined;
  if (value === true) return true;
  throw wrongKind(id, `атрибут «${attr}» принимает true, false или null`);
}

function applyAttr(
  node: TreeNode,
  id: string,
  attr: AttrName,
  value: string | boolean | null,
): TreeNode {
  switch (attr) {
    case 'comment':
      if (!isBlock(node)) throw wrongKind(id, 'комментарий можно задать только блоку');
      return patch(node, 'comment', optionalString(id, attr, value));
    case 'pageBreak':
      if (!isBlock(node)) throw wrongKind(id, 'разрыв листа можно задать только блоку');
      return patch(node, 'pageBreak', optionalFlag(id, attr, value));
    case 'invert':
      if (!isBlock(node) || node.kind !== 'if') {
        throw wrongKind(id, 'инвертировать можно только у «если»');
      }
      return patch(node, 'invert', optionalFlag(id, attr, value));
    case 'fallthrough':
      if (!isCase(node)) throw wrongKind(id, 'далее можно задать только варианту');
      return patch(node, 'fallthrough', optionalFlag(id, attr, value));
    case 'startText':
    case 'endText':
      if (!isScheme(node)) throw wrongKind(id, 'начало и конец задаются только схеме');
      return patch(node, attr, optionalString(id, attr, value));
  }
}

function setAttr(
  doc: GostDocument,
  id: string,
  attr: AttrName,
  value: string | boolean | null,
): GostDocument {
  return updateNode(doc, id, (node) => applyAttr(node, id, attr, value));
}

/** Ветка «иначе» у if; убрать можно только пустую (непустую не стираем молча). */
function setIfElse(doc: GostDocument, id: string, present: boolean): GostDocument {
  return updateNode(doc, id, (node) => {
    if (!isBlock(node) || node.kind !== 'if') {
      throw wrongKind(id, 'ветку «иначе» можно задать только у «если»');
    }
    if (present) return node.else === undefined ? { ...node, else: [] } : node;
    if (node.else === undefined) return node;
    if (node.else.length > 0) {
      throw wrongKind(id, 'ветка «иначе» не пуста: сначала удалите её блоки');
    }
    return patch(node, 'else', undefined);
  });
}

/** Ветка default у switch; убрать можно только пустую. */
function setSwitchDefault(doc: GostDocument, id: string, present: boolean): GostDocument {
  return updateNode(doc, id, (node) => {
    const sw = asSwitch(node, id);
    if (present) return sw.default === undefined ? { ...sw, default: [] } : sw;
    if (sw.default === undefined) return sw;
    if (sw.default.length > 0) {
      throw wrongKind(id, 'ветка «иначе» не пуста: сначала удалите её блоки');
    }
    return patch(sw, 'default', undefined);
  });
}

function insertCase(doc: GostDocument, switchId: string, index: number, value: string): Outcome {
  const sw = requireSwitch(doc, switchId);
  checkIndex(index, sw.cases.length);
  const caseId = new IdSource(doc).block();
  const variant: SwitchCase = { id: caseId, value, body: [] };
  const next = updateNode(doc, switchId, (node) => ({
    ...asSwitch(node, switchId),
    cases: insertAt(sw.cases, index, variant),
  }));
  return { doc: next, newIds: [caseId] };
}

const SETTING_VALUES: { [K in keyof DocumentSettings]: readonly DocumentSettings[K][] } = {
  notation: ['math', 'code'],
  loops: ['classic', 'loop-limit'],
  returnStyle: ['line', 'terminator'],
  size: ['auto', 10, 15, 20],
  language: ['ru', 'en'],
};

function setSetting(
  doc: GostDocument,
  key: keyof DocumentSettings,
  value: DocumentSettings[keyof DocumentSettings],
): GostDocument {
  const allowed: readonly unknown[] = SETTING_VALUES[key];
  if (!allowed.includes(value)) {
    throw new EditError(
      'EDIT-WRONG-KIND',
      `недопустимое значение «${String(value)}» для настройки «${key}»`,
    );
  }
  return { ...doc, settings: { ...doc.settings, [key]: value } as DocumentSettings };
}

function setTitle(doc: GostDocument, title: string | null): GostDocument {
  const copy: GostDocument = { ...doc };
  if (title === null) delete copy.title;
  else copy.title = title;
  return copy;
}

function insertScheme(
  doc: GostDocument,
  index: number,
  kind: 'algorithm' | 'function',
  name: string,
): Outcome {
  checkIndex(index, doc.schemes.length);
  const id = new IdSource(doc).scheme();
  const scheme: Scheme = { id, kind, name, body: [] };
  return { doc: { ...doc, schemes: insertAt(doc.schemes, index, scheme) }, newIds: [id] };
}

function deleteScheme(doc: GostDocument, id: string): GostDocument {
  const info = requireNode(doc, id);
  if (info.kind !== 'scheme') {
    throw wrongKind(id, 'удалить можно только схему; блоки удаляют операцией delete');
  }
  if (doc.schemes.length <= 1) {
    throw new EditError(
      'EDIT-LAST-SCHEME',
      'нельзя удалить последнюю схему: в документе должна остаться хотя бы одна',
      id,
    );
  }
  return { ...doc, schemes: doc.schemes.filter((scheme) => scheme.id !== id) };
}
