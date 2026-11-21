import * as fc from 'fast-check';
import {
  parse,
  print,
  validateDocument,
  type Block,
  type DocumentSettings,
  type ForBlock,
  type GostDocument,
  type IfBlock,
  type Scheme,
  type SwitchBlock,
  type SwitchCase,
} from '../src/index';

/** Глубина вложенности составных блоков: составной блок допустим, пока depth < MAX_DEPTH. */
const MAX_DEPTH = 4;

/** Текст: латиница, кириллица, цифры, пробелы и знаки; кавычки и обратная косая — редко. */
const COMMON_CHARS = [
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
  ...'абвгдеёжзийклмнопрстуфхцчшщъыьэюяАБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ',
  ...'0123456789',
  ...'+-*/=<>!&|()[],.',
  ...'          ',
];
const RARE_CHARS = ['"', '\\'];

const charArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 60, arbitrary: fc.constantFrom(...COMMON_CHARS) },
  { weight: 1, arbitrary: fc.constantFrom(...RARE_CHARS) },
);

/** Непустой текст 1–24 символа без пробелов по краям. */
const textArb: fc.Arbitrary<string> = fc
  .array(charArb, { minLength: 1, maxLength: 24 })
  .map((chars) => chars.join('').replace(/^ +| +$/g, '') || 'x');

/** Значение с вероятностью 1/oneIn, иначе undefined: поле в модели отсутствует. */
function maybe<T>(arb: fc.Arbitrary<T>, oneIn: number): fc.Arbitrary<T | undefined> {
  return fc.oneof(
    { weight: oneIn - 1, arbitrary: fc.constant(undefined) },
    { weight: 1, arbitrary: arb },
  );
}

function pick<T>(choices: fc.WeightedArbitrary<T>[]): fc.Arbitrary<T> {
  return fc.oneof(
    ...(choices as [fc.WeightedArbitrary<T>, ...fc.WeightedArbitrary<T>[]]),
  ) as fc.Arbitrary<T>;
}

const pageBreakArb = maybe(fc.constant(true as const), 8);

const settingsArb: fc.Arbitrary<DocumentSettings> = fc.record({
  notation: fc.constantFrom<DocumentSettings['notation']>('math', 'code'),
  loops: fc.constantFrom<DocumentSettings['loops']>('classic', 'loop-limit'),
  returnStyle: fc.constantFrom<DocumentSettings['returnStyle']>('line', 'terminator'),
  size: fc.constantFrom<DocumentSettings['size']>('auto', 10, 15, 20),
  language: fc.constantFrom<DocumentSettings['language']>('ru', 'en'),
});

interface Ctx {
  inLoop: boolean; // ближайший объемлющий цикл существует: допустимо «продолжить»
  inBreakable: boolean; // внутри цикла или выбор: допустимо «прервать»
  depth: number; // число объемлющих составных блоков
}

const ROOT: Ctx = { inLoop: false, inBreakable: false, depth: 0 };

function nested(ctx: Ctx, patch: Partial<Ctx> = {}): Ctx {
  return { ...ctx, depth: ctx.depth + 1, ...patch };
}

function simpleArb(): fc.Arbitrary<Block> {
  return fc
    .record({
      kind: fc.constantFrom<'process' | 'input' | 'output' | 'call'>(
        'process',
        'input',
        'output',
        'call',
      ),
      text: textArb,
      comment: maybe(textArb, 5),
      pageBreak: pageBreakArb,
    })
    .map((f): Block => ({ id: '', ...f }));
}

function returnArb(): fc.Arbitrary<Block> {
  return fc
    .record({ text: maybe(textArb, 2), comment: maybe(textArb, 4), pageBreak: pageBreakArb })
    .map(({ text, comment, pageBreak }): Block => ({
      id: '',
      kind: 'return',
      text,
      comment,
      pageBreak,
    }));
}

function plainJumpArb(kind: 'break' | 'continue'): fc.Arbitrary<Block> {
  return fc
    .record({ pageBreak: pageBreakArb })
    .map(({ pageBreak }): Block => ({ id: '', kind, pageBreak }));
}

function jumpArb(ctx: Ctx): fc.Arbitrary<Block> {
  const choices: fc.WeightedArbitrary<Block>[] = [{ weight: 2, arbitrary: returnArb() }];
  if (ctx.inBreakable) choices.push({ weight: 1, arbitrary: plainJumpArb('break') });
  if (ctx.inLoop) choices.push({ weight: 1, arbitrary: plainJumpArb('continue') });
  return pick(choices);
}

function ifArb(ctx: Ctx): fc.Arbitrary<Block> {
  const branch = nested(ctx);
  return fc
    .record({
      cond: textArb,
      invert: maybe(fc.constant(true as const), 3),
      pageBreak: pageBreakArb,
      then: blockListArb(branch),
      otherwise: maybe(blockListArb(branch), 2),
    })
    .map(({ cond, invert, pageBreak, then, otherwise }): Block => {
      const block: IfBlock = { id: '', kind: 'if', cond, then, invert, pageBreak };
      if (otherwise !== undefined) block.else = otherwise;
      return block;
    });
}

function forArb(ctx: Ctx): fc.Arbitrary<Block> {
  return fc
    .record({
      header: textArb,
      pageBreak: pageBreakArb,
      body: blockListArb(nested(ctx, { inLoop: true, inBreakable: true })),
    })
    .map(({ header, pageBreak, body }): Block => {
      const block: ForBlock = { id: '', kind: 'for', header, body, pageBreak };
      return block;
    });
}

