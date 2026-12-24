import { afterEach, describe, expect, it } from 'vitest';
import { Client, InMemoryTransport, type CallToolResult } from '@modelcontextprotocol/client';
import type { McpServer } from '@modelcontextprotocol/server';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { createGostMcpServer } from '../src/mcp';
import { MAX_FILE_BYTES, revisionOfText, sha256 } from '../src/mcp-files';
import {
  editInputSchema,
  editOutputSchema,
  checkOutputSchema,
  listOutputSchema,
  readOutputSchema,
  svgOutputSchema,
  toolErrorSchema,
} from '../src/mcp-schemas';

const VALID_SOURCE = [
  'алгоритм "A":',
  '  ввод "a"',
  '  процесс "a = a + 1"',
  '  вывод "a"',
  '',
].join('\n');

const RICH_SOURCE = [
  'документ "Богатый"',
  'настройки:',
  '  нотация: код',
  '',
  'алгоритм "A" [конец "Выход"]:',
  '  ввод "x"',
  '  процесс "y = x" [комментарий "исх"]',
  '  если "x > 0":',
  '    вывод "плюс"',
  '  выбор "x":',
  '    вариант "1" [далее]:',
  '      процесс "один"',
  '    вариант "2":',
  '      прервать',
  '    иначе:',
  '      процесс "ноль"',
  '',
  'функция "f(n)" [конец "Выход"]:',
  '  вернуть "n"',
  '',
].join('\n');

const MULTI_SCHEME_SOURCE = [
  'алгоритм "Первый":',
  '  ввод "a"',
  '',
  'функция "Второй(x)":',
  '  вернуть "x"',
  '',
].join('\n');

const testsCleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (testsCleanup.length > 0) {
    const cleanup = testsCleanup.pop()!;
    await cleanup().catch(() => undefined);
  }
});

interface Harness {
  root: string;
  client: Client;
  server: McpServer;
  close: () => Promise<void>;
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'gost-mcp-'));
  testsCleanup.push(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function connect(root: string, write: boolean): Promise<Harness> {
  const server = await createGostMcpServer(root, write);
  const client = new Client({ name: 'gost-mcp-test', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  };
  testsCleanup.push(close);
  return { root, client, server, close };
}

async function putFile(root: string, name: string, content: string | Buffer): Promise<string> {
  const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  await writeFile(path.join(root, name), bytes);
  return sha256(bytes);
}

function expectOk<T>(result: CallToolResult, schema: z.ZodType<T>): T {
  expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  expect(result.structuredContent).toBeDefined();
  return schema.parse(result.structuredContent);
}

function expectFailure(result: CallToolResult) {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeDefined();
  return toolErrorSchema.parse(result.structuredContent).error;
}

function textOf(result: CallToolResult): string {
  const block = result.content?.[0];
  expect(block?.type).toBe('text');
  return block?.type === 'text' ? block.text : '';
}

async function call(
  harness: Harness,
  name: string,
  args?: Record<string, unknown>,
): Promise<CallToolResult> {
  return args === undefined
    ? harness.client.callTool({ name })
    : harness.client.callTool({ name, arguments: args });
}

describe('MCP-сервер GOST: регистрация инструментов', () => {
  it('публикует пять инструментов с аннотациями, описаниями и схемами', async () => {
    const root = await makeRoot();
    const harness = await connect(root, false);
    const { tools } = await harness.client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'gost_check',
      'gost_edit',
      'gost_list',
      'gost_read',
      'gost_svg',
    ]);

    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    for (const name of ['gost_list', 'gost_read', 'gost_check', 'gost_svg']) {
      const tool = byName.get(name)!;
      expect(tool.description).toBeTruthy();
      expect(tool.inputSchema).toMatchObject({ type: 'object' });
      expect(tool.outputSchema).toMatchObject({ type: 'object' });
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
    }
    const edit = byName.get('gost_edit')!;
    expect(edit.description).toBeTruthy();
    expect(edit.inputSchema).toMatchObject({ type: 'object' });
    expect(edit.outputSchema).toMatchObject({ type: 'object' });
    expect(edit.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  it('схема операций принимает все виды EditOp и NewBlock', () => {
    const parse = editInputSchema.safeParse({
      file: 'a.gost',
      revision: 'r',
      operations: [
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'process', text: 'p' },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'input', text: 'i' },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'output', text: 'o' },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'call', text: 'c()' },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'if', cond: 'c', withElse: true },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'for', header: 'i = 1, n' },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'while', cond: 'c' },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'do-while', cond: 'c' },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'switch', expr: 'x', cases: ['1', '2'], withDefault: true },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'break' },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'continue' },
        },
        {
          op: 'insert',
          at: { ownerId: 'b1', field: 'body', index: 0 },
          block: { kind: 'return', text: 'x' },
        },
        { op: 'delete', id: 'b1' },
        { op: 'move', id: 'b1', to: { ownerId: 's1', field: 'body', index: 0 } },
        { op: 'setText', id: 'b1', text: 't' },
        { op: 'setAttr', id: 'b1', attr: 'comment', value: 'c' },
        { op: 'setAttr', id: 'b1', attr: 'pageBreak', value: true },
        { op: 'setAttr', id: 'b1', attr: 'invert', value: true },
        { op: 'setAttr', id: 'b1', attr: 'fallthrough', value: null },
        { op: 'setAttr', id: 's1', attr: 'startText', value: 's' },
        { op: 'setAttr', id: 's1', attr: 'endText', value: null },
        { op: 'setElse', id: 'b1', present: true },
        { op: 'setDefault', id: 'b1', present: false },
        { op: 'insertCase', switchId: 'b1', index: 0, value: 'v' },
        { op: 'setSetting', key: 'notation', value: 'math' },
        { op: 'setSetting', key: 'loops', value: 'classic' },
        { op: 'setSetting', key: 'returnStyle', value: 'line' },
        { op: 'setSetting', key: 'size', value: 20 },
        { op: 'setSetting', key: 'language', value: 'en' },
        { op: 'setTitle', title: null },
        { op: 'insertScheme', index: 0, kind: 'function', name: 'f' },
        { op: 'deleteScheme', id: 's1' },
      ],
    });
    expect(parse.success).toBe(true);
    expect(
      editInputSchema.safeParse({ file: 'a.gost', revision: 'r', operations: [] }).success,
    ).toBe(false);
    expect(
      editInputSchema.safeParse({
        file: 'a.gost',
        revision: 'r',
        operations: [{ op: 'explode' }],
      }).success,
    ).toBe(false);
    expect(
      editInputSchema.safeParse({
        file: 'a.gost',
        revision: 'r',
        operations: [{ op: 'setText', id: 'b1', text: 'x', extra: 1 }],
      }).success,
    ).toBe(false);
  });
});

