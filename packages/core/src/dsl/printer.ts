import { DEFAULT_SETTINGS } from '../model/defaults';
import type {
  Block,
  DoWhileBlock,
  ForBlock,
  GostDocument,
  IfBlock,
  Lang,
  ReturnBlock,
  Scheme,
  SwitchBlock,
  WhileBlock,
} from '../model/types';
import { ATTRIBUTE_ORDER, KEYWORDS, SETTINGS, attributeName, type KeywordKey } from './keywords';

const INDENT = '  ';

/** Каноническая печать документа (раздел 3.3). Ключевые слова — по settings.language. */
export function print(doc: GostDocument): string {
  const lang = doc.settings.language;
  const preamble: string[] = [];
  if (doc.title !== undefined) preamble.push(`${kw('document', lang)} ${quote(doc.title)}`);
  preamble.push(...settingsLines(doc, lang));

  const chunks: string[][] = [];
  if (preamble.length > 0) chunks.push(preamble);
  for (const scheme of doc.schemes) chunks.push(schemeLines(scheme, lang));
  return chunks.map((chunk) => chunk.join('\n')).join('\n\n') + '\n';
}

function kw(key: KeywordKey, lang: Lang): string {
  return KEYWORDS[key][lang];
}

function quote(text: string): string {
  const escaped = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
  return `"${escaped}"`;
}

/** Атрибуты в квадратных скобках; пустой список — пустая строка. */
function attrText(parts: string[]): string {
  return parts.length === 0 ? '' : ` [${parts.join(', ')}]`;
}

function settingsLines(doc: GostDocument, lang: Lang): string[] {
  const lines: string[] = [];
  for (const def of SETTINGS) {
    const value = String(doc.settings[def.key]);
    if (value === String(DEFAULT_SETTINGS[def.key])) continue;
    const entry = def.values.find((v) => v.value === value);
    if (entry === undefined) throw new Error(`неизвестное значение настройки ${def.key}: ${value}`);
    lines.push(`${INDENT}${def.name[lang]}: ${entry.name[lang]}`);
  }
  if (lines.length === 0) return [];
  return [`${kw('settings', lang)}:`, ...lines];
}

function schemeLines(scheme: Scheme, lang: Lang): string[] {
  const attrs: string[] = [];
  if (scheme.startText !== undefined) {
    attrs.push(`${attributeName('start', lang)} ${quote(scheme.startText)}`);
  }
  if (scheme.endText !== undefined) {
    attrs.push(`${attributeName('end', lang)} ${quote(scheme.endText)}`);
  }
  const head = `${kw(scheme.kind, lang)} ${quote(scheme.name)}${attrText(attrs)}:`;
  return [head, ...bodyLines(scheme.body, 1, lang)];
}

/** Тело блока; пустое тело печатается как «пусто». */
function bodyLines(blocks: Block[], depth: number, lang: Lang): string[] {
  if (blocks.length === 0) return [`${INDENT.repeat(depth)}${kw('pass', lang)}`];
  return blocks.flatMap((block) => blockLines(block, depth, lang));
}

/** Атрибуты, общие для блоков (порядок — как в таблице атрибутов). */
function blockAttrs(block: Block, lang: Lang): string[] {
  const parts: string[] = [];
  for (const key of ATTRIBUTE_ORDER) {
    if (key === 'comment' && block.comment !== undefined) {
      parts.push(`${attributeName(key, lang)} ${quote(block.comment)}`);
    } else if (key === 'pageBreak' && block.pageBreak) {
      parts.push(attributeName(key, lang));
    } else if (key === 'invert' && block.kind === 'if' && block.invert) {
      parts.push(attributeName(key, lang));
    }
  }
  return parts;
}

function blockLines(block: Block, depth: number, lang: Lang): string[] {
  const pad = INDENT.repeat(depth);
  const attrs = attrText(blockAttrs(block, lang));
  switch (block.kind) {
    case 'process':
    case 'input':
    case 'output':
    case 'call':
      return [`${pad}${kw(block.kind, lang)} ${quote(block.text)}${attrs}`];
    case 'break':
      return [`${pad}${kw('break', lang)}${attrs}`];
    case 'continue':
      return [`${pad}${kw('continue', lang)}${attrs}`];
    case 'return':
      return [`${pad}${returnText(block, lang)}${attrs}`];
    case 'if':
      return ifLines(block, depth, lang, 'if');
    case 'for':
      return forLines(block, depth, lang);
    case 'while':
      return whileLines(block, depth, lang);
    case 'do-while':
      return doWhileLines(block, depth, lang);
    case 'switch':
      return switchLines(block, depth, lang);
  }
}

function returnText(block: ReturnBlock, lang: Lang): string {
  const text = block.text === undefined ? '' : ` ${quote(block.text)}`;
  return `${kw('return', lang)}${text}`;
}

function ifLines(block: IfBlock, depth: number, lang: Lang, keyword: 'if' | 'elseIf'): string[] {
  const pad = INDENT.repeat(depth);
  const head = `${pad}${kw(keyword, lang)} ${quote(block.cond)}${attrText(blockAttrs(block, lang))}:`;
  const lines = [head, ...bodyLines(block.then, depth + 1, lang)];
  if (block.else === undefined) return lines;

  const only = block.else.length === 1 ? block.else[0] : undefined;
  if (only !== undefined && only.kind === 'if' && only.comment === undefined && !only.pageBreak) {
    return [...lines, ...ifLines(only, depth, lang, 'elseIf')];
  }
  return [...lines, `${pad}${kw('else', lang)}:`, ...bodyLines(block.else, depth + 1, lang)];
}

function forLines(block: ForBlock, depth: number, lang: Lang): string[] {
  const pad = INDENT.repeat(depth);
  const head = `${pad}${kw('for', lang)} ${quote(block.header)}${attrText(blockAttrs(block, lang))}:`;
  return [head, ...bodyLines(block.body, depth + 1, lang)];
}

function whileLines(block: WhileBlock, depth: number, lang: Lang): string[] {
  const pad = INDENT.repeat(depth);
  const head = `${pad}${kw('while', lang)} ${quote(block.cond)}${attrText(blockAttrs(block, lang))}:`;
  return [head, ...bodyLines(block.body, depth + 1, lang)];
}

function doWhileLines(block: DoWhileBlock, depth: number, lang: Lang): string[] {
  const pad = INDENT.repeat(depth);
  const head = `${pad}${kw('doWhile', lang)} ${quote(block.cond)}${attrText(blockAttrs(block, lang))}:`;
  return [head, ...bodyLines(block.body, depth + 1, lang)];
}

function switchLines(block: SwitchBlock, depth: number, lang: Lang): string[] {
  const pad = INDENT.repeat(depth);
  const casePad = INDENT.repeat(depth + 1);
  const bodyDepth = depth + 2;
  const lines = [
    `${pad}${kw('switch', lang)} ${quote(block.expr)}${attrText(blockAttrs(block, lang))}:`,
  ];
  for (const c of block.cases) {
    const caseAttrs = c.fallthrough ? attrText([attributeName('fallthrough', lang)]) : '';
    lines.push(`${casePad}${kw('case', lang)} ${quote(c.value)}${caseAttrs}:`);
    lines.push(...bodyLines(c.body, bodyDepth, lang));
  }
  if (block.default !== undefined) {
    lines.push(`${casePad}${kw('else', lang)}:`);
    lines.push(...bodyLines(block.default, bodyDepth, lang));
  }
  return lines;
}
