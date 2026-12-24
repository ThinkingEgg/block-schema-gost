import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, parse, print, toJSON } from '@gost/core';
import { CLI_VERSION, doctorChecks, runCli, type CliDeps, type CliIO } from '../src/cli';

const ONE_SCHEME = 'алгоритм "Один":\n  ввод "x"\n  вывод "x"\n';
const NONCANONICAL = 'алгоритм "Один":\n    ввод "x"\n\n\n    вывод "x"\n';
const TWO_SCHEMES = 'алгоритм "Первый":\n  вывод "1"\n\nфункция "Второй":\n  вернуть "2"\n';

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  json: any;
}

function parseJson(stdout: string): any {
  return JSON.parse(stdout);
}

async function run(
  args: string[],
  options: { stdin?: string; deps?: CliDeps } = {},
): Promise<RunResult> {
  let stdout = '';
  let stderr = '';
  const io: CliIO = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    stdin: async () => options.stdin ?? '',
  };
  const code = await runCli(args, io, options.deps);
  let json: any;
  if (stdout.trim().startsWith('{')) {
    try {
      json = parseJson(stdout);
    } catch {
      json = undefined;
    }
  }
  return { code, stdout, stderr, json };
}

function canonical(source: string): string {
  const result = parse(source);
  expect(result.diagnostics).toEqual([]);
  return print(result.document!);
}

