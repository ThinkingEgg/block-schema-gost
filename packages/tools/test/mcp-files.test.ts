import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ToolFailure } from '../src/mcp-errors';
import {
  MAX_FILE_BYTES,
  decodeUtf8,
  listFiles,
  openWorkspace,
  readRawFile,
  readTextFile,
  revisionOfText,
  validateFileName,
  writeTextAtomic,
} from '../src/mcp-files';

const cleanup: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()!().catch(() => undefined);
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'gost-mcp-files-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function failureOf(fn: () => unknown): ToolFailure {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolFailure);
    return error as ToolFailure;
  }
  throw new Error('ожидалась ошибка ToolFailure');
}

async function asyncFailure(promise: Promise<unknown>): Promise<ToolFailure> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ToolFailure);
    return error as ToolFailure;
  }
  throw new Error('ожидалась ошибка ToolFailure');
}

describe('validateFileName', () => {
  it.each([
    'a.gost',
    'A.GOST',
    'lab-1_2.gost',
    'моя схема.gost',
    'my schema.gost',
    'a.b.c.gost',
    'console.gost',
    'nul1.gost',
    'com0.gost',
    'lpt10.gost',
    '.hidden.gost',
  ])('принимает %s', (name) => {
    expect(() => validateFileName(name)).not.toThrow();
  });

  const shouldReject: Array<[string, string]> = [
    ['', 'пустое имя'],
    ['a.txt', 'не .gost'],
    ['.gost', 'пустое имя перед расширением'],
    ['..gost', 'имя из точек'],
    ['a.gost.', 'точка в конце'],
    [' a.gost', 'пробел в начале'],
    ['a.gost ', 'пробел в конце'],
    ['a/b.gost', 'прямой слэш'],
    ['a\\b.gost', 'обратный слэш'],
    ['../a.gost', 'обход через ..'],
    ['..\\a.gost', 'обход через ..\\'],
    ['C:\\tmp\\a.gost', 'буква диска и двоеточие'],
    ['/tmp/a.gost', 'абсолютный путь'],
    ['a.gost:stream', 'поток Windows (ADS)'],
    ['a.gost::$DATA', 'поток Windows по умолчанию'],
    ['a:b.gost', 'двоеточие в имени'],
    ['CON.gost', 'устройство CON'],
    ['con.gost', 'устройство con в нижнем регистре'],
    ['CON.txt.gost', 'устройство CON с несколькими точками'],
    ['CON .gost', 'устройство CON с пробелом'],
    ['PRN.gost', 'устройство PRN'],
    ['AUX.gost', 'устройство AUX'],
    ['NUL.gost', 'устройство NUL'],
    ['COM1.gost', 'COM1'],
    ['com9.gost', 'com9'],
    ['COM¹.gost', 'COM с верхним индексом'],
    ['LPT1.gost', 'LPT1'],
    ['lpt9.gost', 'lpt9'],
    ['CONIN$.gost', 'CONIN$'],
    ['CONOUT$.gost', 'CONOUT$'],
    ['a<b.gost', '<'],
    ['a>b.gost', '>'],
    ['a"b.gost', 'кавычка'],
    ['a|b.gost', '|'],
    ['a?b.gost', '?'],
    ['a*b.gost', '*'],
    ['a\u0000b.gost', 'NUL-символ'],
    ['a\nb.gost', 'перевод строки'],
    ['a\u007fb.gost', 'DEL'],
    ['a'.repeat(252) + '.gost', 'слишком длинное имя'],
  ];

  it.each(shouldReject)('отклоняет %j (%s)', (name) => {
    const error = failureOf(() => validateFileName(name));
    expect(error.code).toBe('INVALID_FILE_NAME');
  });
});

