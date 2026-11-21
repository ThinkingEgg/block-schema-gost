import { DEFAULT_SETTINGS } from '../model/defaults';
import { validateDocument } from '../model/validate';
import type {
  Block,
  Diagnostic,
  DocumentSettings,
  GostDocument,
  IfBlock,
  Lang,
  ReturnBlock,
  Scheme,
  SwitchBlock,
  SwitchCase,
} from '../model/types';
import {
  ATTRIBUTES,
  ATTRIBUTE_BY_TEXT,
  DO_WORDS,
  KEYWORD_BY_TEXT,
  settingDefByText,
  type AttrKey,
  type KeywordKey,
  type SettingDef,
  type SettingKey,
} from './keywords';
import { DslError, tokenize, type Token } from './lexer';

export interface ParseResult {
  document?: GostDocument;
  diagnostics: Diagnostic[];
}

/**
 * Разбор текста DSL. Первая синтаксическая ошибка возвращается как диагностика;
 * после успешного разбора выполняется validateDocument. При любой ошибке document отсутствует.
 */
export function parse(text: string): ParseResult {
  let document: GostDocument;
  try {
    document = new Parser(tokenize(text)).parseDocument();
  } catch (error) {
    if (error instanceof DslError) return { diagnostics: [error.diagnostic] };
    throw error;
  }
  const diagnostics = validateDocument(document);
  if (diagnostics.some((d) => d.severity === 'error')) return { diagnostics };
  return { document, diagnostics };
}

interface AttrValues {
  comment?: string;
  pageBreak?: true;
  invert?: true;
  fallthrough?: true;
  start?: string;
  end?: string;
}

const BLOCK_ATTRS: readonly AttrKey[] = ['comment', 'pageBreak'];
const IF_ATTRS: readonly AttrKey[] = ['comment', 'pageBreak', 'invert'];
const CASE_ATTRS: readonly AttrKey[] = ['fallthrough'];
const SCHEME_ATTRS: readonly AttrKey[] = ['start', 'end'];

function baseAttrs(attrs: AttrValues): { comment?: string; pageBreak?: boolean } {
  const out: { comment?: string; pageBreak?: boolean } = {};
  if (attrs.comment !== undefined) out.comment = attrs.comment;
  if (attrs.pageBreak) out.pageBreak = true;
  return out;
}

interface KeywordMatch {
  key: KeywordKey;
  width: number;
}

class Parser {
  private pos = 0;
  private blockCounter = 0;
  private schemeCounter = 0;

  constructor(private readonly tokens: readonly Token[]) {}

  parseDocument(): GostDocument {
    let title: string | undefined;
    if (this.keywordAt(0)?.key === 'document') {
      this.advance();
      title = this.expectString('после «документ»');
      this.expectNewline();
    }

    let settings: DocumentSettings = { ...DEFAULT_SETTINGS };
    if (this.keywordAt(0)?.key === 'settings') {
      settings = this.parseSettings();
    }

    const schemes: Scheme[] = [];
    while (this.peek().type !== 'EOF') {
      schemes.push(this.parseScheme());
    }
    if (schemes.length === 0) {
      this.fail('DSL-EXPECTED', 'ожидалась хотя бы одна схема (алгоритм или функция)', this.peek());
    }

    return title === undefined ? { settings, schemes } : { title, settings, schemes };
  }

  // ---- настройки ----

  private parseSettings(): DocumentSettings {
    const settings: DocumentSettings = { ...DEFAULT_SETTINGS };
    const seen = new Set<SettingKey>();
    this.advance();
    this.expectColon();
    this.expectNewline();
    this.expectIndent();
    while (this.peek().type !== 'DEDENT') {
      const keyTok = this.peek();
      if (keyTok.type !== 'WORD') this.fail('DSL-EXPECTED', 'ожидалось имя настройки', keyTok);
      this.advance();
      const def = settingDefByText(keyTok.value);
      if (def === undefined) {
        this.fail('DSL-UNKNOWN-SETTING', `неизвестная настройка «${keyTok.value}»`, keyTok);
      }
      if (seen.has(def.key)) {
        this.fail('DSL-DUPLICATE-SETTING', `настройка «${keyTok.value}» задана повторно`, keyTok);
      }
      seen.add(def.key);
      this.expectColon();
      const valueTok = this.peek();
      if (valueTok.type !== 'WORD')
        this.fail('DSL-EXPECTED', 'ожидалось значение настройки', valueTok);
      this.advance();
      this.assignSetting(settings, def, valueTok);
      this.expectNewline();
    }
    if (seen.size === 0) {
      this.fail(
        'DSL-EXPECTED',
        'в блоке «настройки» ожидалась хотя бы одна настройка',
        this.peek(),
      );
    }
    this.advance();
    return settings;
  }

