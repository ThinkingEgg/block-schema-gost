import {
  applyEdit,
  checkLayout,
  layoutScheme,
  parse,
  print,
  renderSvg,
  type Diagnostic,
  type EditOp,
  type GostDocument,
} from '@gost/core';
import { McpServer, type JSONRPCMessage, type Transport } from '@modelcontextprotocol/server';
import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio';
import { ToolFailure } from './mcp-errors';
import {
  MAX_FILE_BYTES,
  listFiles,
  openWorkspace,
  readTextFile,
  revisionOfText,
  writeTextAtomic,
  type Workspace,
} from './mcp-files';
import {
  checkInputSchema,
  checkOutputSchema,
  editInputSchema,
  editOutputSchema,
  listInputSchema,
  listOutputSchema,
  readInputSchema,
  readOutputSchema,
  svgInputSchema,
  svgOutputSchema,
  type CheckInput,
  type CheckOutput,
  type EditInput,
  type EditOutput,
  type ListOutput,
  type ReadInput,
  type ReadOutput,
  type SvgInput,
  type SvgOutput,
  type ToolDiagnostic,
} from './mcp-schemas';

export const MCP_SERVER_INFO = { name: 'gost-schema', version: '0.1.0' } as const;

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const EDIT_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const SERVER_LOGGER = {
  debug: () => undefined,
  warn: (...args: unknown[]) => {
    process.stderr.write(`[gost-schema mcp] ${args.map(String).join(' ')}\n`);
  },
};

type TextBlock = {
  type: 'text';
  text: string;
};

type SuccessResult<T> = {
  content?: TextBlock[];
  structuredContent: T;
};

