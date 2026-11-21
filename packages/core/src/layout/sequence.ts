import { absorb, emptyFrame, type Ctx, type Frame } from './frame';
import { flow, seg } from './lines';

/**
 * Последовательность фреймов по вертикали с общей осью (раздел 7.2). Между выходом предыдущего
 * и входом следующего — линия длиной vGap. Фреймы после первого, у которого нет выхода,
 * недостижимы (validateDocument их не пропускает) и отбрасываются.
 */
export function sequence(ctx: Ctx, frames: Frame[]): Frame {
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
  for (const frame of frames) {
    if (prev !== undefined) {
      const from = { x: 0, y };
      const to = { x: 0, y: y + ctx.p.vGap };
      out.lines.push(flow(seg(from, to), prev.exit, frame.entry));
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
