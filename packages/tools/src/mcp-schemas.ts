import { z } from 'zod';

/** Максимум операций в одном вызове gost_edit. */
export const MAX_EDIT_OPERATIONS = 50;

/** Диагностика ядра плюс необязательный идентификатор схемы для проверок макета. */
export const diagnosticSchema = z.strictObject({
  severity: z.enum(['error', 'warning']),
  code: z.string(),
  message: z.string(),
  line: z.number().int().optional(),
  column: z.number().int().optional(),
  blockId: z.string().optional(),
  schemeId: z.string().optional(),
});

const slotRefSchema = z.strictObject({
  ownerId: z.string(),
  field: z.enum(['body', 'then', 'else', 'default']),
  index: z.number().int().min(0),
});

const textBlockSchema = (kind: 'process' | 'input' | 'output' | 'call') =>
  z.strictObject({ kind: z.literal(kind), text: z.string() });

const newBlockSchema = z.discriminatedUnion('kind', [
  textBlockSchema('process'),
  textBlockSchema('input'),
  textBlockSchema('output'),
  textBlockSchema('call'),
  z.strictObject({ kind: z.literal('if'), cond: z.string(), withElse: z.boolean().optional() }),
  z.strictObject({ kind: z.literal('for'), header: z.string() }),
  z.strictObject({ kind: z.literal('while'), cond: z.string() }),
  z.strictObject({ kind: z.literal('do-while'), cond: z.string() }),
  z.strictObject({
    kind: z.literal('switch'),
    expr: z.string(),
    cases: z.array(z.string()),
    withDefault: z.boolean().optional(),
  }),
  z.strictObject({ kind: z.literal('break') }),
  z.strictObject({ kind: z.literal('continue') }),
  z.strictObject({ kind: z.literal('return'), text: z.string().optional() }),
]);

const attrNameSchema = z.enum([
  'comment',
  'pageBreak',
  'invert',
  'fallthrough',
  'startText',
  'endText',
]);

const attrValueSchema = z.union([z.string(), z.boolean(), z.null()]);

const settingKeySchema = z.enum(['notation', 'loops', 'returnStyle', 'size', 'language']);

// Все допустимые значения настроек; соответствие «ключ → значение» дополнительно
// проверяет applyEdit и возвращает диагностику EDIT-WRONG-KIND.
const settingValueSchema = z.union([
  z.enum(['math', 'code', 'classic', 'loop-limit', 'line', 'terminator', 'auto', 'ru', 'en']),
  z.literal(10),
  z.literal(15),
  z.literal(20),
]);

const editOpSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('insert'), at: slotRefSchema, block: newBlockSchema }),
  z.strictObject({ op: z.literal('delete'), id: z.string() }),
  z.strictObject({ op: z.literal('move'), id: z.string(), to: slotRefSchema }),
  z.strictObject({ op: z.literal('setText'), id: z.string(), text: z.string() }),
  z.strictObject({
    op: z.literal('setAttr'),
    id: z.string(),
    attr: attrNameSchema,
    value: attrValueSchema,
  }),
  z.strictObject({ op: z.literal('setElse'), id: z.string(), present: z.boolean() }),
  z.strictObject({ op: z.literal('setDefault'), id: z.string(), present: z.boolean() }),
  z.strictObject({
    op: z.literal('insertCase'),
    switchId: z.string(),
    index: z.number().int().min(0),
    value: z.string(),
  }),
  z.strictObject({
    op: z.literal('setSetting'),
    key: settingKeySchema,
    value: settingValueSchema,
  }),
  z.strictObject({ op: z.literal('setTitle'), title: z.string().nullable() }),
  z.strictObject({
    op: z.literal('insertScheme'),
    index: z.number().int().min(0),
    kind: z.enum(['algorithm', 'function']),
    name: z.string(),
  }),
  z.strictObject({ op: z.literal('deleteScheme'), id: z.string() }),
]);

export const listInputSchema = z.strictObject({});

export const readInputSchema = z.strictObject({ file: z.string() });

export const checkInputSchema = z.strictObject({ file: z.string() });

export const svgInputSchema = z.strictObject({
  file: z.string(),
  schemeId: z.string().optional(),
});

export const editInputSchema = z.strictObject({
  file: z.string(),
  revision: z.string().min(1),
  operations: z.array(editOpSchema).min(1).max(MAX_EDIT_OPERATIONS),
  preview: z.boolean().optional(),
  confirm: z.boolean().optional(),
});

const revisionSchema = z.string();

export const listOutputSchema = z.strictObject({
  writeEnabled: z.boolean(),
  files: z.array(
    z.strictObject({
      name: z.string(),
      size: z.number().int().min(0),
      revision: revisionSchema,
    }),
  ),
});

export const readOutputSchema = z.strictObject({
  file: z.string(),
  revision: revisionSchema,
  text: z.string(),
  document: z.unknown().nullable(),
  diagnostics: z.array(diagnosticSchema),
});

export const checkOutputSchema = z.strictObject({
  file: z.string(),
  revision: revisionSchema,
  ok: z.boolean(),
  diagnostics: z.array(diagnosticSchema),
});

export const svgOutputSchema = z.strictObject({
  file: z.string(),
  revision: revisionSchema,
  schemeId: z.string(),
  svg: z.string(),
  diagnostics: z.array(diagnosticSchema),
});

export const editOutputSchema = z.strictObject({
  file: z.string(),
  preview: z.boolean(),
  written: z.boolean(),
  baseRevision: revisionSchema,
  newRevision: revisionSchema,
  text: z.string(),
  document: z.unknown(),
  diagnostics: z.array(diagnosticSchema),
});

/** Форма структурированной ошибки в structuredContent при isError: true. */
export const toolErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    diagnostics: z.array(diagnosticSchema).optional(),
    currentRevision: z.string().optional(),
    operationIndex: z.number().int().min(0).optional(),
    schemes: z.array(z.string()).optional(),
  }),
});

export type ToolDiagnostic = z.infer<typeof diagnosticSchema>;
export type ListInput = z.infer<typeof listInputSchema>;
export type ReadInput = z.infer<typeof readInputSchema>;
export type CheckInput = z.infer<typeof checkInputSchema>;
export type SvgInput = z.infer<typeof svgInputSchema>;
export type EditInput = z.infer<typeof editInputSchema>;
export type ListOutput = z.infer<typeof listOutputSchema>;
export type ReadOutput = z.infer<typeof readOutputSchema>;
export type CheckOutput = z.infer<typeof checkOutputSchema>;
export type SvgOutput = z.infer<typeof svgOutputSchema>;
export type EditOutput = z.infer<typeof editOutputSchema>;