describe('файловый слой', () => {
  it('openWorkspace проверяет корень и раскрывает realpath', async () => {
    const root = await tempDir();
    const workspace = await openWorkspace(root, false);
    expect(workspace.write).toBe(false);
    expect(path.isAbsolute(workspace.root)).toBe(true);
    await expect(openWorkspace(path.join(root, 'missing'), false)).rejects.toThrow();
    const file = path.join(root, 'f.gost');
    await writeFile(file, 'x');
    await expect(openWorkspace(file, false)).rejects.toThrow();
    await expect(openWorkspace('   ', false)).rejects.toThrow();
  });

  it('readRawFile читает байты и считает SHA-256, listFiles сортирует и фильтрует', async () => {
    const root = await tempDir();
    const ws = await openWorkspace(root, false);
    const bBytes = Buffer.from('алгоритм "B":\n  пусто\n', 'utf8');
    await writeFile(path.join(root, 'b.gost'), bBytes);
    await writeFile(path.join(root, 'a.gost'), 'a');
    await writeFile(path.join(root, 'note.txt'), 'x');
    await mkdir(path.join(root, 'folder.gost'));
    await writeFile(path.join(root, 'big.gost'), Buffer.alloc(MAX_FILE_BYTES + 1, 0x61));
    await writeFile(path.join(root, '.tmp'), 'x');

    const raw = await readRawFile(ws, 'b.gost');
    expect(raw.bytes.equals(bBytes)).toBe(true);
    expect(raw.revision).toBe(revisionOfText(bBytes.toString('utf8')));

    expect(await listFiles(ws)).toEqual([
      { name: 'a.gost', size: 1, revision: revisionOfText('a') },
      {
        name: 'b.gost',
        size: bBytes.length,
        revision: revisionOfText(bBytes.toString('utf8')),
      },
    ]);
  });

  it('readRawFile отличает отсутствие файла, каталог, размер и кодировку', async () => {
    const root = await tempDir();
    const ws = await openWorkspace(root, false);
    await mkdir(path.join(root, 'dir.gost'));
    await writeFile(path.join(root, 'big.gost'), Buffer.alloc(MAX_FILE_BYTES + 1, 0x61));
    await writeFile(path.join(root, 'bad.gost'), Buffer.from([0xc3, 0x28]));

    expect((await asyncFailure(readRawFile(ws, 'missing.gost'))).code).toBe('FILE_NOT_FOUND');
    expect((await asyncFailure(readRawFile(ws, 'dir.gost'))).code).toBe('NOT_REGULAR_FILE');
    expect((await asyncFailure(readRawFile(ws, 'big.gost'))).code).toBe('FILE_TOO_LARGE');

    const raw = await readRawFile(ws, 'bad.gost');
    expect(raw.bytes).toEqual(Buffer.from([0xc3, 0x28]));
    expect(failureOf(() => decodeUtf8(raw.bytes)).code).toBe('INVALID_ENCODING');
    expect((await asyncFailure(readTextFile(ws, 'bad.gost'))).code).toBe('INVALID_ENCODING');
  });

  it('readTextFile сохраняет BOM и декодирует UTF-8', async () => {
    const root = await tempDir();
    const ws = await openWorkspace(root, false);
    const text = '\uFEFFалгоритм "A":\n  пусто\n';
    await writeFile(path.join(root, 'a.gost'), text, 'utf8');
    const file = await readTextFile(ws, 'a.gost');
    expect(file.text).toBe(text);
    expect(file.revision).toBe(revisionOfText(text));
  });

  it('writeTextAtomic запрещён без write, проверяет ревизию и пишет атомарно', async () => {
    const root = await tempDir();
    const initial = 'алгоритм "A":\n  пусто\n';
    await writeFile(path.join(root, 'a.gost'), initial, 'utf8');
    const readOnly = await openWorkspace(root, false);
    const writable = await openWorkspace(root, true);
    const rev0 = revisionOfText(initial);

    const disabled = await asyncFailure(writeTextAtomic(readOnly, 'a.gost', 'новое', rev0));
    expect(disabled.code).toBe('WRITE_DISABLED');
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(initial);

    const stale = await asyncFailure(writeTextAtomic(writable, 'a.gost', 'новое', 'старая'));
    expect(stale.code).toBe('REVISION_MISMATCH');
    expect(stale.details).toEqual({ currentRevision: rev0 });
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(initial);
    expect(await readdir(root)).toEqual(['a.gost']);

    const next = 'алгоритм "A":\n  ввод "x"\n';
    const written = await writeTextAtomic(writable, 'a.gost', next, rev0);
    expect(written.revision).toBe(revisionOfText(next));
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(next);
    expect(await readdir(root)).toEqual(['a.gost']);

    const after = await writeTextAtomic(writable, 'a.gost', initial, written.revision);
    expect(after.revision).toBe(rev0);
  });

  it('writeTextAtomic не трогает цель при ошибке и не пишет сверх лимита', async () => {
    const root = await tempDir();
    const initial = 'алгоритм "A":\n  пусто\n';
    await writeFile(path.join(root, 'a.gost'), initial, 'utf8');
    const writable = await openWorkspace(root, true);
    const rev = revisionOfText(initial);

    const huge = 'x'.repeat(MAX_FILE_BYTES + 1);
    const error = await asyncFailure(writeTextAtomic(writable, 'a.gost', huge, rev));
    expect(error.code).toBe('FILE_TOO_LARGE');
    expect(await readFile(path.join(root, 'a.gost'), 'utf8')).toBe(initial);
    expect(await readdir(root)).toEqual(['a.gost']);

    const missing = await asyncFailure(writeTextAtomic(writable, 'missing.gost', initial, rev));
    expect(missing.code).toBe('FILE_NOT_FOUND');
    expect(await readdir(root)).toEqual(['a.gost']);
  });
});
