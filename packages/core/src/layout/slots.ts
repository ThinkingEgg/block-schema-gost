import type { Block, ContainerField } from '../model/types';
import { terminates } from '../model/validate';
import type { Ctx, Frame, SlotKey } from './frame';
import type { SlotOwner } from './sequence';

/** Новый контейнер блоков: порядок в обходе модели выдаётся в момент открытия (pre-order, раздел 7.9). */
export function newOwner(ctx: Ctx, ownerId: string, field: ContainerField): SlotOwner {
  return { seq: ctx.nextSeq++, ownerId, field };
}

export function keyOf(owner: SlotOwner, index: number): SlotKey {
  return { seq: owner.seq, ownerId: owner.ownerId, field: owner.field, index };
}

/**
 * Индекс «в конец» (n) достижим: контейнер пуст или его последний блок не завершает последовательность.
 * Завершение — правило validateDocument (`terminates` в model/validate.ts), единственный источник.
 */
export function endReachable(blocks: readonly Block[]): boolean {
  const last = blocks[blocks.length - 1];
  return last === undefined || !terminates(last);
}

/**
 * Контейнер без места в модели (колонка «иначе» у switch без default, раздел 7.6): точек вставки нет.
 * Владелец с пустым ownerId — признак; записи для него не создаются.
 */
export function noOwner(): SlotOwner {
  return { seq: -1, ownerId: '', field: 'default' };
}

/** Точка вставки на вертикальном отрезке линии потока (x, y0..y1). */
export function vSlot(out: Frame, key: SlotKey, x: number, y0: number, y1: number): void {
  if (key.ownerId === '') return;
  out.slots.push({ ...key, orient: 'v', x, y0: Math.min(y0, y1), y1: Math.max(y0, y1) });
}

/** Точка вставки на горизонтальном отрезке линии потока (y, x0..x1). */
export function hSlot(out: Frame, key: SlotKey, y: number, x0: number, x1: number): void {
  if (key.ownerId === '') return;
  out.slots.push({ ...key, orient: 'h', y, x0: Math.min(x0, x1), x1: Math.max(x0, x1) });
}

/** Сведения о теле цикла для точек вставки: владелец, число блоков, отброшен ли завершающий continue. */
export interface LoopSlots {
  owner: SlotOwner;
  n: number; // число блоков тела в модели
  dropped: boolean; // завершающий continue верхнего уровня не нарисован
  endOk: boolean; // индекс n достижим (последний блок модели не завершает тело)
}

/** Вход в тело цикла: точка вставки перед первым блоком (индекс 0) на линии, входящей в тело. */
export function bodyEntry(out: Frame, sl: LoopSlots, x: number, y0: number, y1: number): void {
  if (sl.n >= 1) vSlot(out, keyOf(sl.owner, 0), x, y0, y1);
}

/**
 * Конец тела цикла на линии, выходящей из тела: пустое тело — индекс 0 (= n); завершающий continue —
 * индекс n−1 (до него, он не рисуется); иначе индекс n, если тело заканчивается нормально.
 */
export function bodyEnd(out: Frame, sl: LoopSlots, x: number, y0: number, y1: number): void {
  if (sl.n === 0) vSlot(out, keyOf(sl.owner, 0), x, y0, y1);
  else if (sl.dropped) {
    if (sl.n >= 2) vSlot(out, keyOf(sl.owner, sl.n - 1), x, y0, y1);
  } else if (sl.endOk) vSlot(out, keyOf(sl.owner, sl.n), x, y0, y1);
}
