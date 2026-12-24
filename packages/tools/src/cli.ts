import { realpathSync } from 'node:fs';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  RULES,
  checkLayout,
  fromJSON,
  layoutScheme,
  parse,
  print,
  renderSvg,
  toJSON,
  type Diagnostic,
  type DocumentSettings,
  type GostDocument,
  type Block,
  type Scheme,
  type SwitchCase,
} from '@gost/core';

export const CLI_NAME = 'gost-schema';
export const CLI_VERSION = '0.1.0';
const REQUIRED_NODE_MAJOR = 24;

export interface CliIO {
  stdout(text: string): void;
  stderr(text: string): void;
  stdin(): Promise<string>;
}

export interface McpModule {
  startMcp(root: string, write: boolean): Promise<void> | void;
}

export interface CliDeps {
  loadMcp?: () => Promise<McpModule>;
  nodeVersion?: string;
}

export interface CliErrorOptions {
  diagnostics?: Diagnostic[];
  source?: string;
  details?: Record<string, unknown>;
}

export class CliError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly diagnostics?: Diagnostic[];
  readonly source?: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, exitCode = 1, options: CliErrorOptions = {}) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.exitCode = exitCode;
    if (options.diagnostics !== undefined) this.diagnostics = options.diagnostics;
    if (options.source !== undefined) this.source = options.source;
    if (options.details !== undefined) this.details = options.details;
  }
}

interface CliValues {
  help?: boolean;
  version?: boolean;
  json?: boolean;
  out?: string;
  'dry-run'?: boolean;
  scheme?: string;
  root?: string;
  write?: boolean;
}

interface ParsedCli {
  values: CliValues;
  positionals: string[];
}

type InputFormat = 'gost' | 'json';

interface LoadedInput {
  source: string;
  format: InputFormat;
  text: string;
}

interface LoadedDocument extends LoadedInput {
  document?: GostDocument;
  diagnostics: Diagnostic[];
  ok: boolean;
}

interface SchemeCheck {
  id: string;
  kind: Scheme['kind'];
  name: string;
  diagnostics: Diagnostic[];
}

export interface DoctorCheck {
  id: string;
  ok: boolean;
  message: string;
}

export interface DoctorReport {
  ok: boolean;
  nodeVersion: string;
  nodeOk: boolean;
  coreOk: boolean;
  selfTestOk: boolean;
  checks: DoctorCheck[];
}

const HELP = `${CLI_NAME} ${CLI_VERSION} — консоль схем по ГОСТ 19.701-90

Использование:
  ${CLI_NAME} <команда> [параметры]
  ${CLI_NAME} <команда> <файл|-> [параметры]

Команды:
  doctor                 проверить окружение и ядро
  check <файл|->         проверить DSL/JSON и раскладку по правилам ГОСТ
  inspect <файл|->       вывести модель документа с ID (JSON)
  format <файл|->        вывести канонический DSL
  svg <файл|-> [--scheme <ID|имя>]
                         вывести SVG схемы
  mcp --root <путь> [--write]
                         запустить MCP-сервер (stdout — только MCP)

Параметры:
  -h, --help             показать справку
  -v, --version          показать версию
      --json             стабильный JSON-результат и JSON-ошибки
      --out <файл>       записать результат format/svg в новый файл
      --dry-run          не записывать --out, показать результат
      --scheme <ID|имя>  выбрать схему для svg
      --root <путь>      корень рабочей области для mcp (обязательно)
      --write            разрешить mcp изменять файлы

Вход:
  .gost — DSL, .json — модель; - читает stdin (формат по содержимому).
  Входные файлы по умолчанию не изменяются. --out не перезаписывает
  существующие файлы. Коды выхода: 0 — успех, 1 — ошибка выполнения
  или проверки, 2 — ошибка аргументов.
`;

function createDefaultIO(): CliIO {
  return {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    stdin: async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks).toString('utf8');
    },
  };
}