  private assignSetting(settings: DocumentSettings, def: SettingDef, tok: Token): void {
    const found = def.values.find((v) => v.name.ru === tok.value || v.name.en === tok.value);
    if (found === undefined) {
      const allowed = def.values.map((v) => v.name.ru).join(', ');
      this.fail(
        'DSL-BAD-SETTING-VALUE',
        `недопустимое значение «${tok.value}» (допустимы: ${allowed})`,
        tok,
      );
    }
    switch (def.key) {
      case 'notation':
        settings.notation = found.value as DocumentSettings['notation'];
        break;
      case 'loops':
        settings.loops = found.value as DocumentSettings['loops'];
        break;
      case 'returnStyle':
        settings.returnStyle = found.value as DocumentSettings['returnStyle'];
        break;
      case 'size':
        settings.size = found.value === 'auto' ? 'auto' : (Number(found.value) as 10 | 15 | 20);
        break;
      case 'language':
        settings.language = found.value as Lang;
        break;
    }
  }

  // ---- схемы ----

  private parseScheme(): Scheme {
    const kw = this.keywordAt(0);
    if (kw === undefined || (kw.key !== 'algorithm' && kw.key !== 'function')) {
      const tok = this.peek();
      if (tok.type === 'INDENT')
        this.fail('DSL-INDENT', 'неожиданный отступ на верхнем уровне', tok);
      if (kw !== undefined) {
        this.fail('DSL-EXPECTED', `«${tok.value}» здесь не допускается: ожидалась схема`, tok);
      }
      if (tok.type === 'WORD') {
        this.fail('DSL-UNKNOWN-KEYWORD', `неизвестное ключевое слово «${tok.value}»`, tok);
      }
      this.fail('DSL-EXPECTED', 'ожидалась схема (алгоритм или функция)', tok);
    }
    this.consume(kw.width);
    this.schemeCounter++;
    const id = `s${this.schemeCounter}`;
    const kind: Scheme['kind'] = kw.key === 'algorithm' ? 'algorithm' : 'function';
    const name = this.expectString('после ключевого слова схемы');
    const attrs = this.parseAttrs(SCHEME_ATTRS);
    this.expectColon();
    this.expectNewline();
    const body = this.parseBody();
    const scheme: Scheme = { id, kind, name, body };
    if (attrs.start !== undefined) scheme.startText = attrs.start;
    if (attrs.end !== undefined) scheme.endText = attrs.end;
    return scheme;
  }

  // ---- тела и инструкции ----

  private parseBody(): Block[] {
    this.expectIndent();
    const statements: Block[] = [];
    const passes: Token[] = [];
    while (this.peek().type !== 'DEDENT') {
      if (this.keywordAt(0)?.key === 'pass') {
        passes.push(this.advance());
        this.expectNewline();
        continue;
      }
      statements.push(this.parseStatement());
    }
    this.advance();
    if (passes.length > 0 && statements.length + passes.length > 1) {
      this.fail(
        'DSL-EMPTY-BODY-MISUSE',
        '«пусто» допустимо только как единственная инструкция блока',
        passes[0],
      );
    }
    return statements;
  }

  private parseStatement(): Block {
    const tok = this.peek();
    if (tok.type === 'INDENT') this.fail('DSL-INDENT', 'неожиданный отступ', tok);
    const kw = this.keywordAt(0);
    if (kw === undefined) {
      if (tok.type !== 'WORD') this.fail('DSL-EXPECTED', 'ожидалась инструкция', tok);
      if (DO_WORDS.has(tok.value)) {
        this.fail('DSL-EXPECTED', `ожидалось «пока» или «while» после «${tok.value}»`, tok);
      }
      this.fail('DSL-UNKNOWN-KEYWORD', `неизвестное ключевое слово «${tok.value}»`, tok);
    }
    switch (kw.key) {
      case 'process':
      case 'input':
      case 'output':
      case 'call':
        return this.parseTextStatement(kw);
      case 'break':
      case 'continue':
        return this.parseJump(kw);
      case 'return':
        return this.parseReturn();
      case 'if':
        return this.parseIf();
      case 'for':
      case 'while':
      case 'doWhile':
        return this.parseLoop(kw);
      case 'switch':
        return this.parseSwitch();
      case 'else':
      case 'elseIf':
        this.fail('DSL-EXPECTED', `«${tok.value}» допустимо только сразу после блока «если»`, tok);
      case 'case':
        this.fail('DSL-EXPECTED', '«вариант» допустимо только внутри «выбор»', tok);
      default:
        this.fail('DSL-EXPECTED', `«${tok.value}» здесь не допускается`, tok);
    }
  }