describe('MCP-инструменты: gost_list и gost_read', () => {
  it('gost_list возвращает только обычные .gost в корне, с размером и ревизией', async () => {
    const root = await makeRoot();
    const revA = await putFile(root, 'a.gost', VALID_SOURCE);
    const revB = await putFile(root, 'b.gost', MULTI_SCHEME_SOURCE);
    await writeFile(path.join(root, 'note.txt'), 'не схема');
    await mkdir(path.join(root, 'folder.gost'));
    await writeFile(path.join(root, 'big.gost'), Buffer.alloc(MAX_FILE_BYTES + 1, 0x61));

    const harness = await connect(root, false);
    const output = expectOk(await call(harness, 'gost_list'), listOutputSchema);
    expect(output.writeEnabled).toBe(false);
    expect(output.files).toEqual([
      { name: 'a.gost', size: Buffer.byteLength(VALID_SOURCE), revision: revA },
      { name: 'b.gost', size: Buffer.byteLength(MULTI_SCHEME_SOURCE), revision: revB },
    ]);
    expect(JSON.parse(textOf(await call(harness, 'gost_list')))).toEqual(output);
  });

  it('gost_list отражает флаг --write и изменения файлов', async () => {
    const root = await makeRoot();
    const rev1 = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, true);
    const first = expectOk(await call(harness, 'gost_list', {}), listOutputSchema);
    expect(first.writeEnabled).toBe(true);
    expect(first.files).toEqual([
      { name: 'a.gost', size: Buffer.byteLength(VALID_SOURCE), revision: rev1 },
    ]);

    const changed = VALID_SOURCE.replace('a = a + 1', 'a = a + 2');
    const rev2 = await putFile(root, 'a.gost', changed);
    const second = expectOk(await call(harness, 'gost_list'), listOutputSchema);
    expect(second.files).toEqual([
      { name: 'a.gost', size: Buffer.byteLength(changed), revision: rev2 },
    ]);
    expect(rev2).not.toBe(rev1);
  });

  it('gost_read возвращает ревизию, исходный текст и модель с ID', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, false);
    const output = expectOk(await call(harness, 'gost_read', { file: 'a.gost' }), readOutputSchema);
    expect(output.file).toBe('a.gost');
    expect(output.revision).toBe(rev);
    expect(output.text).toBe(VALID_SOURCE);
    expect(output.diagnostics).toEqual([]);
    expect(output.document).toMatchObject({
      settings: expect.any(Object),
      schemes: [
        {
          id: 's1',
          kind: 'algorithm',
          name: 'A',
          body: [
            { id: 'b1', kind: 'input', text: 'a' },
            { id: 'b2', kind: 'process', text: 'a = a + 1' },
            { id: 'b3', kind: 'output', text: 'a' },
          ],
        },
      ],
    });
    expect(JSON.parse(textOf(await call(harness, 'gost_read', { file: 'a.gost' })))).toEqual(
      output,
    );
  });

  it('gost_read различает версии после внешнего изменения', async () => {
    const root = await makeRoot();
    const rev1 = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, false);
    const first = expectOk(await call(harness, 'gost_read', { file: 'a.gost' }), readOutputSchema);
    expect(first.revision).toBe(rev1);

    const changed = VALID_SOURCE.replace('ввод "a"', 'ввод "b"');
    const rev2 = await putFile(root, 'a.gost', changed);
    const second = expectOk(await call(harness, 'gost_read', { file: 'a.gost' }), readOutputSchema);
    expect(second.revision).toBe(rev2);
    expect(second.revision).not.toBe(first.revision);
    expect(second.text).toBe(changed);
    expect((second.document as any).schemes[0].body[0]).toEqual({
      id: 'b1',
      kind: 'input',
      text: 'b',
    });
  });

  it('gost_read при ошибках DSL возвращает document: null и диагностики', async () => {
    const root = await makeRoot();
    await putFile(root, 'bad.gost', 'алгоритм "A":\n  прервать\n');
    await putFile(root, 'syntax.gost', 'совсем не схема\n');
    const harness = await connect(root, false);

    const modelBad = await call(harness, 'gost_read', { file: 'bad.gost' });
    const modelOut = expectOk(modelBad, readOutputSchema);
    expect(modelOut.document).toBeNull();
    expect(modelOut.diagnostics).toEqual([
      expect.objectContaining({ severity: 'error', code: 'MODEL-JUMP-OUTSIDE', blockId: 'b1' }),
    ]);

    const syntaxOut = expectOk(
      await call(harness, 'gost_read', { file: 'syntax.gost' }),
      readOutputSchema,
    );
    expect(syntaxOut.document).toBeNull();
    expect(syntaxOut.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: expect.stringMatching(/^DSL-/),
    });
  });

  it('gost_read отклоняет отсутствующие файлы, каталоги, большой размер и битый UTF-8', async () => {
    const root = await makeRoot();
    await mkdir(path.join(root, 'dir.gost'));
    await writeFile(path.join(root, 'big.gost'), Buffer.alloc(MAX_FILE_BYTES + 1, 0x61));
    await writeFile(path.join(root, 'bad.gost'), Buffer.from([0xff, 0xfe, 0x00]));
    const harness = await connect(root, false);

    expect(expectFailure(await call(harness, 'gost_read', { file: 'none.gost' })).code).toBe(
      'FILE_NOT_FOUND',
    );
    expect(expectFailure(await call(harness, 'gost_read', { file: 'dir.gost' })).code).toBe(
      'NOT_REGULAR_FILE',
    );
    expect(expectFailure(await call(harness, 'gost_read', { file: 'big.gost' })).code).toBe(
      'FILE_TOO_LARGE',
    );
    expect(expectFailure(await call(harness, 'gost_read', { file: 'bad.gost' })).code).toBe(
      'INVALID_ENCODING',
    );
  });

  it('защита от обхода пути, ADS и имён устройств Windows', async () => {
    const root = await makeRoot();
    const outsideDir = await makeRoot();
    const outsideRev = await putFile(outsideDir, 'outside.gost', VALID_SOURCE);
    await mkdir(path.join(root, 'sub'));
    await putFile(path.join(root, 'sub'), 'inner.gost', VALID_SOURCE);
    await putFile(root, 'ok.gost', VALID_SOURCE);
    const harness = await connect(root, true);

    const badNames = [
      '../outside.gost',
      '..\\outside.gost',
      'sub/inner.gost',
      'sub\\inner.gost',
      'C:\\temp\\outside.gost',
      '/etc/passwd.gost',
      'ok.gost:stream',
      'ok.gost::$DATA',
      'CON.gost',
      'con.gost',
      'NUL.gost',
      'COM1.gost',
      'LPT9.gost',
      'CONIN$.gost',
      'note.txt',
      '.gost',
      '..gost',
      'ok.gost.',
      ' ok.gost',
      'ok.gost ',
      '',
      'a\u0000b.gost',
    ];
    for (const file of badNames) {
      const error = expectFailure(await call(harness, 'gost_read', { file }));
      expect(error.code, file).toBe('INVALID_FILE_NAME');
    }

    const list = expectOk(await call(harness, 'gost_list'), listOutputSchema);
    expect(list.files.map((file) => file.name)).toEqual(['ok.gost']);
    const outside = await readFile(path.join(outsideDir, 'outside.gost'), 'utf8');
    expect(outside).toBe(VALID_SOURCE);
    expect(outsideRev).toBe(revisionOfText(VALID_SOURCE));
  });

  it('ссылки и точки монтирования не читаются и не попадают в список', async () => {
    const root = await makeRoot();
    const outsideDir = await makeRoot();
    await writeFile(path.join(outsideDir, 'secret.gost'), VALID_SOURCE);
    await writeFile(path.join(root, 'ok.gost'), VALID_SOURCE);

    const linkPath = path.join(root, 'link.gost');
    let linkCreated = false;
    try {
      await symlink(path.join(outsideDir, 'secret.gost'), linkPath, 'file');
      linkCreated = true;
    } catch {
      try {
        await symlink(outsideDir, linkPath, 'junction');
        linkCreated = true;
      } catch {
        linkCreated = false;
      }
    }
    if (!linkCreated) return;

    const harness = await connect(root, false);
    const list = expectOk(await call(harness, 'gost_list'), listOutputSchema);
    expect(list.files.map((file) => file.name)).toEqual(['ok.gost']);
    expect(expectFailure(await call(harness, 'gost_read', { file: 'link.gost' })).code).toBe(
      'NOT_REGULAR_FILE',
    );
  });

  it('корневая папка проверяется при создании сервера', async () => {
    const root = await makeRoot();
    const fileRoot = path.join(root, 'file.gost');
    await writeFile(fileRoot, VALID_SOURCE);
    await expect(createGostMcpServer(path.join(root, 'missing'), false)).rejects.toThrow();
    await expect(createGostMcpServer(fileRoot, false)).rejects.toThrow();
    await expect(createGostMcpServer('', false)).rejects.toThrow();
  });
});