function parseCliArgs(args: string[]): ParsedCli {
  const parsed = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      json: { type: 'boolean' },
      out: { type: 'string' },
      'dry-run': { type: 'boolean' },
      scheme: { type: 'string' },
      root: { type: 'string' },
      write: { type: 'boolean' },
    },
  });
  return {
    values: parsed.values as CliValues,
    positionals: parsed.positionals,
  };
}

function hasJsonFlag(args: string[]): boolean {
  for (const arg of args) {
    if (arg === '--') break;
    if (arg === '--json') return true;
  }
  return false;
}

function guessCommand(args: string[]): string | null {
  let afterDoubleDash = false;
  for (const arg of args) {
    if (!afterDoubleDash && arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && arg.startsWith('-') && arg !== '-') continue;
    return arg;
  }
  return null;
}

function isInputCommand(command: string): boolean {
  return command === 'check' || command === 'inspect' || command === 'format' || command === 'svg';
}

function validateInvocation(
  command: string | undefined,
  rest: string[],
  values: CliValues,
): asserts command is string {
  const known = ['doctor', 'check', 'inspect', 'format', 'svg', 'mcp'];
  if (command === undefined) {
    throw new CliError('USAGE', 'не указана команда (используйте --help)', 2);
  }
  if (!known.includes(command)) {
    throw new CliError('USAGE', `неизвестная команда «${command}» (используйте --help)`, 2);
  }

  if (command !== 'format' && command !== 'svg') {
    if (values.out !== undefined) {
      throw new CliError('USAGE', '--out применим только к командам format и svg', 2);
    }
    if (values['dry-run']) {
      throw new CliError('USAGE', '--dry-run применим только к командам format и svg', 2);
    }
  }
  if (command !== 'svg' && values.scheme !== undefined) {
    throw new CliError('USAGE', '--scheme применим только к команде svg', 2);
  }
  if (command !== 'mcp' && (values.root !== undefined || values.write !== undefined)) {
    throw new CliError('USAGE', '--root и --write применимы только к команде mcp', 2);
  }

  if (isInputCommand(command)) {
    if (rest.length === 0) {
      throw new CliError('USAGE', `команде ${command} нужен входной файл (.gost/.json) или -`, 2);
    }
    if (rest.length > 1) {
      throw new CliError('USAGE', `лишние аргументы: ${rest.slice(1).join(' ')}`, 2);
    }
    if ((command === 'format' || command === 'svg') && values.out !== undefined) {
      if (values.out === '' || values.out === '-') {
        throw new CliError('USAGE', '--out требует путь к новому файлу (не -)', 2);
      }
    }
    if (command === 'svg' && values.scheme !== undefined && values.scheme === '') {
      throw new CliError('USAGE', '--scheme требует ID или имя схемы', 2);
    }
    return;
  }

  if (rest.length > 0) {
    throw new CliError('USAGE', `команда ${command} не принимает позиционные аргументы`, 2);
  }
  if (command === 'mcp') {
    if (values.root === undefined || values.root === '') {
      throw new CliError('USAGE', 'для mcp обязателен явный параметр --root <путь>', 2);
    }
  }
}

function errorReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeDiagnostic(diagnostic: Diagnostic): Diagnostic {
  const out: Diagnostic = {
    severity: diagnostic.severity,
    code: diagnostic.code,
    message: diagnostic.message,
  };
  if (diagnostic.line !== undefined) out.line = diagnostic.line;
  if (diagnostic.column !== undefined) out.column = diagnostic.column;
  if (diagnostic.blockId !== undefined) out.blockId = diagnostic.blockId;
  return out;
}

function normalizeDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  return diagnostics.map(normalizeDiagnostic);
}

function dedupeDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const out: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const normalized = normalizeDiagnostic(diagnostic);
    const key = JSON.stringify([
      normalized.severity,
      normalized.code,
      normalized.message,
      normalized.line ?? null,
      normalized.column ?? null,
      normalized.blockId ?? null,
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

function countDiagnostics(diagnostics: readonly Diagnostic[]): {
  errors: number;
  warnings: number;
} {
  let errors = 0;
  let warnings = 0;
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === 'error') errors++;
    else warnings++;
  }
  return { errors, warnings };
}

function formatDiagnostic(diagnostic: Diagnostic, source: string | undefined): string {
  const location =
    diagnostic.line !== undefined
      ? `${source ?? ''}:${diagnostic.line}${diagnostic.column !== undefined ? `:${diagnostic.column}` : ''}`
      : (source ?? 'документ');
  const block = diagnostic.blockId === undefined ? '' : ` [${diagnostic.blockId}]`;
  const severity = diagnostic.severity === 'error' ? 'ошибка' : 'предупреждение';
  return `${location}: ${severity} ${diagnostic.code}${block}: ${diagnostic.message}`;
}

function detectFormatByPath(source: string): InputFormat | undefined {
  const lower = source.toLowerCase();
  if (lower.endsWith('.gost')) return 'gost';
  if (lower.endsWith('.json')) return 'json';
  return undefined;
}

function detectFormatByContent(text: string): InputFormat {
  const trimmed = text.replace(/^\uFEFF/, '').trimStart();
  return trimmed.startsWith('{') || trimmed.startsWith('[') ? 'json' : 'gost';
}

async function loadInput(source: string, io: CliIO): Promise<LoadedInput> {
  if (source === '-') {
    let text: string;
    try {
      text = await io.stdin();
    } catch (error) {
      throw new CliError(
        'INPUT_READ_ERROR',
        `не удалось прочитать stdin: ${errorReason(error)}`,
        1,
      );
    }
    return { source, format: detectFormatByContent(text), text };
  }

  const format = detectFormatByPath(source);
  if (format === undefined) {
    throw new CliError(
      'USAGE',
      `неподдерживаемый формат файла «${source}»: ожидается .gost или .json (или - для stdin)`,
      2,
    );
  }
  try {
    const text = await readFile(source, 'utf8');
    return { source, format, text };
  } catch (error) {
    throw new CliError(
      'INPUT_READ_ERROR',
      `не удалось прочитать «${source}»: ${errorReason(error)}`,
      1,
    );
  }
}

async function loadDocument(source: string, io: CliIO): Promise<LoadedDocument> {
  const input = await loadInput(source, io);
  const result = input.format === 'json' ? fromJSON(input.text) : parse(input.text);
  const diagnostics = normalizeDiagnostics(result.diagnostics);
  const hasErrors = diagnostics.some((diagnostic) => diagnostic.severity === 'error');
  if (result.document === undefined || hasErrors) {
    return { ...input, diagnostics, ok: false };
  }
  return { ...input, document: result.document, diagnostics, ok: true };
}

function invalidDocumentError(loaded: LoadedDocument): CliError {
  return new CliError('INVALID_INPUT', 'документ не прошёл разбор или проверку', 1, {
    diagnostics: loaded.diagnostics,
    source: loaded.source,
  });
}

function baseMeta(block: Block): { comment?: string; pageBreak?: boolean } {
  const out: { comment?: string; pageBreak?: boolean } = {};
  if (block.comment !== undefined) out.comment = block.comment;
  if (block.pageBreak === true) out.pageBreak = true;
  return out;
}

function normalizeCase(item: SwitchCase): SwitchCase {
  return {
    id: item.id,
    value: item.value,
    body: item.body.map(normalizeBlock),
    ...(item.fallthrough === true ? { fallthrough: true } : {}),
  };
}

