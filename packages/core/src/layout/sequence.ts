import type { ContainerField } from '../model/types';
import { absorb, emptyFrame, type Ctx, type Frame } from './frame';
import { flow, seg } from './lines';

/** Контейнер, которому принадлежит последовательность (для точек вставки, раздел 7.9). */
export interface SlotOwner {
  seq: number; // порядок контейнера в обходе модели
  ownerId: string;
  field: ContainerField;
}

/**
 * Последовательность фреймов по вертикали с общей осью (раздел 7.2). Между выходом предыдущего
 * и входом следующего — линия длиной vGap. Фреймы после первого, у которого нет выхода,
 * недостижимы (validateDocument их не пропускает) и отбрасываются.
 *
 * `owner` — контейнер блоков: линия перед каждым блоком i ≥ 1 — отрезок его точки вставки (7.9).
 * Фрейм i соответствует блоку i (блоки раскладываются по одному в порядке модели).
 */
export function sequence(ctx: Ctx, frames: Frame[], owner?: SlotOwner): Frame {
  if (frames.length === 0) {
    const f = emptyFrame(0, true);
    f.entry = 'free';
    f.exit = 'free';
    return f;
  }
  const out = emptyFrame(0, true);
  out.entry = frames[0].entry;
  let y = 0;
  let prev: Frame | undefined;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (prev !== undefined) {
      const from = { x: 0, y };
      const to = { x: 0, y: y + ctx.p.vGap };
      out.lines.push(flow(seg(from, to), prev.exit, frame.entry));
      if (owner !== undefined) {
        out.slots.push({
          ...owner,
          index: i,
          orient: 'v',
          x: 0,
          y0: y,
          y1: y + ctx.p.vGap,
        });
      }
      y += ctx.p.vGap;
    }
    absorb(out, frame, 0, y);
    out.left = Math.max(out.left, frame.left);
    out.right = Math.max(out.right, frame.right);
    y += frame.height;
    out.hasExit = frame.hasExit;
    out.exit = frame.exit;
    out.hang = frame.hang;
    if (!frame.hasExit) break;
    prev = frame;
  }
  out.height = y;
  return out;
}
