import {
  DEFAULT_SETTINGS,
  type Block,
  type DocumentSettings,
  type GostDocument,
  type IfBlock,
} from '@gost/core';

const SETTING_KEYS: readonly (keyof DocumentSettings)[] = [
  'notation',
  'loops',
  'returnStyle',
  'size',
  'language',
];

/** Строка канонического текста: отступ в пробелах и узел, которому она принадлежит (если есть). */
export interface LineInfo {
  nodeId: string | undefined;
  indent: number;
}

export interface LineIndex {
  /** Номер строки (с 1) каждого узла: схемы, блока и варианта switch. */
  lines: Map<string, number>;
  /** Сведения о строке; элемент `i` описывает строку `i + 1`. */
  infos: LineInfo[];
}

/** Число строк в заголовке документа и блоке настроек (раздел 3.3 спеки ядра). */
function preambleLineCount(doc: GostDocument): number {
  let count = doc.title === undefined ? 0 : 1;
  const changed = SETTING_KEYS.filter(
    (key) => String(doc.settings[key]) !== String(DEFAULT_SETTINGS[key]),
  ).length;
  if (changed > 0) count += 1 + changed;
  return count;
}

/**
 * Обходит модель по правилам принтера и записывает строки. Каждая функция добавляет ровно
 * столько строк, сколько печатает принтер; глубина даёт отступ (2 пробела на уровень).
 */
class LineWalker {
  readonly lines = new Map<string, number>();
  readonly infos: LineInfo[] = [];

  /** Служебная строка без узла (заголовок, пустая строка между фрагментами). */
  plain(indent: number): void {
    this.infos.push({ nodeId: undefined, indent });
  }

  /** Строка узла: запоминаем номер и отступ. */
  node(id: string, depth: number): void {
    this.lines.set(id, this.infos.length + 1);
    this.infos.push({ nodeId: id, indent: depth * 2 });
  }

  body(blocks: Block[], depth: number): void {
    if (blocks.length === 0) {
      this.plain(depth * 2); // «пусто»
      return;
    }
    for (const block of blocks) this.block(block, depth);
  }

  block(block: Block, depth: number): void {
    switch (block.kind) {
      case 'process':
      case 'input':
      case 'output':
      case 'call':
      case 'break':
      case 'continue':
      case 'return':
        this.node(block.id, depth);
        return;
      case 'if':
        this.ifChain(block, depth);
        return;
      case 'for':
      case 'while':
      case 'do-while':
        this.node(block.id, depth);
        this.body(block.body, depth + 1);
        return;
      case 'switch':
        this.node(block.id, depth);
        for (const variant of block.cases) {
          this.node(variant.id, depth + 1);
          this.body(variant.body, depth + 2);
        }
        if (block.default !== undefined) {
          this.plain((depth + 1) * 2); // «иначе:»
          this.body(block.default, depth + 2);
        }
        return;
    }
  }

  /** `если` и цепочка `иначе если`: та же логика, что `ifLines` принтера. */
  private ifChain(block: IfBlock, depth: number): void {
    this.node(block.id, depth);
    this.body(block.then, depth + 1);
    if (block.else === undefined) return;
    const only = block.else.length === 1 ? block.else[0] : undefined;
    if (only !== undefined && only.kind === 'if' && only.comment === undefined && !only.pageBreak) {
      this.ifChain(only, depth);
      return;
    }
    this.plain(depth * 2); // «иначе:»
    this.body(block.else, depth + 1);
  }
}

/** Индекс строк канонического текста `print(doc)`: номера узлов и отступы (раздел 5.1). */
export function lineIndex(doc: GostDocument): LineIndex {
  const walker = new LineWalker();
  const preamble = preambleLineCount(doc);
  if (preamble > 0) {
    if (doc.title !== undefined) walker.plain(0);
    const changed = SETTING_KEYS.filter(
      (key) => String(doc.settings[key]) !== String(DEFAULT_SETTINGS[key]),
    );
    if (changed.length > 0) {
      walker.plain(0); // «настройки:»
      changed.forEach(() => walker.plain(2));
    }
  }
  let chunks = preamble > 0 ? 1 : 0;
  for (const scheme of doc.schemes) {
    if (chunks > 0) walker.plain(0); // пустая строка между фрагментами печати
    chunks += 1;
    walker.node(scheme.id, 0);
    walker.body(scheme.body, 1);
  }
  return { lines: walker.lines, infos: walker.infos };
}

/**
 * Номер строки (1-based) каждого узла — схемы, блока и варианта `switch` — в каноническом тексте `print(doc)`.
 */
export function lineMap(doc: GostDocument): Map<string, number> {
  return lineIndex(doc).lines;
}

/**
 * Обратное отображение (раздел 5.1): узел, чья строка — ближайшая сверху на том же или меньшем отступе.
 * Строка самого узла относится к нему. Возвращает undefined, если такого узла нет (заголовок документа).
 */
export function nodeAtLine(doc: GostDocument, line: number): string | undefined {
  const { infos } = lineIndex(doc);
  const target = infos[line - 1];
  if (target === undefined) return undefined;
  for (let k = line; k >= 1; k--) {
    const info = infos[k - 1];
    if (info.nodeId !== undefined && info.indent <= target.indent) return info.nodeId;
  }
  return undefined;
}