function normalizeBlock(block: Block): Block {
  const meta = baseMeta(block);
  switch (block.kind) {
    case 'process':
    case 'input':
    case 'output':
    case 'call':
      return { kind: block.kind, id: block.id, ...meta, text: block.text };
    case 'if':
      return {
        kind: 'if',
        id: block.id,
        ...meta,
        cond: block.cond,
        then: block.then.map(normalizeBlock),
        ...(block.else !== undefined ? { else: block.else.map(normalizeBlock) } : {}),
        ...(block.invert === true ? { invert: true } : {}),
      };
    case 'for':
      return {
        kind: 'for',
        id: block.id,
        ...meta,
        header: block.header,
        body: block.body.map(normalizeBlock),
      };
    case 'while':
      return {
        kind: 'while',
        id: block.id,
        ...meta,
        cond: block.cond,
        body: block.body.map(normalizeBlock),
      };
    case 'do-while':
      return {
        kind: 'do-while',
        id: block.id,
        ...meta,
        cond: block.cond,
        body: block.body.map(normalizeBlock),
      };
    case 'switch':
      return {
        kind: 'switch',
        id: block.id,
        ...meta,
        expr: block.expr,
        cases: block.cases.map(normalizeCase),
        ...(block.default !== undefined ? { default: block.default.map(normalizeBlock) } : {}),
      };
    case 'break':
      return { kind: 'break', id: block.id, ...meta };
    case 'continue':
      return { kind: 'continue', id: block.id, ...meta };
    case 'return':
      return {
        kind: 'return',
        id: block.id,
        ...meta,
        ...(block.text !== undefined ? { text: block.text } : {}),
      };
  }
}

function normalizeScheme(scheme: Scheme): Scheme {
  return {
    id: scheme.id,
    kind: scheme.kind,
    name: scheme.name,
    ...(scheme.startText !== undefined ? { startText: scheme.startText } : {}),
    ...(scheme.endText !== undefined ? { endText: scheme.endText } : {}),
    body: scheme.body.map(normalizeBlock),
  };
}

function normalizeSettings(settings: DocumentSettings): DocumentSettings {
  return {
    notation: settings.notation,
    loops: settings.loops,
    returnStyle: settings.returnStyle,
    size: settings.size,
    language: settings.language,
  };
}

function normalizeDocument(document: GostDocument): GostDocument {
  return {
    ...(document.title !== undefined ? { title: document.title } : {}),
    settings: normalizeSettings(document.settings),
    schemes: document.schemes.map(normalizeScheme),
  };
}

function jsonSuccess(command: string, data: Record<string, unknown>): Record<string, unknown> {
  return { ok: true, command, data };
}

function jsonFailure(
  command: string | null,
  code: string,
  message: string,
  diagnostics: Diagnostic[] = [],
  details?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ok: false,
    command,
    error: {
      code,
      message,
      diagnostics,
      ...(details !== undefined ? { details } : {}),
    },
  };
}

function emitJson(io: CliIO, value: unknown): void {
  io.stdout(`${JSON.stringify(value, null, 2)}\n`);
}

function outputExistsError(out: string): CliError {
  return new CliError('OUTPUT_EXISTS', `файл уже существует, перезапись запрещена: ${out}`, 1);
}

async function assertOutputFree(out: string): Promise<void> {
  try {
    await lstat(out);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new CliError(
      'OUTPUT_WRITE_ERROR',
      `не удалось проверить «${out}»: ${errorReason(error)}`,
      1,
    );
  }
  throw outputExistsError(out);
}

