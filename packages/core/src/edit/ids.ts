import type { GostDocument } from '../model/types';
import { allNodes, nodeKind } from './tree';

/**
 * Выдача новых id: `b<N>` для блоков и вариантов, `s<N>` для схем. N — следующее число
 * после максимального числового суффикса среди id того же вида в документе (раздел 13).
 */
export class IdSource {
  private nextBlock: number;
  private nextScheme: number;

  constructor(doc: GostDocument) {
    let maxBlock = 0;
    let maxScheme = 0;
    for (const node of allNodes(doc)) {
      const match = /^([bs])(\d+)$/.exec(node.id);
      if (match === null) continue;
      const n = Number(match[2]);
      if (nodeKind(node) === 'scheme') {
        if (match[1] === 's') maxScheme = Math.max(maxScheme, n);
      } else if (match[1] === 'b') {
        maxBlock = Math.max(maxBlock, n);
      }
    }
    this.nextBlock = maxBlock + 1;
    this.nextScheme = maxScheme + 1;
  }

  block(): string {
    const id = `b${this.nextBlock}`;
    this.nextBlock += 1;
    return id;
  }

  scheme(): string {
    const id = `s${this.nextScheme}`;
    this.nextScheme += 1;
    return id;
  }
}