type FailureResult = {
  isError: true;
  content: TextBlock[];
  structuredContent: { error: Record<string, unknown> };
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Преобразует ожидаемую ошибку в структурированный результат isError: true.
 * Неожиданные ошибки не раскрываются клиенту, а пишутся в stderr (stdout только протокол).
 */
function failureResult(error: unknown): FailureResult {
  let failure: ToolFailure;
  if (error instanceof ToolFailure) {
    failure = error;
  } else {
    process.stderr.write(
      `[gost-schema mcp] внутренняя ошибка: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    failure = new ToolFailure('INTERNAL_ERROR', 'внутренняя ошибка MCP-сервера');
  }
  const payload: Record<string, unknown> = {
    ...(failure.details ?? {}),
    code: failure.code,
    message: failure.message,
  };
  return {
    isError: true,
    content: [{ type: 'text', text: `${failure.code}: ${failure.message}` }],
    structuredContent: { error: payload },
  };
}

async function invoke<T>(produce: () => Promise<SuccessResult<T>> | SuccessResult<T>) {
  try {
    return await produce();
  } catch (error) {
    return failureResult(error);
  }
}

// ---- реализации инструментов ----

async function listTool(workspace: Workspace): Promise<ListOutput> {
  const files = await listFiles(workspace);
  return { writeEnabled: workspace.write, files };
}

async function readTool(workspace: Workspace, args: ReadInput): Promise<ReadOutput> {
  const file = await readTextFile(workspace, args.file);
  const parsed = parse(file.text);
  return {
    file: file.name,
    revision: file.revision,
    text: file.text,
    document: parsed.document ?? null,
    diagnostics: parsed.diagnostics,
  };
}

function diagnosticKey(diagnostic: ToolDiagnostic): string {
  return JSON.stringify([
    diagnostic.severity,
    diagnostic.code,
    diagnostic.message,
    diagnostic.line ?? null,
    diagnostic.column ?? null,
    diagnostic.blockId ?? null,
    diagnostic.schemeId ?? null,
  ]);
}

function normalizeDiagnostic(diagnostic: Diagnostic, schemeId?: string): ToolDiagnostic {
  const out: ToolDiagnostic = { ...diagnostic };
  if (schemeId !== undefined) out.schemeId = schemeId;
  return out;
}

async function checkTool(workspace: Workspace, args: CheckInput): Promise<CheckOutput> {
  const file = await readTextFile(workspace, args.file);
  const parsed = parse(file.text);
  if (parsed.document === undefined) {
    return { file: file.name, revision: file.revision, ok: false, diagnostics: parsed.diagnostics };
  }

  const document = parsed.document;
  const diagnostics: ToolDiagnostic[] = [];
  const seen = new Set<string>();
  const add = (diagnostic: Diagnostic, schemeId?: string): void => {
    const normalized = normalizeDiagnostic(diagnostic, schemeId);
    const key = diagnosticKey(normalized);
    if (seen.has(key)) return;
    seen.add(key);
    diagnostics.push(normalized);
  };

  for (const diagnostic of parsed.diagnostics) add(diagnostic);
  for (const scheme of document.schemes) {
    try {
      const layout = layoutScheme(document, scheme.id);
      for (const diagnostic of layout.diagnostics) add(diagnostic, scheme.id);
      for (const diagnostic of checkLayout(layout)) add(diagnostic, scheme.id);
    } catch (error) {
      add(
        {
          severity: 'error',
          code: 'GOST-LAYOUT-ERROR',
          message: `не удалось построить макет схемы «${scheme.id}»: ${errorMessage(error)}`,
        },
        scheme.id,
      );
    }
  }

  return {
    file: file.name,
    revision: file.revision,
    ok: !diagnostics.some((diagnostic) => diagnostic.severity === 'error'),
    diagnostics,
  };
}

async function svgTool(workspace: Workspace, args: SvgInput): Promise<SvgOutput> {
  const file = await readTextFile(workspace, args.file);
  const parsed = parse(file.text);
  if (parsed.document === undefined) {
    throw new ToolFailure('PARSE_ERROR', 'файл содержит ошибки DSL: экспорт SVG невозможен', {
      diagnostics: parsed.diagnostics,
    });
  }

  const document = parsed.document;
  const schemes = document.schemes.map((scheme) => scheme.id);
  let schemeId = args.schemeId;
  if (schemeId === undefined) {
    if (schemes.length !== 1) {
      throw new ToolFailure(
        'SCHEME_REQUIRED',
        `в документе несколько схем (${schemes.join(', ')}): укажите schemeId`,
        { schemes },
      );
    }
    schemeId = schemes[0]!;
  }
  if (!schemes.includes(schemeId)) {
    throw new ToolFailure('SCHEME_NOT_FOUND', `схема «${schemeId}» не найдена`, { schemes });
  }

  let layout: ReturnType<typeof layoutScheme>;
  try {
    layout = layoutScheme(document, schemeId);
  } catch (error) {
    throw new ToolFailure(
      'LAYOUT_FAILED',
      `не удалось построить макет схемы «${schemeId}»: ${errorMessage(error)}`,
    );
  }
  const svg = renderSvg(layout);
  return {
    file: file.name,
    revision: file.revision,
    schemeId,
    svg,
    diagnostics: layout.diagnostics,
  };
}

/** Глубокое сравнение моделей без учёта идентификаторов (они пересчитываются при разборе). */
function sameWithoutIds(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => sameWithoutIds(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = (object: Record<string, unknown>): string[] =>
    Object.keys(object).filter((key) => key !== 'id' && object[key] !== undefined);
  const leftKeys = keys(left);
  const rightKeys = keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key) => Object.hasOwn(right, key) && sameWithoutIds(left[key], right[key]),
  );
}

/**
 * Проверяет напечатанный текст до записи: обратный разбор без ошибок, совпадение модели
 * с отредактированной (без id) и устойчивость канонической печати.
 */
function validatePrinted(
  edited: GostDocument,
  text: string,
): { document: GostDocument; diagnostics: Diagnostic[] } {
  const reparsed = parse(text);
  if (reparsed.document === undefined) {
    throw new ToolFailure('PRINT_VALIDATION_FAILED', 'напечатанный DSL не прошёл обратный разбор', {
      diagnostics: reparsed.diagnostics,
    });
  }
  const errors = reparsed.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  if (errors.length > 0) {
    throw new ToolFailure('PRINT_VALIDATION_FAILED', 'напечатанный DSL содержит ошибки', {
      diagnostics: errors,
    });
  }
  if (!sameWithoutIds(edited, reparsed.document)) {
    throw new ToolFailure(
      'PRINT_VALIDATION_FAILED',
      'напечатанный DSL не совпадает с отредактированной моделью',
      { diagnostics: reparsed.diagnostics },
    );
  }
  let again: string;
  try {
    again = print(reparsed.document);
  } catch (error) {
    throw new ToolFailure(
      'PRINT_VALIDATION_FAILED',
      `повторная печать не удалась: ${errorMessage(error)}`,
    );
  }
  if (again !== text) {
    throw new ToolFailure(
      'PRINT_VALIDATION_FAILED',
      'каноническая печать нестабильна: повторная печать отличается',
    );
  }
  return { document: reparsed.document, diagnostics: reparsed.diagnostics };
}

async function editTool(workspace: Workspace, args: EditInput): Promise<EditOutput> {
  const preview = args.preview ?? true;
  if (!preview) {
    if (!workspace.write) {
      throw new ToolFailure(
        'WRITE_DISABLED',
        'запись на диск запрещена: сервер запущен без --write; доступен только предпросмотр',
      );
    }
    if (args.confirm !== true) {
      throw new ToolFailure(
        'CONFIRMATION_REQUIRED',
        'для записи на диск укажите confirm: true вместе с preview: false',
      );
    }
  }

  const current = await readTextFile(workspace, args.file);
  if (current.revision !== args.revision) {
    throw new ToolFailure(
      'REVISION_MISMATCH',
      'файл изменился с момента чтения: обновите ревизию через gost_read',
      { currentRevision: current.revision },
    );
  }

  const parsed = parse(current.text);
  if (parsed.document === undefined) {
    throw new ToolFailure('PARSE_ERROR', 'файл содержит ошибки DSL: редактирование невозможно', {
      diagnostics: parsed.diagnostics,
    });
  }

  let document = parsed.document;
  const operations: EditOp[] = args.operations;
  for (let index = 0; index < operations.length; index++) {
    const result = applyEdit(document, operations[index]!);
    if (!result.ok) {
      throw new ToolFailure(
        'EDIT_REJECTED',
        `операция №${index + 1} отклонена: ${result.diagnostics.map((diagnostic) => diagnostic.message).join('; ') || 'нарушение модели'}`,
        { operationIndex: index, diagnostics: result.diagnostics },
      );
    }
    document = result.doc;
  }

  let printed: string;
  try {
    printed = print(document);
  } catch (error) {
    throw new ToolFailure(
      'PRINT_VALIDATION_FAILED',
      `не удалось напечатать документ: ${errorMessage(error)}`,
    );
  }
  if (Buffer.byteLength(printed, 'utf8') > MAX_FILE_BYTES) {
    throw new ToolFailure(
      'FILE_TOO_LARGE',
      `результат превышает допустимый размер ${MAX_FILE_BYTES} байт`,
    );
  }

  const validated = validatePrinted(document, printed);
  const newRevision = revisionOfText(printed);
  if (preview) {
    return {
      file: current.name,
      preview: true,
      written: false,
      baseRevision: current.revision,
      newRevision,
      text: printed,
      document: validated.document,
      diagnostics: validated.diagnostics,
    };
  }

  const written = await writeTextAtomic(workspace, current.name, printed, args.revision);
  return {
    file: current.name,
    preview: false,
    written: true,
    baseRevision: current.revision,
    newRevision: written.revision,
    text: printed,
    document: validated.document,
    diagnostics: validated.diagnostics,
  };
}

// ---- регистрация инструментов и запуск ----

function registerTools(server: McpServer, workspace: Workspace): void {
  server.registerTool(
    'gost_list',
    {
      title: 'Список схем',
      description:
        'Возвращает обычные файлы .gost в корневой папке (без вложенных папок и ссылок): имя, размер и ревизию SHA-256. Файлы больше 1 МиБ и недопустимые имена не показываются.',
      inputSchema: listInputSchema,
      outputSchema: listOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => invoke(async () => ({ structuredContent: await listTool(workspace) })),
  );

  server.registerTool(
    'gost_read',
    {
      title: 'Чтение схемы',
      description:
        'Читает файл .gost из корневой папки и возвращает его ревизию SHA-256, исходный текст DSL, разобранную модель с детерминированными ID узлов (s1…, b1…) и диагностики разбора. При синтаксических ошибках возвращает document: null и диагностики.',
      inputSchema: readInputSchema,
      outputSchema: readOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => invoke(async () => ({ structuredContent: await readTool(workspace, args) })),
  );

  server.registerTool(
    'gost_check',
    {
      title: 'Проверка схемы',
      description:
        'Проверяет файл .gost: разбор и семантические правила модели, затем раскладку каждой схемы по ГОСТ и правила оформления (ГОСТ-*). Возвращает ok и список диагностик; предупреждения не делают ok ложным.',
      inputSchema: checkInputSchema,
      outputSchema: checkOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => invoke(async () => ({ structuredContent: await checkTool(workspace, args) })),
  );

  server.registerTool(
    'gost_svg',
    {
      title: 'SVG схемы',
      description:
        'Строит раскладку и возвращает SVG выбранной схемы (schemeId, например s1). Если в документе одна схема, schemeId можно не указывать. SVG дублируется текстовым содержимым и structuredContent.svg.',
      inputSchema: svgInputSchema,
      outputSchema: svgOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) =>
      invoke(async () => {
        const result = await svgTool(workspace, args);
        return { content: [{ type: 'text', text: result.svg }], structuredContent: result };
      }),
  );

  server.registerTool(
    'gost_edit',
    {
      title: 'Редактирование схемы',
      description:
        'Применяет проверенные операции (EditOp) через applyEdit к файлу .gost, требует ревизию из gost_read. По умолчанию preview: true — только предпросмотр без записи. Запись выполняется только при запуске с --write, preview: false и confirm: true; перед атомарной заменой ревизия перепроверяется, а напечатанный DSL проходит обратный разбор и сверку с моделью.',
      inputSchema: editInputSchema,
      outputSchema: editOutputSchema,
      annotations: EDIT_ANNOTATIONS,
    },
    async (args) => invoke(async () => ({ structuredContent: await editTool(workspace, args) })),
  );
}

/**
 * Создаёт MCP-сервер, привязанный к корневой папке. Используется startMcp и тестами
 * (in-memory транспорт). Корень проверяется сразу: при ошибке промис отклоняется.
 */
export async function createGostMcpServer(root: string, write: boolean): Promise<McpServer> {
  const workspace = await openWorkspace(root, write);
  const server = new McpServer(MCP_SERVER_INFO, { logger: SERVER_LOGGER });
  registerTools(server, workspace);
  return server;
}

/**
 * Транспорт-обёртка над StdioServerTransport: позволяет serveStdio владеть обработчиками
 * onmessage/onerror/onclose и одновременно узнать в startMcp, когда соединение закрыто.
 */
class StdioCloseNotifier implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  onClosed?: () => void;
  private readonly inner = new StdioServerTransport();

  constructor() {
    this.inner.onclose = () => {
      this.onclose?.();
      this.onClosed?.();
    };
    this.inner.onerror = (error) => this.onerror?.(error);
    this.inner.onmessage = (message) => this.onmessage?.(message);
  }

  start(): Promise<void> {
    return this.inner.start();
  }

  close(): Promise<void> {
    return this.inner.close();
  }

  send(message: JSONRPCMessage): Promise<void> {
    return this.inner.send(message);
  }
}

/**
 * Запускает локальный MCP-сервер поверх stdio. stdout занят только протоколом MCP;
 * служебные сообщения идут в stderr. serveStdio поддерживает выбор эры протокола MCP v2
 * (2025 и 2026-07-28). Промис завершается после закрытия stdin/соединения.
 */
export async function startMcp(root: string, write: boolean): Promise<void> {
  const workspace = await openWorkspace(root, write);
  const transport = new StdioCloseNotifier();
  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  transport.onClosed = () => resolveClosed();

  const handle = serveStdio(
    () => {
      const server = new McpServer(MCP_SERVER_INFO, { logger: SERVER_LOGGER });
      registerTools(server, workspace);
      return server;
    },
    {
      transport,
      onerror: (error) => {
        process.stderr.write(`[gost-schema mcp] ${error.message}\n`);
      },
    },
  );
  try {
    await closed;
  } finally {
    await handle.close().catch(() => undefined);
  }
}