async function writeArtifact(
  out: string | undefined,
  text: string,
  dryRun: boolean,
): Promise<boolean> {
  if (out === undefined) return false;
  await assertOutputFree(out);
  if (dryRun) return false;
  try {
    await writeFile(out, text, { encoding: 'utf8', flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw outputExistsError(out);
    throw new CliError(
      'OUTPUT_WRITE_ERROR',
      `не удалось записать «${out}»: ${errorReason(error)}`,
      1,
    );
  }
}

function selectScheme(document: GostDocument, selector: string | undefined): Scheme {
  if (selector === undefined) {
    if (document.schemes.length === 1) return document.schemes[0]!;
    const available = document.schemes.map((scheme) => `${scheme.id} «${scheme.name}»`).join(', ');
    throw new CliError(
      'SCHEME_REQUIRED',
      `в документе несколько схем; укажите --scheme <ID|имя>: ${available}`,
      1,
    );
  }

  const byId = document.schemes.filter((scheme) => scheme.id === selector);
  if (byId.length === 1) return byId[0]!;
  const byName = document.schemes.filter((scheme) => scheme.name === selector);
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) {
    throw new CliError(
      'SCHEME_AMBIGUOUS',
      `имя схемы «${selector}» неоднозначно; укажите ID: ${byName.map((scheme) => scheme.id).join(', ')}`,
      1,
    );
  }
  const available = document.schemes.map((scheme) => `${scheme.id} «${scheme.name}»`).join(', ');
  throw new CliError(
    'SCHEME_NOT_FOUND',
    `схема «${selector}» не найдена; доступны: ${available}`,
    1,
  );
}

function selfTestCore(): void {
  const source = 'алгоритм "Проверка":\n  ввод "x"\n  вывод "x"\n';
  const parsed = parse(source);
  const document = parsed.document;
  if (document === undefined) throw new Error('эталонный DSL не разобран');
  if (print(document) !== source) throw new Error('каноническая печать изменила эталон');
  const restored = fromJSON(toJSON(document));
  if (restored.document === undefined) throw new Error('JSON-круговорот не удался');
  const layout = layoutScheme(document, document.schemes[0]!.id);
  const svg = renderSvg(layout);
  if (!svg.startsWith('<svg')) throw new Error('SVG не сформирован');
  const errors = checkLayout(layout).filter((diagnostic) => diagnostic.severity === 'error');
  if (errors.length > 0) {
    throw new Error(`проверка ГОСТ: ${errors[0]!.code}: ${errors[0]!.message}`);
  }
}

function collectDoctorChecks(nodeVersion: string): DoctorReport {
  const major = Number.parseInt(nodeVersion.replace(/^v/, '').split('.')[0] ?? '', 10);
  const nodeOk = Number.isFinite(major) && major >= REQUIRED_NODE_MAJOR;
  const nodeDisplay = nodeVersion.startsWith('v') ? nodeVersion : `v${nodeVersion}`;

  let coreOk = true;
  let coreMessage = `@gost/core доступно, правил ГОСТ: ${RULES.length}`;
  const api = [parse, print, toJSON, fromJSON, layoutScheme, renderSvg, checkLayout, RULES];
  if (api.some((value) => value === undefined)) {
    coreOk = false;
    coreMessage = 'не все функции @gost/core доступны';
  }

  let selfTestOk = true;
  let selfTestMessage = 'разбор, печать, JSON, раскладка, SVG и проверки ГОСТ работают';
  if (coreOk) {
    try {
      selfTestCore();
    } catch (error) {
      selfTestOk = false;
      selfTestMessage = `самопроверка не пройдена: ${errorReason(error)}`;
    }
  } else {
    selfTestOk = false;
    selfTestMessage = 'самопроверка не выполнялась: ядро недоступно';
  }

  const checks: DoctorCheck[] = [
    {
      id: 'node',
      ok: nodeOk,
      message: `Node.js ${nodeDisplay} (требуется >= ${REQUIRED_NODE_MAJOR})`,
    },
    { id: 'core', ok: coreOk, message: coreMessage },
    { id: 'self-test', ok: selfTestOk, message: selfTestMessage },
  ];

  return {
    ok: nodeOk && coreOk && selfTestOk,
    nodeVersion: nodeDisplay,
    nodeOk,
    coreOk,
    selfTestOk,
    checks,
  };
}

export function doctorChecks(nodeVersion: string = process.versions.node): DoctorReport {
  return collectDoctorChecks(nodeVersion);
}

async function runDoctor(io: CliIO, wantsJson: boolean, deps: CliDeps): Promise<number> {
  const report = collectDoctorChecks(deps.nodeVersion ?? process.versions.node);
  const data: Record<string, unknown> = {
    cli: { name: CLI_NAME, version: CLI_VERSION },
    node: { version: report.nodeVersion, required: `>=${REQUIRED_NODE_MAJOR}`, ok: report.nodeOk },
    platform: process.platform,
    arch: process.arch,
    core: { ok: report.coreOk, rules: RULES.length, selfTest: report.selfTestOk },
    checks: report.checks.map((check) => ({ id: check.id, ok: check.ok, message: check.message })),
  };

  if (wantsJson) {
    if (report.ok) {
      emitJson(io, jsonSuccess('doctor', data));
    } else {
      const failed = report.checks.filter((check) => !check.ok).length;
      emitJson(
        io,
        jsonFailure(
          'doctor',
          'DOCTOR_FAILED',
          `проверка не пройдена: проблем — ${failed}`,
          [],
          data,
        ),
      );
    }
  } else {
    io.stdout(`${CLI_NAME} ${CLI_VERSION}\n`);
    for (const check of report.checks) {
      io.stdout(`[${check.ok ? 'OK' : 'FAIL'}] ${check.id}: ${check.message}\n`);
    }
    if (report.ok) {
      io.stdout('Итог: всё в порядке\n');
    } else {
      const failed = report.checks.filter((check) => !check.ok).length;
      io.stdout(`Итог: проблем — ${failed}\n`);
    }
  }
  return report.ok ? 0 : 1;
}

async function runCheck(input: string, io: CliIO, wantsJson: boolean): Promise<number> {
  const loaded = await loadDocument(input, io);
  if (!loaded.ok) {
    const counts = countDiagnostics(loaded.diagnostics);
    if (wantsJson) {
      emitJson(
        io,
        jsonFailure(
          'check',
          'INVALID_INPUT',
          'документ не прошёл разбор или проверку',
          loaded.diagnostics,
        ),
      );
    } else {
      for (const diagnostic of loaded.diagnostics) {
        io.stdout(`${formatDiagnostic(diagnostic, loaded.source)}\n`);
      }
      io.stdout(
        `ОШИБКА: ${loaded.source} — документ не разобран, ошибок: ${counts.errors}, предупреждений: ${counts.warnings}\n`,
      );
    }
    return 1;
  }

  const document = loaded.document!;
  const reports: SchemeCheck[] = [];
  const allDiagnostics: Diagnostic[] = normalizeDiagnostics(loaded.diagnostics);
  for (const scheme of document.schemes) {
    let layout;
    try {
      layout = layoutScheme(document, scheme.id);
    } catch (error) {
      throw new CliError(
        'LAYOUT_ERROR',
        `не удалось разложить схему «${scheme.id}»: ${errorReason(error)}`,
        1,
        { diagnostics: normalizeDiagnostics(loaded.diagnostics), source: loaded.source },
      );
    }
    const schemeDiagnostics = dedupeDiagnostics([...layout.diagnostics, ...checkLayout(layout)]);
    reports.push({
      id: scheme.id,
      kind: scheme.kind,
      name: scheme.name,
      diagnostics: schemeDiagnostics,
    });
    allDiagnostics.push(...schemeDiagnostics);
  }
  const diagnostics = dedupeDiagnostics(allDiagnostics);
  const counts = countDiagnostics(diagnostics);

  if (wantsJson) {
    if (counts.errors > 0) {
      emitJson(
        io,
        jsonFailure(
          'check',
          'CHECK_FAILED',
          `обнаружены ошибки: ${counts.errors} (предупреждений: ${counts.warnings})`,
          diagnostics,
        ),
      );
    } else {
      emitJson(
        io,
        jsonSuccess('check', {
          source: loaded.source,
          format: loaded.format,
          diagnostics,
          schemes: reports,
          summary: {
            schemes: reports.length,
            errors: counts.errors,
            warnings: counts.warnings,
          },
        }),
      );
    }
  } else {
    for (const diagnostic of diagnostics) {
      io.stdout(`${formatDiagnostic(diagnostic, loaded.source)}\n`);
    }
    const status = counts.errors > 0 ? 'ОШИБКА' : 'OK';
    io.stdout(
      `${status}: ${loaded.source} — схем: ${reports.length}, ошибок: ${counts.errors}, предупреждений: ${counts.warnings}\n`,
    );
  }
  return counts.errors > 0 ? 1 : 0;
}

async function runInspect(input: string, io: CliIO, wantsJson: boolean): Promise<number> {
  const loaded = await loadDocument(input, io);
  if (!loaded.ok) throw invalidDocumentError(loaded);
  const document = normalizeDocument(loaded.document!);
  const diagnostics = normalizeDiagnostics(loaded.diagnostics);
  if (wantsJson) {
    emitJson(
      io,
      jsonSuccess('inspect', {
        source: loaded.source,
        format: loaded.format,
        diagnostics,
        document,
      }),
    );
  } else {
    for (const diagnostic of diagnostics) {
      io.stderr(`${formatDiagnostic(diagnostic, loaded.source)}\n`);
    }
    io.stdout(`${JSON.stringify(document, null, 2)}\n`);
  }
  return 0;
}

async function runFormat(
  input: string,
  io: CliIO,
  wantsJson: boolean,
  out: string | undefined,
  dryRun: boolean,
): Promise<number> {
  const loaded = await loadDocument(input, io);
  if (!loaded.ok) throw invalidDocumentError(loaded);
  const canonical = print(loaded.document!);
  const written = await writeArtifact(out, canonical, dryRun);
  const changed = canonical !== loaded.text;
  const diagnostics = normalizeDiagnostics(loaded.diagnostics);

  if (wantsJson) {
    emitJson(
      io,
      jsonSuccess('format', {
        source: loaded.source,
        format: loaded.format,
        diagnostics,
        out: out ?? null,
        dryRun,
        written,
        changed,
        text: canonical,
      }),
    );
  } else {
    for (const diagnostic of diagnostics) {
      io.stderr(`${formatDiagnostic(diagnostic, loaded.source)}\n`);
    }
    if (out === undefined) {
      io.stdout(canonical);
    } else if (dryRun) {
      io.stdout(canonical);
      io.stderr(`Файл не записан (--dry-run): ${out}\n`);
    } else {
      io.stdout(`Записано: ${out}\n`);
    }
  }
  return 0;
}

async function runSvg(
  input: string,
  io: CliIO,
  wantsJson: boolean,
  selector: string | undefined,
  out: string | undefined,
  dryRun: boolean,
): Promise<number> {
  const loaded = await loadDocument(input, io);
  if (!loaded.ok) throw invalidDocumentError(loaded);
  const document = loaded.document!;
  const scheme = selectScheme(document, selector);

  let layout;
  try {
    layout = layoutScheme(document, scheme.id);
  } catch (error) {
    throw new CliError(
      'LAYOUT_ERROR',
      `не удалось разложить схему «${scheme.id}»: ${errorReason(error)}`,
      1,
      { diagnostics: normalizeDiagnostics(loaded.diagnostics), source: loaded.source },
    );
  }
  const diagnostics = dedupeDiagnostics([
    ...normalizeDiagnostics(loaded.diagnostics),
    ...normalizeDiagnostics(layout.diagnostics),
    ...checkLayout(layout),
  ]);
  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    throw new CliError('LAYOUT_INVALID', 'раскладка схемы не прошла проверки ГОСТ', 1, {
      diagnostics,
      source: loaded.source,
    });
  }

  const svg = `${renderSvg(layout)}\n`;
  const written = await writeArtifact(out, svg, dryRun);

  if (wantsJson) {
    emitJson(
      io,
      jsonSuccess('svg', {
        source: loaded.source,
        format: loaded.format,
        diagnostics,
        scheme: { id: scheme.id, kind: scheme.kind, name: scheme.name },
        out: out ?? null,
        dryRun,
        written,
        svg,
      }),
    );
  } else {
    for (const diagnostic of diagnostics) {
      io.stderr(`${formatDiagnostic(diagnostic, loaded.source)}\n`);
    }
    if (out === undefined) {
      io.stdout(svg);
    } else if (dryRun) {
      io.stdout(svg);
      io.stderr(`Файл не записан (--dry-run): ${out}\n`);
    } else {
      io.stdout(`Записано: ${out}\n`);
    }
  }
  return 0;
}