describe('MCP-инструменты: gost_check и gost_svg', () => {
  it('gost_check успешно проверяет корректную схему', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, false);
    const output = expectOk(
      await call(harness, 'gost_check', { file: 'a.gost' }),
      checkOutputSchema,
    );
    expect(output.file).toBe('a.gost');
    expect(output.revision).toBe(rev);
    expect(output.ok).toBe(true);
    expect(output.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
  });

  it('gost_check возвращает ошибки модели и синтаксиса с ok: false', async () => {
    const root = await makeRoot();
    await putFile(root, 'model.gost', 'алгоритм "A":\n  прервать\n');
    await putFile(root, 'syntax.gost', 'не схема\n');
    const harness = await connect(root, false);

    const modelOut = expectOk(
      await call(harness, 'gost_check', { file: 'model.gost' }),
      checkOutputSchema,
    );
    expect(modelOut.ok).toBe(false);
    expect(modelOut.diagnostics).toEqual([
      expect.objectContaining({ code: 'MODEL-JUMP-OUTSIDE', severity: 'error', blockId: 'b1' }),
    ]);

    const syntaxOut = expectOk(
      await call(harness, 'gost_check', { file: 'syntax.gost' }),
      checkOutputSchema,
    );
    expect(syntaxOut.ok).toBe(false);
    expect(syntaxOut.diagnostics[0]?.code).toMatch(/^DSL-/);
    expect(expectFailure(await call(harness, 'gost_check', { file: 'missing.gost' })).code).toBe(
      'FILE_NOT_FOUND',
    );
  });

  it('gost_svg возвращает SVG одной схемы и в content, и в structuredContent', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, false);
    const result = await call(harness, 'gost_svg', { file: 'a.gost' });
    const output = expectOk(result, svgOutputSchema);
    expect(output.file).toBe('a.gost');
    expect(output.revision).toBe(rev);
    expect(output.schemeId).toBe('s1');
    expect(output.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(output.svg.trimEnd().endsWith('</svg>')).toBe(true);
    expect(textOf(result)).toBe(output.svg);
  });

  it('gost_svg экранирует XML-опасный текст', async () => {
    const root = await makeRoot();
    await putFile(root, 'a.gost', 'алгоритм "A":\n  процесс "a < b & c"\n  вывод "a < b & c"\n');
    const harness = await connect(root, false);
    const output = expectOk(await call(harness, 'gost_svg', { file: 'a.gost' }), svgOutputSchema);
    expect(output.svg).toContain('a &lt; b &amp; c');
    expect(output.svg).not.toContain('a < b & c');
  });

  it('gost_svg требует schemeId при нескольких схемах и сообщает об ошибках', async () => {
    const root = await makeRoot();
    await putFile(root, 'multi.gost', MULTI_SCHEME_SOURCE);
    await putFile(root, 'bad.gost', 'не схема\n');
    const harness = await connect(root, false);

    const required = expectFailure(await call(harness, 'gost_svg', { file: 'multi.gost' }));
    expect(required.code).toBe('SCHEME_REQUIRED');
    expect(required.schemes).toEqual(['s1', 's2']);

    const second = expectOk(
      await call(harness, 'gost_svg', { file: 'multi.gost', schemeId: 's2' }),
      svgOutputSchema,
    );
    expect(second.schemeId).toBe('s2');
    expect(second.svg).toContain('</svg>');

    const missingScheme = expectFailure(
      await call(harness, 'gost_svg', { file: 'multi.gost', schemeId: 's9' }),
    );
    expect(missingScheme.code).toBe('SCHEME_NOT_FOUND');
    expect(missingScheme.schemes).toEqual(['s1', 's2']);

    const parseError = expectFailure(await call(harness, 'gost_svg', { file: 'bad.gost' }));
    expect(parseError.code).toBe('PARSE_ERROR');
    expect(parseError.diagnostics?.length).toBeGreaterThan(0);

    expect(expectFailure(await call(harness, 'gost_svg', { file: 'none.gost' })).code).toBe(
      'FILE_NOT_FOUND',
    );
  });
});