describe('gost-schema CLI', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'gost-cli-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writeFixture(name: string, content: string): Promise<string> {
    const file = path.join(dir, name);
    await writeFile(file, content, 'utf8');
    return file;
  }

  describe('справка и версия', () => {
    it('--help выводит команды и параметры', async () => {
      const result = await run(['--help']);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toContain('Использование:');
      for (const command of ['doctor', 'check', 'inspect', 'format', 'svg', 'mcp']) {
        expect(result.stdout).toContain(command);
      }
      expect(result.stdout).toContain('--out');
      expect(result.stdout).toContain('--dry-run');
      expect(result.stdout).toContain('--json');
    });

    it('--version печатает версию', async () => {
      const result = await run(['--version']);
      expect(result.code).toBe(0);
      expect(result.stdout).toBe(`gost-schema ${CLI_VERSION}\n`);
    });

    it('версия совпадает с манифестом пакета', async () => {
      const manifestPath = path.join(process.cwd(), 'package.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      expect(manifest.version).toBe(CLI_VERSION);
    });
  });

  describe('doctor', () => {
    it('успешно проверяет окружение и ядро (--json)', async () => {
      const result = await run(['doctor', '--json']);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.json).toMatchObject({
        ok: true,
        command: 'doctor',
        data: {
          cli: { name: 'gost-schema', version: CLI_VERSION },
          node: { required: '>=24', ok: true },
          core: { ok: true, selfTest: true },
        },
      });
      expect(result.json.data.core.rules).toBeGreaterThan(0);
      expect(result.json.data.checks.every((check: any) => check.ok)).toBe(true);
    });

    it('человекочитаемый вывод содержит итог', async () => {
      const result = await run(['doctor']);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('[OK] node:');
      expect(result.stdout).toContain('[OK] core:');
      expect(result.stdout).toContain('Итог: всё в порядке');
    });

    it('старая версия Node отмечается ошибкой и даёт стабильный JSON', async () => {
      const result = await run(['doctor', '--json'], {
        deps: { nodeVersion: '22.11.0' },
      });
      expect(result.code).toBe(1);
      expect(result.json.ok).toBe(false);
      expect(result.json.command).toBe('doctor');
      expect(result.json.error.code).toBe('DOCTOR_FAILED');
      expect(result.json.error.diagnostics).toEqual([]);
      expect(result.json.error.details.checks[0]).toMatchObject({ id: 'node', ok: false });
      expect(doctorChecks('22.11.0').nodeOk).toBe(false);
      expect(doctorChecks('24.0.0').nodeOk).toBe(true);
    });

    it('не принимает позиционные аргументы', async () => {
      const result = await run(['doctor', 'лишний']);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain('не принимает позиционные аргументы');
    });
  });

  describe('check', () => {
    it('проверяет корректный .gost и выводит OK', async () => {
      const file = await writeFixture('ok.gost', ONE_SCHEME);
      const result = await run(['check', file]);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toContain('OK:');
      expect(result.stdout).toContain('ошибок: 0');
    });

    it('возвращает стабильный JSON-результат', async () => {
      const file = await writeFixture('ok.gost', TWO_SCHEMES);
      const first = await run(['check', file, '--json']);
      const second = await run(['check', file, '--json']);
      expect(first.code).toBe(0);
      expect(first.stdout).toBe(second.stdout);
      expect(Object.keys(first.json)).toEqual(['ok', 'command', 'data']);
      expect(first.json).toMatchObject({
        ok: true,
        command: 'check',
        data: {
          source: file,
          format: 'gost',
          summary: { schemes: 2, errors: 0, warnings: 0 },
        },
      });
      expect(first.json.data.schemes).toHaveLength(2);
      expect(first.json.data.schemes[0]).toMatchObject({ id: 's1', name: 'Первый' });
      expect(first.json.data.schemes[1]).toMatchObject({ id: 's2', name: 'Второй' });
    });

    it('проверяет корректный .json', async () => {
      const doc = parse(TWO_SCHEMES).document!;
      const file = await writeFixture('doc.json', toJSON(doc));
      const result = await run(['check', file, '--json']);
      expect(result.code).toBe(0);
      expect(result.json.data.format).toBe('json');
      expect(result.json.data.summary.schemes).toBe(2);
    });

    it('сообщает об ошибке синтаксиса DSL с позицией', async () => {
      const file = await writeFixture('bad.gost', 'алгоритм "X":\n  процесс "x\n');
      const result = await run(['check', file, '--json']);
      expect(result.code).toBe(1);
      expect(result.json.ok).toBe(false);
      expect(result.json.command).toBe('check');
      expect(result.json.error.code).toBe('INVALID_INPUT');
      expect(result.json.error.diagnostics[0]).toMatchObject({
        severity: 'error',
        line: 2,
      });
      expect(typeof result.json.error.diagnostics[0].column).toBe('number');
    });

    it('печатает диагностику в человекочитаемом режиме', async () => {
      const file = await writeFixture('bad.gost', 'алгоритм "X":\n  процесс "x\n');
      const result = await run(['check', file]);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain(file);
      expect(result.stdout).toContain('ошибка DSL-');
      expect(result.stdout).toContain('ОШИБКА:');
    });

    it('сообщает об ошибке JSON', async () => {
      const file = await writeFixture('bad.json', '{"schemes": []}');
      const result = await run(['check', file, '--json']);
      expect(result.code).toBe(1);
      expect(result.json.error.code).toBe('INVALID_INPUT');
      expect(result.json.error.diagnostics[0].code).toBe('JSON-SHAPE');
    });

    it('читает .gost и .json из stdin', async () => {
      const dsl = await run(['check', '-', '--json'], { stdin: ONE_SCHEME });
      expect(dsl.code).toBe(0);
      expect(dsl.json.data).toMatchObject({ source: '-', format: 'gost' });

      const jsonSource = toJSON(parse(ONE_SCHEME).document!);
      const json = await run(['check', '-', '--json'], { stdin: jsonSource });
      expect(json.code).toBe(0);
      expect(json.json.data).toMatchObject({ source: '-', format: 'json' });
    });
  });

  describe('inspect', () => {
    it('выводит модель с назначенными ID', async () => {
      const file = await writeFixture('doc.gost', TWO_SCHEMES);
      const result = await run(['inspect', file]);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe('');
      const model = parseJson(result.stdout);
      expect(model.schemes.map((scheme: any) => scheme.id)).toEqual(['s1', 's2']);
      expect(model.schemes[0].body[0].id).toBe('b1');
      expect(model.schemes[1].body[0].id).toBe('b2');
      expect(model.settings).toEqual(DEFAULT_SETTINGS);
    });

    it('возвращает модель в --json и стабилен между запусками', async () => {
      const file = await writeFixture('doc.gost', TWO_SCHEMES);
      const first = await run(['inspect', file, '--json']);
      const second = await run(['inspect', file, '--json']);
      expect(first.code).toBe(0);
      expect(first.stdout).toBe(second.stdout);
      expect(first.json.ok).toBe(true);
      expect(first.json.command).toBe('inspect');
      expect(first.json.data.format).toBe('gost');
      expect(first.json.data.document.schemes[0].id).toBe('s1');
      expect(resultKeys(first.json.data)).toEqual(['source', 'format', 'diagnostics', 'document']);
    });

    it('принимает JSON из stdin и нормализует порядок полей', async () => {
      const model = parse(TWO_SCHEMES).document!;
      const reordered = {
        schemes: model.schemes,
        settings: {
          language: model.settings.language,
          size: model.settings.size,
          returnStyle: model.settings.returnStyle,
          loops: model.settings.loops,
          notation: model.settings.notation,
        },
      };
      const result = await run(['inspect', '-'], { stdin: JSON.stringify(reordered) });
      expect(result.code).toBe(0);
      expect(result.stdout.startsWith('{\n  "settings": {\n    "notation": "math",')).toBe(true);
      expect(parseJson(result.stdout).schemes[0].id).toBe('s1');
    });

    it('не изменяет входной файл', async () => {
      const file = await writeFixture('doc.gost', NONCANONICAL);
      const result = await run(['inspect', file]);
      expect(result.code).toBe(0);
      expect(await readFile(file, 'utf8')).toBe(NONCANONICAL);
    });
  });

  describe('format', () => {
    it('печатает канонический DSL из .gost и не меняет файл', async () => {
      const file = await writeFixture('in.gost', NONCANONICAL);
      const result = await run(['format', file]);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe(canonical(ONE_SCHEME));
      expect(await readFile(file, 'utf8')).toBe(NONCANONICAL);
    });

    it('преобразует .json в канонический DSL', async () => {
      const file = await writeFixture('in.json', toJSON(parse(NONCANONICAL).document!));
      const result = await run(['format', file]);
      expect(result.code).toBe(0);
      expect(result.stdout).toBe(canonical(ONE_SCHEME));
    });

    it('преобразует JSON из stdin', async () => {
      const source = toJSON(parse(ONE_SCHEME).document!);
      const result = await run(['format', '-'], { stdin: source });
      expect(result.code).toBe(0);
      expect(result.stdout).toBe(canonical(ONE_SCHEME));
    });

    it('--out создаёт новый файл и не трогает входной', async () => {
      const file = await writeFixture('in.gost', NONCANONICAL);
      const out = path.join(dir, 'out.gost');
      const result = await run(['format', file, '--out', out, '--json']);
      expect(result.code).toBe(0);
      expect(result.json.data).toMatchObject({
        out,
        dryRun: false,
        written: true,
        changed: true,
        text: canonical(ONE_SCHEME),
      });
      expect(await readFile(out, 'utf8')).toBe(canonical(ONE_SCHEME));
      expect(await readFile(file, 'utf8')).toBe(NONCANONICAL);
    });

    it('--out защищает существующий файл от перезаписи', async () => {
      const file = await writeFixture('in.gost', ONE_SCHEME);
      const out = await writeFixture('existing.gost', 'не трогать');
      const result = await run(['format', file, '--out', out, '--json']);
      expect(result.code).toBe(1);
      expect(result.json.ok).toBe(false);
      expect(result.json.error.code).toBe('OUTPUT_EXISTS');
      expect(await readFile(out, 'utf8')).toBe('не трогать');
    });

    it('--out не перезаписывает входной файл', async () => {
      const file = await writeFixture('in.gost', NONCANONICAL);
      const result = await run(['format', file, '--out', file]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('OUTPUT_EXISTS');
      expect(await readFile(file, 'utf8')).toBe(NONCANONICAL);
    });

    it('--dry-run показывает результат и не создаёт файл', async () => {
      const file = await writeFixture('in.gost', NONCANONICAL);
      const out = path.join(dir, 'out.gost');
      const result = await run(['format', file, '--out', out, '--dry-run']);
      expect(result.code).toBe(0);
      expect(result.stdout).toBe(canonical(ONE_SCHEME));
      expect(result.stderr).toContain('--dry-run');
      await expect(access(out)).rejects.toThrow();

      const json = await run(['format', file, '--out', out, '--dry-run', '--json']);
      expect(json.code).toBe(0);
      expect(json.json.data).toMatchObject({
        out,
        dryRun: true,
        written: false,
        text: canonical(ONE_SCHEME),
      });
      await expect(access(out)).rejects.toThrow();
    });

    it('--dry-run проверяет защиту перезаписи', async () => {
      const file = await writeFixture('in.gost', ONE_SCHEME);
      const out = await writeFixture('existing.gost', 'old');
      const result = await run(['format', file, '--out', out, '--dry-run', '--json']);
      expect(result.code).toBe(1);
      expect(result.json.error.code).toBe('OUTPUT_EXISTS');
      expect(await readFile(out, 'utf8')).toBe('old');
    });

    it('возвращает стабильный JSON с диагностикой ошибок', async () => {
      const file = await writeFixture('bad.json', '{bad');
      const result = await run(['format', file, '--json']);
      expect(result.code).toBe(1);
      expect(result.json).toMatchObject({
        ok: false,
        command: 'format',
        error: { code: 'INVALID_INPUT' },
      });
      expect(result.json.error.diagnostics[0].code).toBe('JSON-SYNTAX');
    });
  });

  describe('svg', () => {
    it('рисует единственную схему без --scheme', async () => {
      const file = await writeFixture('one.gost', ONE_SCHEME);
      const result = await run(['svg', file, '--json']);
      expect(result.code).toBe(0);
      expect(result.json.ok).toBe(true);
      expect(result.json.data.scheme).toMatchObject({ id: 's1', kind: 'algorithm', name: 'Один' });
      expect(result.json.data.svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
      expect(result.json.data.diagnostics).toEqual([]);
    });

    it('выбирает схему по ID и по имени', async () => {
      const file = await writeFixture('two.gost', TWO_SCHEMES);
      const byId = await run(['svg', file, '--scheme', 's2', '--json']);
      expect(byId.code).toBe(0);
      expect(byId.json.data.scheme).toMatchObject({ id: 's2', name: 'Второй' });
      expect(byId.json.data.svg).toContain('Второй');

      const byName = await run(['svg', file, '--scheme', 'Первый', '--json']);
      expect(byName.code).toBe(0);
      expect(byName.json.data.scheme).toMatchObject({ id: 's1', name: 'Первый' });
    });

    it('требует --scheme при нескольких схемах', async () => {
      const file = await writeFixture('two.gost', TWO_SCHEMES);
      const result = await run(['svg', file, '--json']);
      expect(result.code).toBe(1);
      expect(result.json.error.code).toBe('SCHEME_REQUIRED');
      expect(result.json.error.message).toContain('s1');
      expect(result.json.error.message).toContain('s2');
    });

    it('сообщает о ненайденной схеме', async () => {
      const file = await writeFixture('two.gost', TWO_SCHEMES);
      const result = await run(['svg', file, '--scheme', 'нет', '--json']);
      expect(result.code).toBe(1);
      expect(result.json.error.code).toBe('SCHEME_NOT_FOUND');
    });

    it('сообщает о неоднозначном имени схемы', async () => {
      const doc = {
        settings: DEFAULT_SETTINGS,
        schemes: [
          {
            id: 's1',
            kind: 'algorithm',
            name: 'дубль',
            body: [{ kind: 'output', id: 'b1', text: '1' }],
          },
          {
            id: 's2',
            kind: 'algorithm',
            name: 'дубль',
            body: [{ kind: 'output', id: 'b2', text: '2' }],
          },
        ],
      };
      const file = await writeFixture('amb.json', JSON.stringify(doc));
      const result = await run(['svg', file, '--scheme', 'дубль', '--json']);
      expect(result.code).toBe(1);
      expect(result.json.error.code).toBe('SCHEME_AMBIGUOUS');
      expect(result.json.error.message).toContain('s1, s2');
    });

    it('читает вход из stdin', async () => {
      const result = await run(['svg', '-'], { stdin: ONE_SCHEME });
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('<svg');
      expect(result.stdout.endsWith('</svg>\n')).toBe(true);
      expect(result.stderr).toBe('');
    });

    it('--out создаёт SVG, защищает перезапись и поддерживает --dry-run', async () => {
      const file = await writeFixture('one.gost', ONE_SCHEME);
      const out = path.join(dir, 'scheme.svg');
      const dry = await run(['svg', file, '--out', out, '--dry-run', '--json']);
      expect(dry.code).toBe(0);
      expect(dry.json.data).toMatchObject({ out, dryRun: true, written: false });
      await expect(access(out)).rejects.toThrow();

      const written = await run(['svg', file, '--out', out, '--json']);
      expect(written.code).toBe(0);
      expect(written.json.data).toMatchObject({ out, dryRun: false, written: true });
      const svg = await readFile(out, 'utf8');
      expect(svg).toContain('<svg');
      expect(svg.endsWith('</svg>\n')).toBe(true);

      const conflict = await run(['svg', file, '--out', out, '--json']);
      expect(conflict.code).toBe(1);
      expect(conflict.json.error.code).toBe('OUTPUT_EXISTS');
      expect(await readFile(out, 'utf8')).toBe(svg);
    });

    it('не изменяет входной файл', async () => {
      const file = await writeFixture('one.gost', NONCANONICAL);
      const result = await run(['svg', file]);
      expect(result.code).toBe(0);
      expect(await readFile(file, 'utf8')).toBe(NONCANONICAL);
    });
  });

  describe('ошибки аргументов и JSON-протокол', () => {
    it('неизвестная команда даёт код 2 и JSON-ошибку', async () => {
      const result = await run(['nope', '--json']);
      expect(result.code).toBe(2);
      expect(result.stderr).toBe('');
      expect(result.json).toMatchObject({
        ok: false,
        command: 'nope',
        error: { code: 'USAGE', diagnostics: [] },
      });
    });

    it('неизвестный параметр даёт код 2', async () => {
      const result = await run(['check', 'a.gost', '--unknown', '--json']);
      expect(result.code).toBe(2);
      expect(result.json.error.code).toBe('USAGE');
      expect(result.json.error.message).toContain('ошибка аргументов');
    });

    it('отсутствие входного файла и лишние аргументы — ошибка аргументов', async () => {
      const missing = await run(['check', '--json']);
      expect(missing.code).toBe(2);
      expect(missing.json.error.code).toBe('USAGE');
      const extra = await run(['inspect', 'a.gost', 'b.gost']);
      expect(extra.code).toBe(2);
      expect(extra.stderr).toContain('лишние аргументы');
    });

    it('неподдерживаемое расширение отклоняется до чтения', async () => {
      const result = await run(['check', 'doc.txt', '--json']);
      expect(result.code).toBe(2);
      expect(result.json.error.code).toBe('USAGE');
      expect(result.json.error.message).toContain('.gost');
    });

    it('параметры привязаны к командам', async () => {
      const cases: Array<[string[], string]> = [
        [['doctor', '--out', 'x'], '--out'],
        [['check', 'a.gost', '--dry-run'], '--dry-run'],
        [['format', 'a.gost', '--scheme', 's1'], '--scheme'],
        [['inspect', 'a.gost', '--root', 'r'], '--root'],
        [['format', 'a.gost', '--out', '-'], '--out'],
      ];
      for (const [args, fragment] of cases) {
        const result = await run([...args, '--json']);
        expect(result.code, args.join(' ')).toBe(2);
        expect(result.json.error.code).toBe('USAGE');
        expect(result.json.error.message).toContain(fragment);
      }
    });

    it('ошибка чтения файла даёт код 1', async () => {
      const result = await run(['check', path.join(dir, 'missing.gost'), '--json']);
      expect(result.code).toBe(1);
      expect(result.json.error.code).toBe('INPUT_READ_ERROR');
    });
  });

  describe('mcp', () => {
    it('без --root не импортирует mcp и ничего не пишет в stdout', async () => {
      let imported = false;
      const deps: CliDeps = {
        loadMcp: async () => {
          imported = true;
          return { startMcp: async () => undefined };
        },
      };
      const result = await run(['mcp'], { deps });
      expect(result.code).toBe(2);
      expect(imported).toBe(false);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('--root');

      const json = await run(['mcp', '--json'], { deps });
      expect(json.code).toBe(2);
      expect(imported).toBe(false);
      expect(json.stdout).toBe('');
    });

    it('передаёт явный root и write в startMcp, stdout остаётся пустым', async () => {
      const calls: Array<[string, boolean]> = [];
      const deps: CliDeps = {
        loadMcp: async () => ({
          startMcp: async (root, write) => {
            calls.push([root, write]);
          },
        }),
      };
      const first = await run(['mcp', '--root', 'work-root'], { deps });
      expect(first.code).toBe(0);
      expect(first.stdout).toBe('');
      expect(first.stderr).toBe('');
      expect(calls).toEqual([['work-root', false]]);

      const second = await run(['mcp', '--root', dir, '--write', '--json'], { deps });
      expect(second.code).toBe(0);
      expect(second.stdout).toBe('');
      expect(calls[1]).toEqual([dir, true]);
    });

    it('ошибка startMcp пишется в stderr, а не в stdout', async () => {
      const deps: CliDeps = {
        loadMcp: async () => ({
          startMcp: async () => {
            throw new Error('сбой сервера');
          },
        }),
      };
      const result = await run(['mcp', '--root', dir, '--json'], { deps });
      expect(result.code).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('MCP');
      expect(result.stderr).toContain('сбой сервера');
    });
  });
});

function resultKeys(value: Record<string, unknown>): string[] {
  return Object.keys(value);
}
