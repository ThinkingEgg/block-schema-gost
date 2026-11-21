import type { Diagnostic } from '../model/types';

export type TokenType =
  'WORD' | 'STRING' | '[' | ']' | ',' | ':' | 'NEWLINE' | 'INDENT' | 'DEDENT' | 'EOF';

export interface Token {
  type: TokenType;
  /** WORD — текст слова; STRING — значение после обработки escape-последовательностей. */
  value: string;
  line: number;
  column: number;
}

/** Синтаксическая ошибка DSL. Внутренний тип: парсер превращает его в Diagnostic. */
export class DslError extends Error {
  readonly diagnostic: Diagnostic;

  constructor(code: string, message: string, line: number, column: number) {
    super(message);
    this.name = 'DslError';
    this.diagnostic = { severity: 'error', code, message, line, column };
  }
}

/** Слово: буквы, цифры, `_`; внутри допускается `-` (например, `page-break`, `loop-limit`). */
const WORD_RE = /[\p{L}\p{N}_][\p{L}\p{N}_-]*/uy;

/** Строки -> токены с INDENT/DEDENT. Пустые строки пропускаются. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const indents: number[] = [0];
  // Ведущий BOM (его добавляет Блокнот) не является частью текста: колонки считаются без него.
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = body.split('\n');

  for (let index = 0; index < lines.length; index++) {
    const line = index + 1;
    const raw = lines[index]!.replace(/\r$/, '');

    let indent = 0;
    while (indent < raw.length && (raw[indent] === ' ' || raw[indent] === '\t')) indent++;
    if (raw.slice(indent).trim() === '') continue;

    const tab = raw.slice(0, indent).indexOf('\t');
    if (tab >= 0) {
      throw new DslError(
        'DSL-TAB',
        'табуляция в отступе недопустима: используйте пробелы (2 на уровень)',
        line,
        tab + 1,
      );
    }
    if (raw[indent] === '#') throw commentError(line, indent + 1);

    pushIndentChanges(tokens, indents, indent, line);
    tokenizeLine(raw, indent, line, tokens);
    tokens.push({ type: 'NEWLINE', value: '', line, column: raw.length + 1 });
  }

  const lastLine = lines.length;
  while (indents.length > 1) {
    indents.pop();
    tokens.push({ type: 'DEDENT', value: '', line: lastLine, column: 1 });
  }
  tokens.push({ type: 'EOF', value: '', line: lastLine, column: 1 });
  return tokens;
}

function commentError(line: number, column: number): DslError {
  return new DslError(
    'DSL-COMMENT',
    'комментарии в файле не поддерживаются; используйте атрибут [комментарий "…"]',
    line,
    column,
  );
}

function pushIndentChanges(tokens: Token[], indents: number[], indent: number, line: number): void {
  const top = indents[indents.length - 1]!;
  if (indent > top) {
    indents.push(indent);
    tokens.push({ type: 'INDENT', value: '', line, column: indent + 1 });
    return;
  }
  if (indent === top) return;
  while (indents[indents.length - 1]! > indent) {
    indents.pop();
    tokens.push({ type: 'DEDENT', value: '', line, column: indent + 1 });
  }
  if (indents[indents.length - 1] !== indent) {
    throw new DslError(
      'DSL-INDENT',
      'несогласованный отступ: уровень не совпадает ни с одним открытым блоком',
      line,
      indent + 1,
    );
  }
}

function tokenizeLine(raw: string, start: number, line: number, tokens: Token[]): void {
  let pos = start;
  while (pos < raw.length) {
    const ch = raw[pos]!;
    const column = pos + 1;
    if (ch === ' ' || ch === '\t') {
      pos++;
    } else if (ch === '"') {
      const { value, end } = readString(raw, pos, line);
      tokens.push({ type: 'STRING', value, line, column });
      pos = end;
    } else if (ch === '[' || ch === ']' || ch === ',' || ch === ':') {
      tokens.push({ type: ch, value: ch, line, column });
      pos++;
    } else if (ch === '#') {
      throw commentError(line, column);
    } else {
      WORD_RE.lastIndex = pos;
      const match = WORD_RE.exec(raw);
      if (match === null) {
        throw new DslError('DSL-EXPECTED', `неожиданный символ «${ch}»`, line, column);
      }
      tokens.push({ type: 'WORD', value: match[0], line, column });
      pos += match[0].length;
    }
  }
}

/** Читает строку, начинающуюся с кавычки в позиции `start`. Возвращает значение и позицию после закрывающей кавычки. */
function readString(raw: string, start: number, line: number): { value: string; end: number } {
  const unterminated = () =>
    new DslError('DSL-UNTERMINATED-STRING', 'незакрытая строка', line, start + 1);
  let value = '';
  let pos = start + 1;
  for (;;) {
    if (pos >= raw.length) throw unterminated();
    const ch = raw[pos]!;
    if (ch === '"') return { value, end: pos + 1 };
    if (ch === '\\') {
      if (pos + 1 >= raw.length) throw unterminated();
      const esc = raw[pos + 1]!;
      if (esc === '"') value += '"';
      else if (esc === '\\') value += '\\';
      else if (esc === 'n') value += '\n';
      else {
        throw new DslError(
          'DSL-EXPECTED',
          `недопустимая escape-последовательность «\\${esc}» (допустимы \\", \\\\, \\n)`,
          line,
          pos + 1,
        );
      }
      pos += 2;
      continue;
    }
    value += ch;
    pos++;
  }
}
