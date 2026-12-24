import type { Diagnostic, GostDocument } from '../model/types';
import { validateDocument } from '../model/validate';
import type { ParseResult } from '../dsl/parser';

export function toJSON(doc: GostDocument): string {
  return JSON.stringify(doc, null, 2);
}

/**
 * Разбор JSON с проверкой формы. Некорректная форма — JSON-SHAPE (с путём к полю),
 * синтаксически неверный JSON — JSON-SYNTAX. При успехе выполняется validateDocument.
 */
export function fromJSON(json: string): ParseResult {
  let value: unknown;
  try {
    value = JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { diagnostics: [errorDiagnostic('JSON-SYNTAX', `некорректный JSON: ${reason}`)] };
  }

  try {
    checkDocument(value);
  } catch (error) {
    if (error instanceof ShapeError) {
      return { diagnostics: [errorDiagnostic('JSON-SHAPE', `${error.path}: ${error.reason}`)] };
    }
    throw error;
  }

  const document = value as GostDocument;
  const diagnostics = validateDocument(document);
  if (diagnostics.some((d) => d.severity === 'error')) return { diagnostics };
  return { document, diagnostics };
}

function errorDiagnostic(code: string, message: string): Diagnostic {
  return { severity: 'error', code, message };
}

// ---- проверка формы ----

class ShapeError extends Error {
  constructor(
    readonly path: string,
    readonly reason: string,
  ) {
    super(reason);
    this.name = 'ShapeError';
  }
}

type Check = (value: unknown, path: string) => void;

interface FieldSpec {
  check: Check;
  optional?: boolean;
}

type Spec = Record<string, FieldSpec>;

function fail(path: string, reason: string): never {
  throw new ShapeError(path || '(корень)', reason);
}

function join(path: string, key: string): string {
  return path === '' ? key : `${path}.${key}`;
}

function expectObject(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(path, 'ожидался объект');
  }
  return value as Record<string, unknown>;
}

function expectArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, 'ожидался массив');
  return value;
}

/** Проверяет объект по спецификации полей: обязательные, необязательные, лишние. */
function checkFields(value: unknown, path: string, spec: Spec): void {
  const object = expectObject(value, path);
  for (const [key, field] of Object.entries(spec)) {
    if (!Object.hasOwn(object, key)) {
      if (!field.optional) fail(join(path, key), 'отсутствует обязательное поле');
      continue;
    }
    field.check(object[key], join(path, key));
  }
  for (const key of Object.keys(object)) {
    if (!Object.hasOwn(spec, key)) fail(join(path, key), 'неизвестное поле');
  }
}

const str: Check = (value, path) => {
  if (typeof value !== 'string') fail(path, 'ожидалась строка');
};

const bool: Check = (value, path) => {
  if (typeof value !== 'boolean') fail(path, 'ожидалось логическое значение');
};

function oneOf(allowed: readonly unknown[]): Check {
  return (value, path) => {
    if (!allowed.includes(value)) {
      fail(path, `ожидалось одно из: ${allowed.map((a) => JSON.stringify(a)).join(', ')}`);
    }
  };
}

const blocks: Check = (value, path) => {
  expectArray(value, path).forEach((block, i) => checkBlock(block, `${path}[${i}]`));
};

const cases: Check = (value, path) => {
  expectArray(value, path).forEach((item, i) => {
    checkFields(item, `${path}[${i}]`, {
      id: { check: str },
      value: { check: str },
      body: { check: blocks },
      fallthrough: { check: bool, optional: true },
    });
  });
};

const req = (check: Check): FieldSpec => ({ check });
const opt = (check: Check): FieldSpec => ({ check, optional: true });

const BASE_BLOCK: Spec = {
  kind: req(str),
  id: req(str),
  comment: opt(str),
  pageBreak: opt(bool),
};

const TEXT_BLOCK: Spec = { ...BASE_BLOCK, text: req(str) };

const BLOCK_SPECS: Record<string, Spec> = {
  process: TEXT_BLOCK,
  input: TEXT_BLOCK,
  output: TEXT_BLOCK,
  call: TEXT_BLOCK,
  if: {
    ...BASE_BLOCK,
    cond: req(str),
    then: req(blocks),
    else: opt(blocks),
    invert: opt(bool),
  },
  for: { ...BASE_BLOCK, header: req(str), body: req(blocks) },
  while: { ...BASE_BLOCK, cond: req(str), body: req(blocks) },
  'do-while': { ...BASE_BLOCK, cond: req(str), body: req(blocks) },
  switch: { ...BASE_BLOCK, expr: req(str), cases: req(cases), default: opt(blocks) },
  break: BASE_BLOCK,
  continue: BASE_BLOCK,
  return: { ...BASE_BLOCK, text: opt(str) },
};

function checkBlock(value: unknown, path: string): void {
  const object = expectObject(value, path);
  if (!Object.hasOwn(object, 'kind')) fail(join(path, 'kind'), 'отсутствует обязательное поле');
  const kind = object.kind;
  if (typeof kind !== 'string' || !Object.hasOwn(BLOCK_SPECS, kind)) {
    fail(join(path, 'kind'), `неизвестный вид блока ${JSON.stringify(kind)}`);
  }
  checkFields(value, path, BLOCK_SPECS[kind]!);
}

const SCHEME_SPEC: Spec = {
  id: req(str),
  kind: req(oneOf(['algorithm', 'function'])),
  name: req(str),
  startText: opt(str),
  endText: opt(str),
  body: req(blocks),
};

const SETTINGS_SPEC: Spec = {
  notation: req(oneOf(['math', 'code'])),
  loops: req(oneOf(['classic', 'loop-limit'])),
  returnStyle: req(oneOf(['line', 'terminator'])),
  size: req(oneOf(['auto', 10, 15, 20])),
  language: req(oneOf(['ru', 'en'])),
};

function checkDocument(value: unknown): void {
  checkFields(value, '', {
    title: opt(str),
    settings: { check: (v, p) => checkFields(v, p, SETTINGS_SPEC) },
    schemes: {
      check: (v, p) => {
        const items = expectArray(v, p);
        if (items.length === 0) fail(p, 'нужна хотя бы одна схема');
        items.forEach((item, i) => checkFields(item, `${p}[${i}]`, SCHEME_SPEC));
      },
    },
  });
}