function whileArb(ctx: Ctx): fc.Arbitrary<Block> {
  return fc
    .record({
      cond: textArb,
      pageBreak: pageBreakArb,
      body: blockListArb(nested(ctx, { inLoop: true, inBreakable: true })),
    })
    .map(({ cond, pageBreak, body }): Block => ({ id: '', kind: 'while', cond, body, pageBreak }));
}

function doWhileArb(ctx: Ctx): fc.Arbitrary<Block> {
  return fc
    .record({
      cond: textArb,
      pageBreak: pageBreakArb,
      body: blockListArb(nested(ctx, { inLoop: true, inBreakable: true })),
    })
    .map(({ cond, pageBreak, body }): Block => ({
      id: '',
      kind: 'do-while',
      cond,
      body,
      pageBreak,
    }));
}

function switchArb(ctx: Ctx): fc.Arbitrary<Block> {
  const branch = nested(ctx, { inBreakable: true });
  const caseArb: fc.Arbitrary<SwitchCase> = fc
    .record({
      value: textArb,
      fallthrough: maybe(fc.constant(true as const), 4),
      body: blockListArb(branch),
    })
    .map(({ value, fallthrough, body }): SwitchCase => ({ id: '', value, body, fallthrough }));
  return fc
    .record({
      expr: textArb,
      pageBreak: pageBreakArb,
      cases: fc.array(caseArb, { minLength: 1, maxLength: 4 }),
      otherwise: maybe(blockListArb(branch), 2),
    })
    .map(({ expr, pageBreak, cases, otherwise }): Block => {
      const block: SwitchBlock = { id: '', kind: 'switch', expr, pageBreak, cases };
      if (otherwise !== undefined) block.default = otherwise;
      return block;
    });
}

/** Инструкция, не являющаяся переходом. Составные блоки — только при depth < MAX_DEPTH. */
function statementArb(ctx: Ctx): fc.Arbitrary<Block> {
  const choices: fc.WeightedArbitrary<Block>[] = [{ weight: 8, arbitrary: simpleArb() }];
  if (ctx.depth < MAX_DEPTH) {
    choices.push(
      { weight: 2, arbitrary: ifArb(ctx) },
      { weight: 1, arbitrary: forArb(ctx) },
      { weight: 1, arbitrary: whileArb(ctx) },
      { weight: 1, arbitrary: doWhileArb(ctx) },
      { weight: 1, arbitrary: switchArb(ctx) },
    );
  }
  return pick(choices);
}

/**
 * Последовательность 0–4 инструкций. Переход (break/continue/return) может быть только последним
 * элементом последовательности.
 */
function blockListArb(ctx: Ctx): fc.Arbitrary<Block[]> {
  const statement = statementArb(ctx);
  const tail = pick<Block>([
    { weight: 3, arbitrary: statement },
    { weight: 1, arbitrary: jumpArb(ctx) },
  ]);
  return fc
    .tuple(
      fc.array(statement, { minLength: 0, maxLength: 3 }),
      fc.oneof({ weight: 1, arbitrary: fc.constant(null) }, { weight: 3, arbitrary: tail }),
    )
    .map(([init, last]) => (last === null ? init : [...init, last]));
}

function schemeArb(): fc.Arbitrary<Scheme> {
  return fc
    .record({
      kind: fc.constantFrom<Scheme['kind']>('algorithm', 'function'),
      name: textArb,
      startText: maybe(textArb, 3),
      endText: maybe(textArb, 3),
      body: blockListArb(ROOT),
    })
    .map((f): Scheme => ({ id: '', ...f }));
}

/**
 * Подготовка к проверке: уникальные id (нужны validateDocument) и снятие комментария у return,
 * который при данных настройках не рисуется символом (2.1). Работает на копии.
 */
function prepare(doc: GostDocument): GostDocument {
  const copy = JSON.parse(JSON.stringify(doc)) as GostDocument;
  const terminatorReturns = copy.settings.returnStyle === 'terminator';
  let counter = 0;
  const walk = (blocks: Block[]): void => {
    for (const block of blocks) {
      counter++;
      block.id = `b${counter}`;
      switch (block.kind) {
        case 'if':
          walk(block.then);
          if (block.else !== undefined) walk(block.else);
          break;
        case 'for':
        case 'while':
        case 'do-while':
          walk(block.body);
          break;
        case 'switch':
          for (const c of block.cases) {
            counter++;
            c.id = `b${counter}`;
            walk(c.body);
          }
          if (block.default !== undefined) walk(block.default);
          break;
        case 'return':
          if (block.text === undefined && !terminatorReturns) delete block.comment;
          break;
        default:
          break;
      }
    }
  };
  copy.schemes.forEach((scheme, i) => {
    scheme.id = `s${i + 1}`;
    walk(scheme.body);
  });
  return copy;
}

/** Каноническая форма: id и отсутствующие поля такие, как их даёт parse(print(doc)). */
function normalise(doc: GostDocument): GostDocument {
  const result = parse(print(doc));
  if (result.document === undefined) {
    throw new Error(
      `сгенерированный документ не разбирается: ${JSON.stringify(result.diagnostics)}`,
    );
  }
  return result.document;
}

/**
 * Случайные корректные документы: 1–3 схемы, вложенность до 4, переходы только в допустимом
 * контексте и последними в последовательности, без недостижимого кода (validateDocument пуст).
 * Id назначает парсер: результат получен через parse(print(…)).
 */
export function arbDocument(): fc.Arbitrary<GostDocument> {
  return fc
    .record({
      settings: settingsArb,
      title: maybe(textArb, 3),
      schemes: fc.array(schemeArb(), { minLength: 1, maxLength: 3 }),
    })
    .map(({ settings, title, schemes }): GostDocument => ({ title, settings, schemes }))
    .map(prepare)
    .filter((doc) => validateDocument(doc).length === 0)
    .map(normalise);
}