  private parseTextStatement(kw: KeywordMatch): Block {
    const id = this.nextBlockId();
    const kind = kw.key as 'process' | 'input' | 'output' | 'call';
    const kwTok = this.peek();
    this.consume(kw.width);
    const text = this.expectString(`после «${kwTok.value}»`);
    const attrs = this.parseAttrs(BLOCK_ATTRS);
    this.expectNewline();
    return { id, kind, text, ...baseAttrs(attrs) };
  }

  private parseJump(kw: KeywordMatch): Block {
    const id = this.nextBlockId();
    this.consume(kw.width);
    const attrs = this.parseAttrs(BLOCK_ATTRS);
    this.expectNewline();
    if (kw.key === 'break') return { id, kind: 'break', ...baseAttrs(attrs) };
    return { id, kind: 'continue', ...baseAttrs(attrs) };
  }

  private parseReturn(): Block {
    const id = this.nextBlockId();
    this.advance();
    let text: string | undefined;
    if (this.peek().type === 'STRING') text = this.advance().value;
    const attrs = this.parseAttrs(BLOCK_ATTRS);
    this.expectNewline();
    const block: ReturnBlock = { id, kind: 'return', ...baseAttrs(attrs) };
    if (text !== undefined) block.text = text;
    return block;
  }

  private parseIf(): IfBlock {
    const id = this.nextBlockId();
    this.advance();
    const root = this.parseIfClause(id);
    let tail = root;
    for (;;) {
      const kw = this.keywordAt(0);
      if (kw?.key === 'elseIf') {
        this.consume(kw.width);
        const next = this.parseIfClause(this.nextBlockId());
        tail.else = [next];
        tail = next;
        continue;
      }
      if (kw?.key === 'else') {
        this.consume(kw.width);
        this.expectColon();
        this.expectNewline();
        tail.else = this.parseBody();
      }
      break;
    }
    return root;
  }

  /** Условие, атрибуты и тело ветки «если» / «иначе если»; ключевое слово уже прочитано. */
  private parseIfClause(id: string): IfBlock {
    const cond = this.expectString('после «если»');
    const attrs = this.parseAttrs(IF_ATTRS);
    this.expectColon();
    this.expectNewline();
    const then = this.parseBody();
    const block: IfBlock = { id, kind: 'if', cond, then, ...baseAttrs(attrs) };
    if (attrs.invert) block.invert = true;
    return block;
  }

  private parseLoop(kw: KeywordMatch): Block {
    const id = this.nextBlockId();
    const kwTok = this.peek();
    this.consume(kw.width);
    const text = this.expectString(`после «${kwTok.value}»`);
    const attrs = this.parseAttrs(BLOCK_ATTRS);
    this.expectColon();
    this.expectNewline();
    const body = this.parseBody();
    if (kw.key === 'for') return { id, kind: 'for', header: text, body, ...baseAttrs(attrs) };
    if (kw.key === 'while') return { id, kind: 'while', cond: text, body, ...baseAttrs(attrs) };
    return { id, kind: 'do-while', cond: text, body, ...baseAttrs(attrs) };
  }

  private parseSwitch(): SwitchBlock {
    const id = this.nextBlockId();
    const kwTok = this.advance();
    const expr = this.expectString(`после «${kwTok.value}»`);
    const attrs = this.parseAttrs(BLOCK_ATTRS);
    this.expectColon();
    this.expectNewline();
    this.expectIndent();

    const cases: SwitchCase[] = [];
    let defaultBody: Block[] | undefined;
    while (this.peek().type !== 'DEDENT') {
      const kw = this.keywordAt(0);
      const tok = this.peek();
      if (kw?.key === 'case') {
        if (defaultBody !== undefined) {
          this.fail('DSL-EXPECTED', '«вариант» не может идти после «иначе»', tok);
        }
        this.consume(kw.width);
        const caseId = this.nextBlockId();
        const value = this.expectString('после «вариант»');
        const caseAttrs = this.parseAttrs(CASE_ATTRS);
        this.expectColon();
        this.expectNewline();
        const body = this.parseBody();
        const switchCase: SwitchCase = { id: caseId, value, body };
        if (caseAttrs.fallthrough) switchCase.fallthrough = true;
        cases.push(switchCase);
      } else if (kw?.key === 'else') {
        if (defaultBody !== undefined)
          this.fail('DSL-EXPECTED', 'повторный «иначе» в «выбор»', tok);
        this.consume(kw.width);
        this.expectColon();
        this.expectNewline();
        defaultBody = this.parseBody();
      } else {
        this.fail('DSL-EXPECTED', 'в «выбор» ожидался «вариант» или «иначе»', tok);
      }
    }
    this.advance();
    if (cases.length === 0) {
      this.fail('DSL-EXPECTED', 'в «выбор» нужен хотя бы один «вариант»', kwTok);
    }
    const block: SwitchBlock = { id, kind: 'switch', expr, cases, ...baseAttrs(attrs) };
    if (defaultBody !== undefined) block.default = defaultBody;
    return block;
  }