async function importMcp(): Promise<McpModule> {
  return import('./mcp');
}

export async function runMcp(
  root: string,
  write: boolean,
  load: () => Promise<McpModule> = importMcp,
): Promise<void> {
  const { startMcp } = await load();
  await startMcp(root, write);
}

function reportError(
  error: unknown,
  command: string | null,
  io: CliIO,
  wantsJson: boolean,
): number {
  const cliError =
    error instanceof CliError ? error : new CliError('INTERNAL_ERROR', errorReason(error), 1);

  if (wantsJson && command !== 'mcp') {
    emitJson(
      io,
      jsonFailure(
        command,
        cliError.code,
        cliError.message,
        cliError.diagnostics ?? [],
        cliError.details,
      ),
    );
  } else {
    io.stderr(`Ошибка [${cliError.code}]: ${cliError.message}\n`);
    for (const diagnostic of cliError.diagnostics ?? []) {
      io.stderr(`${formatDiagnostic(diagnostic, cliError.source)}\n`);
    }
  }
  return cliError.exitCode;
}

export async function runCli(
  args: string[],
  io: CliIO = createDefaultIO(),
  deps: CliDeps = {},
): Promise<number> {
  const wantsJson = hasJsonFlag(args);
  let parsed: ParsedCli;
  try {
    parsed = parseCliArgs(args);
  } catch (error) {
    const command = guessCommand(args);
    return reportError(
      new CliError('USAGE', `ошибка аргументов: ${errorReason(error)}`, 2),
      command,
      io,
      wantsJson,
    );
  }

  const { values, positionals } = parsed;
  if (values.help) {
    io.stdout(HELP);
    return 0;
  }
  if (values.version) {
    io.stdout(`${CLI_NAME} ${CLI_VERSION}\n`);
    return 0;
  }

  const command = positionals[0];
  const rest = positionals.slice(1);
  try {
    validateInvocation(command, rest, values);
    switch (command) {
      case 'doctor':
        return await runDoctor(io, wantsJson, deps);
      case 'check':
        return await runCheck(rest[0]!, io, wantsJson);
      case 'inspect':
        return await runInspect(rest[0]!, io, wantsJson);
      case 'format':
        return await runFormat(rest[0]!, io, wantsJson, values.out, values['dry-run'] === true);
      case 'svg':
        return await runSvg(
          rest[0]!,
          io,
          wantsJson,
          values.scheme,
          values.out,
          values['dry-run'] === true,
        );
      case 'mcp': {
        try {
          await runMcp(values.root!, values.write === true, deps.loadMcp);
          return 0;
        } catch (error) {
          io.stderr(`Ошибка [MCP]: ${errorReason(error)}\n`);
          return 1;
        }
      }
    }
  } catch (error) {
    return reportError(error, command ?? null, io, wantsJson);
  }
  return 0;
}

function resolvePathForCompare(filePath: string): string {
  let resolved = path.resolve(filePath);
  try {
    resolved = realpathSync(resolved);
  } catch {
    // Файл может ещё не существовать; сравниваем исходный абсолютный путь.
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    const selfPath = fileURLToPath(import.meta.url);
    return resolvePathForCompare(selfPath) === resolvePathForCompare(entry);
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(`Ошибка: ${errorReason(error)}\n`);
      process.exitCode = 1;
    });
}