describe('MCP-инструменты: gost_edit', () => {
  it('по умолчанию делает предпросмотр без записи даже на сервере с --write', async () => {
    const root = await makeRoot();
    const rev0 = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, true);
    const result = await call(harness, 'gost_edit', {
      file: 'a.gost',
      revision: rev0,
      operations: [{ op: 'setText', id: 'b2', text: 'a = a + 2' }],
    });
    const output = expectOk(result, editOutputSchema);
    expect(output.preview).toBe(true);
    expect(output.written).toBe(false);
    expect(output.baseRevision).toBe(rev0);
    expect(output.newRevision).toBe(revisionOfText(output.text));
    expect(output.newRevision).not.toBe(rev0);
    expect(output.text).toContain('процесс "a = a + 2"');
    expect((output.document as any).schemes[0].body[0]).toEqual({
      id: 'b1',
      kind: 'input',
      text: 'a',
    });
    expect((output.document as any).schemes[0].body[1]).toEqual({
      id: 'b2',
      kind: 'process',
      text: 'a = a + 2',
    });
    expect(output.diagnostics).toEqual([]);
    expect(JSON.parse(textOf(result))).toEqual(output);
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(VALID_SOURCE);

    const reread = await call(harness, 'gost_read', { file: 'a.gost' });
    const current = expectOk(reread, readOutputSchema);
    expect(current.revision).toBe(rev0);
    expect(current.text).toBe(VALID_SOURCE);
  });

  it('предпросмотр работает на сервере без --write', async () => {
    const root = await makeRoot();
    const rev0 = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, false);
    const output = expectOk(
      await call(harness, 'gost_edit', {
        file: 'a.gost',
        revision: rev0,
        operations: [{ op: 'setText', id: 'b1', text: 'b' }],
      }),
      editOutputSchema,
    );
    expect(output.preview).toBe(true);
    expect(output.written).toBe(false);
    expect(output.text).toContain('ввод "b"');
  });

  it('выполняет последовательность разных операций через applyEdit', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'rich.gost', RICH_SOURCE);
    const harness = await connect(root, false);
    const output = expectOk(
      await call(harness, 'gost_edit', {
        file: 'rich.gost',
        revision: rev,
        preview: true,
        operations: [
          { op: 'setTitle', title: 'Изменённый' },
          { op: 'setSetting', key: 'notation', value: 'math' },
          { op: 'setText', id: 'b2', text: 'y = x + 1' },
          { op: 'setAttr', id: 'b2', attr: 'comment', value: 'новый' },
          { op: 'setAttr', id: 'b2', attr: 'pageBreak', value: true },
          { op: 'setAttr', id: 'b3', attr: 'invert', value: true },
          { op: 'setAttr', id: 'b6', attr: 'fallthrough', value: null },
          { op: 'setAttr', id: 's1', attr: 'startText', value: 'Начало' },
          { op: 'setAttr', id: 's1', attr: 'endText', value: null },
          { op: 'setElse', id: 'b3', present: true },
          {
            op: 'insert',
            at: { ownerId: 'b3', field: 'else', index: 0 },
            block: { kind: 'process', text: 'x = 0' },
          },
          { op: 'move', id: 'b4', to: { ownerId: 'b3', field: 'else', index: 1 } },
          { op: 'insertCase', switchId: 'b5', index: 1, value: '3' },
          {
            op: 'insert',
            at: { ownerId: 'b5', field: 'default', index: 1 },
            block: { kind: 'call', text: 'log(x)' },
          },
          { op: 'delete', id: 'b9' },
          { op: 'setText', id: 'b11', text: 'n + 1' },
          { op: 'insertScheme', index: 1, kind: 'algorithm', name: 'B' },
          { op: 'deleteScheme', id: 's2' },
        ],
      }),
      editOutputSchema,
    );
    expect(output.preview).toBe(true);
    expect(output.written).toBe(false);
    expect(output.text).toContain('документ "Изменённый"');
    expect(output.text).not.toContain('настройки:');
    expect(output.text).toContain('алгоритм "A" [начало "Начало"]:');
    expect(output.text).not.toContain('конец');
    expect(output.text).toContain('процесс "y = x + 1" [комментарий "новый", разрыв]');
    expect(output.text).toContain('если "x > 0" [инвертировать]:');
    expect(output.text).toContain('вывод "плюс"');
    expect(output.text).not.toContain('вернуть "n + 1"');

    const doc = output.document as {
      title?: string;
      settings: { notation: string };
      schemes: Array<{
        id: string;
        name: string;
        startText?: string;
        endText?: string;
        body: Array<Record<string, any>>;
      }>;
    };
    expect(doc.title).toBe('Изменённый');
    expect(doc.settings.notation).toBe('math');
    expect(doc.schemes.map((scheme) => scheme.name)).toEqual(['A', 'B']);
    const schemeA = doc.schemes[0]!;
    expect(schemeA.startText).toBe('Начало');
    expect(schemeA.endText).toBeUndefined();
    expect(schemeA.body[1]).toMatchObject({
      kind: 'process',
      text: 'y = x + 1',
      comment: 'новый',
      pageBreak: true,
    });
    const ifBlock = schemeA.body[2]!;
    expect(ifBlock).toMatchObject({ kind: 'if', invert: true, then: [] });
    expect(ifBlock.else).toHaveLength(2);
    expect(ifBlock.else[0]).toMatchObject({ kind: 'process', text: 'x = 0' });
    expect(ifBlock.else[1]).toMatchObject({ kind: 'output', text: 'плюс' });
    const switchBlock = schemeA.body[3]!;
    expect(switchBlock.cases.map((variant: { value: string }) => variant.value)).toEqual([
      '1',
      '3',
      '2',
    ]);
    expect(switchBlock.cases[0].fallthrough).toBeUndefined();
    expect(switchBlock.cases[2].body).toEqual([]);
    expect(switchBlock.default).toHaveLength(2);
    expect(switchBlock.default[1]).toMatchObject({ kind: 'call', text: 'log(x)' });
    expect(await readFile(path.join(root, 'rich.gost'), 'utf8')).toBe(RICH_SOURCE);
  });

  it('экранирует кавычки, слэши и переводы строк при печати и проверяет обратный разбор', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, false);
    const tricky = 'a "b" \\ c\nd';
    const output = expectOk(
      await call(harness, 'gost_edit', {
        file: 'a.gost',
        revision: rev,
        operations: [{ op: 'setText', id: 'b2', text: tricky }],
      }),
      editOutputSchema,
    );
    expect(output.text).toContain('процесс "a \\"b\\" \\\\ c\\nd"');
    expect((output.document as any).schemes[0].body[1]).toEqual({
      id: 'b2',
      kind: 'process',
      text: tricky,
    });
  });

  it('требует ревизию и отклоняет устаревшую ревизию с currentRevision', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, true);

    const noRevision = await call(harness, 'gost_edit', {
      file: 'a.gost',
      operations: [{ op: 'setText', id: 'b2', text: 'x' }],
    });
    expect(noRevision.isError).toBe(true);
    expect(noRevision.structuredContent).toBeUndefined();

    const stale = expectFailure(
      await call(harness, 'gost_edit', {
        file: 'a.gost',
        revision: 'deadbeef',
        operations: [{ op: 'setText', id: 'b2', text: 'x' }],
      }),
    );
    expect(stale.code).toBe('REVISION_MISMATCH');
    expect(stale.currentRevision).toBe(rev);

    const changed = VALID_SOURCE.replace('a = a + 1', 'a = a + 3');
    const rev2 = await putFile(root, 'a.gost', changed);
    const stale2 = expectFailure(
      await call(harness, 'gost_edit', {
        file: 'a.gost',
        revision: rev,
        preview: false,
        confirm: true,
        operations: [{ op: 'setText', id: 'b2', text: 'x' }],
      }),
    );
    expect(stale2.code).toBe('REVISION_MISMATCH');
    expect(stale2.currentRevision).toBe(rev2);
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(changed);
  });

  it('запись запрещена без --write, без confirm: true и при preview по умолчанию', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'a.gost', VALID_SOURCE);
    const operations = [{ op: 'setText', id: 'b2', text: 'a = a + 2' }];

    const readOnly = await connect(root, false);
    const disabled = expectFailure(
      await call(readOnly, 'gost_edit', {
        file: 'a.gost',
        revision: rev,
        operations,
        preview: false,
        confirm: true,
      }),
    );
    expect(disabled.code).toBe('WRITE_DISABLED');
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(VALID_SOURCE);
    await readOnly.close();

    const writable = await connect(root, true);
    for (const confirm of [undefined, false]) {
      const args: Record<string, unknown> = {
        file: 'a.gost',
        revision: rev,
        operations,
        preview: false,
      };
      if (confirm !== undefined) args.confirm = confirm;
      const missingConfirm = expectFailure(await call(writable, 'gost_edit', args));
      expect(missingConfirm.code).toBe('CONFIRMATION_REQUIRED');
    }
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(VALID_SOURCE);

    const defaultPreview = expectOk(
      await call(writable, 'gost_edit', {
        file: 'a.gost',
        revision: rev,
        operations,
        confirm: true,
      }),
      editOutputSchema,
    );
    expect(defaultPreview.preview).toBe(true);
    expect(defaultPreview.written).toBe(false);
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(VALID_SOURCE);
  });

  it('атомарно записывает файл при --write, preview: false и confirm: true', async () => {
    const root = await makeRoot();
    const rev0 = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, true);
    const result = await call(harness, 'gost_edit', {
      file: 'a.gost',
      revision: rev0,
      operations: [{ op: 'setText', id: 'b2', text: 'a = a + 2' }],
      preview: false,
      confirm: true,
    });
    const output = expectOk(result, editOutputSchema);
    expect(output.preview).toBe(false);
    expect(output.written).toBe(true);
    expect(output.baseRevision).toBe(rev0);
    expect(output.newRevision).toBe(revisionOfText(output.text));
    expect(output.newRevision).not.toBe(rev0);
    expect(output.text).toContain('процесс "a = a + 2"');
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(output.text);
    expect(await readdir(root)).toEqual(['a.gost']);

    const reread = expectOk(await call(harness, 'gost_read', { file: 'a.gost' }), readOutputSchema);
    expect(reread.revision).toBe(output.newRevision);
    expect(reread.text).toBe(output.text);
    expect(reread.document).toMatchObject({
      schemes: [
        {
          body: [
            { id: 'b1', kind: 'input', text: 'a' },
            { id: 'b2', kind: 'process', text: 'a = a + 2' },
            { id: 'b3', kind: 'output', text: 'a' },
          ],
        },
      ],
    });

    const oldRevision = expectFailure(
      await call(harness, 'gost_edit', {
        file: 'a.gost',
        revision: rev0,
        operations: [{ op: 'setText', id: 'b2', text: 'a = a + 3' }],
        preview: false,
        confirm: true,
      }),
    );
    expect(oldRevision.code).toBe('REVISION_MISMATCH');
    expect(oldRevision.currentRevision).toBe(output.newRevision);

    const next = expectOk(
      await call(harness, 'gost_edit', {
        file: 'a.gost',
        revision: output.newRevision,
        operations: [{ op: 'setText', id: 'b2', text: 'a = a + 3' }],
        preview: false,
        confirm: true,
      }),
      editOutputSchema,
    );
    expect(next.written).toBe(true);
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(next.text);
  });

  it('отклоняет невалидные операции applyEdit и не пишет файл', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, true);

    const notFound = expectFailure(
      await call(harness, 'gost_edit', {
        file: 'a.gost',
        revision: rev,
        operations: [{ op: 'setText', id: 'b99', text: 'x' }],
        preview: false,
        confirm: true,
      }),
    );
    expect(notFound.code).toBe('EDIT_REJECTED');
    expect(notFound.operationIndex).toBe(0);
    expect(notFound.diagnostics).toEqual([
      expect.objectContaining({ severity: 'error', code: 'EDIT-NOT-FOUND' }),
    ]);

    const secondFails = expectFailure(
      await call(harness, 'gost_edit', {
        file: 'a.gost',
        revision: rev,
        operations: [
          { op: 'setText', id: 'b2', text: 'a = a + 5' },
          { op: 'deleteScheme', id: 's1' },
        ],
        preview: false,
        confirm: true,
      }),
    );
    expect(secondFails.code).toBe('EDIT_REJECTED');
    expect(secondFails.operationIndex).toBe(1);
    expect(secondFails.diagnostics).toEqual([
      expect.objectContaining({ code: 'EDIT-LAST-SCHEME', blockId: 's1' }),
    ]);
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(VALID_SOURCE);
    expect(await readdir(root)).toEqual(['a.gost']);

    const schemaBad = await call(harness, 'gost_edit', {
      file: 'a.gost',
      revision: rev,
      operations: [{ op: 'explode' }],
    });
    expect(schemaBad.isError).toBe(true);
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(VALID_SOURCE);
  });

  it('не редактирует файл с ошибками DSL и сообщает PARSE_ERROR', async () => {
    const root = await makeRoot();
    const bad = 'алгоритм "A":\n  прервать\n';
    const rev = await putFile(root, 'bad.gost', bad);
    const harness = await connect(root, true);
    const error = expectFailure(
      await call(harness, 'gost_edit', {
        file: 'bad.gost',
        revision: rev,
        operations: [{ op: 'setText', id: 'b1', text: 'x' }],
        preview: true,
      }),
    );
    expect(error.code).toBe('PARSE_ERROR');
    expect(error.diagnostics?.[0]).toMatchObject({ code: 'MODEL-JUMP-OUTSIDE' });
    expect(await readFile(path.join(root, 'bad.gost'), 'utf8')).toBe(bad);
  });

  it('запрещает запись результата больше лимита и не оставляет временных файлов', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, true);
    const huge = 'я'.repeat(MAX_FILE_BYTES / 2);
    const error = expectFailure(
      await call(harness, 'gost_edit', {
        file: 'a.gost',
        revision: rev,
        operations: [{ op: 'setText', id: 'b2', text: huge }],
        preview: false,
        confirm: true,
      }),
    );
    expect(error.code).toBe('FILE_TOO_LARGE');
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(VALID_SOURCE);
    expect(await readdir(root)).toEqual(['a.gost']);
  });

  it('не принимает недопустимые имена файлов в gost_list/gost_edit', async () => {
    const root = await makeRoot();
    const rev = await putFile(root, 'a.gost', VALID_SOURCE);
    const harness = await connect(root, true);
    for (const file of ['../a.gost', 'sub/a.gost', 'a.gost:ads', 'CON.gost', 'a.txt']) {
      expect(
        expectFailure(
          await call(harness, 'gost_edit', {
            file,
            revision: rev,
            operations: [{ op: 'setText', id: 'b2', text: 'x' }],
          }),
        ).code,
        file,
      ).toBe('INVALID_FILE_NAME');
      expect(expectFailure(await call(harness, 'gost_check', { file })).code, file).toBe(
        'INVALID_FILE_NAME',
      );
    }
  });
});