  // ---- атрибуты ----

  /** Необязательный список `[атрибут, ...]` в конце строки. */
  private parseAttrs(allowed: readonly AttrKey[]): AttrValues {
    const result: AttrValues = {};
    if (this.peek().type !== '[') return result;
    this.advance();
    const seen = new Set<AttrKey>();
    for (;;) {
      const nameTok = this.peek();
      if (nameTok.type !== 'WORD') this.fail('DSL-EXPECTED', 'ожидалось имя атрибута', nameTok);
      this.advance();
      const key = ATTRIBUTE_BY_TEXT.get(nameTok.value);
      if (key === undefined) {
        this.fail('DSL-UNKNOWN-ATTRIBUTE', `неизвестный атрибут «${nameTok.value}»`, nameTok);
      }
      if (!allowed.includes(key)) {
        this.fail(
          'DSL-ATTRIBUTE-NOT-ALLOWED',
          `атрибут «${nameTok.value}» здесь не допускается`,
          nameTok,
        );
      }
      if (seen.has(key)) {
        this.fail('DSL-DUPLICATE-ATTRIBUTE', `атрибут «${nameTok.value}» указан повторно`, nameTok);
      }
      seen.add(key);
      this.assignAttr(result, key, nameTok);
      if (this.peek().type !== ',') break;
      this.advance();
    }
    if (this.peek().type !== ']') this.fail('DSL-EXPECTED', 'ожидалась «]»', this.peek());
    this.advance();
    return result;
  }

  private assignAttr(result: AttrValues, key: AttrKey, nameTok: Token): void {
    if (!ATTRIBUTES[key].hasValue) {
      if (this.peek().type === 'STRING') {
        this.fail('DSL-EXPECTED', `атрибут «${nameTok.value}» не принимает значение`, this.peek());
      }
      if (key === 'pageBreak') result.pageBreak = true;
      else if (key === 'invert') result.invert = true;
      else result.fallthrough = true;
      return;
    }
    const valueTok = this.peek();
    if (valueTok.type !== 'STRING') {
      this.fail('DSL-EXPECTED', `ожидалась строка в кавычках после «${nameTok.value}»`, valueTok);
    }
    this.advance();
    if (key === 'comment') result.comment = valueTok.value;
    else if (key === 'start') result.start = valueTok.value;
    else result.end = valueTok.value;
  }

  // ---- низкоуровневые помощники ----

  private keywordAt(offset: number): KeywordMatch | undefined {
    const first = this.peek(offset);
    if (first.type !== 'WORD') return undefined;
    const second = this.peek(offset + 1);
    if (second.type === 'WORD') {
      const pair = KEYWORD_BY_TEXT.get(`${first.value} ${second.value}`);
      if (pair !== undefined) return { key: pair, width: 2 };
    }
    const single = KEYWORD_BY_TEXT.get(first.value);
    return single === undefined ? undefined : { key: single, width: 1 };
  }

  private nextBlockId(): string {
    this.blockCounter++;
    return `b${this.blockCounter}`;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private advance(): Token {
    const tok = this.peek();
    if (tok.type !== 'EOF') this.pos++;
    return tok;
  }

  private consume(count: number): void {
    for (let i = 0; i < count; i++) this.advance();
  }

  private expectString(context: string): string {
    const tok = this.peek();
    if (tok.type !== 'STRING') {
      this.fail('DSL-EXPECTED', `ожидалась строка в кавычках ${context}`, tok);
    }
    this.advance();
    return tok.value;
  }

  private expectColon(): void {
    const tok = this.peek();
    if (tok.type !== ':') this.fail('DSL-EXPECTED', 'ожидалось «:»', tok);
    this.advance();
  }

  private expectNewline(): void {
    const tok = this.peek();
    if (tok.type !== 'NEWLINE') this.fail('DSL-EXPECTED', 'ожидался конец строки', tok);
    this.advance();
  }

  private expectIndent(): void {
    const tok = this.peek();
    if (tok.type !== 'INDENT') this.fail('DSL-INDENT', 'ожидался блок с отступом', tok);
    this.advance();
  }

  private fail(code: string, message: string, tok: Token): never {
    throw new DslError(code, message, tok.line, tok.column);
  }
}
