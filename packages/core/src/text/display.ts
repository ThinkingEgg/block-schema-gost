import type { Block, DocumentSettings, DoWhileBlock, Scheme, WhileBlock } from '../model/types';
import { toMath } from './notation';
import { t } from './strings';

/** Пользовательская часть текста: нотация применяется только при `notation: 'math'`. */
function userText(text: string, settings: DocumentSettings): string {
  return settings.notation === 'math' ? toMath(text, settings.language) : text;
}

/**
 * Текст символа блока (раздел 4.2). `null` — блок не рисуется одним символом:
 * `break`, `continue`, `return` без текста в режиме `line`, а также `while` и `do-while`
 * (они рисуются парой «Граница цикла», см. loopLimitTexts).
 */
export function blockSymbolText(
  block: Block,
  settings: DocumentSettings,
  scheme: Scheme,
): string | null {
  const lang = settings.language;
  switch (block.kind) {
    case 'process':
    case 'call':
      return userText(block.text, settings);
    case 'input':
      return `${t('input', lang)} ${userText(block.text, settings)}`;
    case 'output':
      return `${t('output', lang)} ${userText(block.text, settings)}`;
    case 'if':
      return userText(block.cond, settings);
    case 'switch':
      return userText(block.expr, settings);
    case 'for':
      return userText(block.header, settings);
    case 'while':
    case 'do-while':
      return null;
    case 'return':
      if (block.text) return `${t('return', lang)} ${userText(block.text, settings)}`;
      return settings.returnStyle === 'terminator' ? schemeEndText(scheme, settings) : null;
    case 'break':
    case 'continue':
      return null;
  }
}

/** Текст терминатора «Начало» схемы: атрибут `начало`, либо «Начало» для алгоритма, имя для функции. */
export function schemeStartText(scheme: Scheme, settings: DocumentSettings): string {
  if (scheme.startText !== undefined) return scheme.startText;
  return scheme.kind === 'algorithm' ? t('start', settings.language) : scheme.name;
}

/** Текст терминатора «Конец» схемы: атрибут `конец`, либо «Конец». */
export function schemeEndText(scheme: Scheme, settings: DocumentSettings): string {
  return scheme.endText ?? t('end', settings.language);
}

/**
 * Части «Границы цикла» для N-го условного цикла (раздел 7.5).
 * Строки разделены `\n`.
 */
export function loopLimitTexts(
  block: WhileBlock | DoWhileBlock,
  n: number,
  settings: DocumentSettings,
): { open: string; close: string } {
  const lang = settings.language;
  const name = `${t('loop', lang)} ${n}`;
  const condLine = `${t('while', lang)} ${userText(block.cond, settings)}`;
  if (block.kind === 'while') {
    return { open: `${name}\n${condLine}`, close: name };
  }
  return { open: name, close: `${name}\n${condLine}` };
}
