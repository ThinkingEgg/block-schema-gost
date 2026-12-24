import { createHash, randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  lstat,
  open,
  readdir,
  realpath,
  rename,
  stat,
  unlink,
  type FileHandle,
} from 'node:fs/promises';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { ToolFailure } from './mcp-errors';

/** Максимальный размер читаемого и записываемого файла .gost (1 МиБ). */
export const MAX_FILE_BYTES = 1024 * 1024;

/** Максимальная длина имени файла (байты UTF-8). */
export const MAX_FILENAME_BYTES = 255;

/** Зарезервированные имена устройств Windows (без учёта регистра и расширения). */
const RESERVED_DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i;

const EXTENSION = '.gost';
const INVALID_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f]/;

export interface Workspace {
  readonly root: string;
  readonly write: boolean;
}

export interface FileEntry {
  name: string;
  size: number;
  revision: string;
}

export interface RawFile {
  name: string;
  bytes: Buffer;
  revision: string;
}

export interface TextFile {
  name: string;
  text: string;
  revision: string;
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Ревизия содержимого: SHA-256 байтов текста в UTF-8. */
export function revisionOfText(text: string): string {
  return sha256(Buffer.from(text, 'utf8'));
}

/**
 * Проверяет имя файла: только один простой сегмент, расширение .gost, без обхода пути,
 * потоков Windows (ADS, «:»), зарезервированных имён устройств и управляющих символов.
 */
export function validateFileName(name: string): void {
  const fail = (reason: string): never => {
    throw new ToolFailure('INVALID_FILE_NAME', `недопустимое имя файла: ${reason}`);
  };

  if (name.length === 0) fail('имя пустое');
  if (Buffer.byteLength(name, 'utf8') > MAX_FILENAME_BYTES) fail('имя слишком длинное');
  if (name !== name.trim()) fail('имя не должно начинаться или заканчиваться пробельным символом');
  if (INVALID_NAME_CHARS.test(name)) {
    fail(
      'запрещены разделители пути, «:» (потоки Windows), кавычки, угловые скобки и управляющие символы',
    );
  }
  if (path.posix.basename(name) !== name || path.win32.basename(name) !== name) {
    fail('имя должно быть одним сегментом пути');
  }
  if (!name.toLowerCase().endsWith(EXTENSION)) fail('файл должен иметь расширение .gost');

  const stem = name.slice(0, -EXTENSION.length);
  if (stem.length === 0 || /^[. ]+$/.test(stem)) fail('пустое имя перед расширением .gost');
  if (stem.endsWith('.') || stem.endsWith(' ')) {
    fail('имя перед расширением не должно заканчиваться точкой или пробелом');
  }

  // Windows трактует имя до первой точки (без хвостовых пробелов и точек) как имя устройства,
  // даже если за ним следует расширение: CON.gost, NUL.txt, COM1.gost и т. п.
  const device = name.split('.')[0]!.replace(/[. ]+$/g, '');
  if (RESERVED_DEVICE_NAME.test(device)) fail('зарезервированное имя устройства Windows');
}

/** Проверяет и канонизирует корневую папку. Симлинк корня раскрывается через realpath. */
export async function openWorkspace(root: string, write: boolean): Promise<Workspace> {
  if (typeof root !== 'string' || root.trim() === '') {
    throw new Error('не задана корневая папка MCP-сервера (--root)');
  }
  let resolved: string;
  try {
    resolved = await realpath(root);
  } catch (error) {
    throw new Error(`корневая папка недоступна: ${root} (${errnoCode(error) ?? 'ошибка'})`);
  }
  let info;
  try {
    info = await stat(resolved);
  } catch (error) {
    throw new Error(
      `не удалось проверить корневую папку: ${root} (${errnoCode(error) ?? 'ошибка'})`,
    );
  }
  if (!info.isDirectory()) throw new Error(`корневой путь не является папкой: ${root}`);
  return { root: resolved, write };
}

function resolveFilePath(workspace: Workspace, name: string): string {
  validateFileName(name);
  const target = path.join(workspace.root, name);
  if (path.dirname(target) !== workspace.root) {
    throw new ToolFailure(
      'INVALID_FILE_NAME',
      'недопустимое имя файла: путь выходит за корневую папку',
    );
  }
  return target;
}

function errnoCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function mapFsError(error: unknown): ToolFailure {
  if (error instanceof ToolFailure) return error;
  const code = errnoCode(error);
  if (code === 'ENOENT') return new ToolFailure('FILE_NOT_FOUND', 'файл не найден');
  if (code === 'ELOOP' || code === 'EISDIR') {
    return new ToolFailure('NOT_REGULAR_FILE', 'допускаются только обычные файлы .gost');
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return new ToolFailure('IO_ERROR', 'нет доступа к файлу или папке');
  }
  return new ToolFailure(
    'IO_ERROR',
    `ошибка файловой системы${code === undefined ? '' : ` (${code})`}`,
  );
}

function tooLarge(): ToolFailure {
  return new ToolFailure(
    'FILE_TOO_LARGE',
    `файл превышает допустимый размер ${MAX_FILE_BYTES} байт`,
  );
}

async function lstatRegular(filePath: string) {
  let info;
  try {
    info = await lstat(filePath);
  } catch (error) {
    throw mapFsError(error);
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new ToolFailure(
      'NOT_REGULAR_FILE',
      'допускаются только обычные файлы .gost (не папки и не ссылки)',
    );
  }
  return info;
}

/** Читает сырые байты обычного файла .gost с ограничением размера; ссылки и папки отклоняются. */
export async function readRawFile(workspace: Workspace, name: string): Promise<RawFile> {
  const filePath = resolveFilePath(workspace, name);
  const info = await lstatRegular(filePath);
  if (info.size > MAX_FILE_BYTES) throw tooLarge();

  const noFollow = (fsConstants.O_NOFOLLOW as number | undefined) ?? 0;
  let handle: FileHandle;
  try {
    handle = await open(filePath, fsConstants.O_RDONLY | noFollow);
  } catch (error) {
    throw mapFsError(error);
  }

  try {
    let current;
    try {
      current = await handle.stat();
    } catch (error) {
      throw mapFsError(error);
    }
    if (current.isSymbolicLink() || !current.isFile()) {
      throw new ToolFailure(
        'NOT_REGULAR_FILE',
        'допускаются только обычные файлы .gost (не папки и не ссылки)',
      );
    }
    // Повторная lstat после открытия: путь всё ещё указывает на тот же обычный файл,
    // а не подменён ссылкой между lstat и open (актуально для Windows без O_NOFOLLOW).
    const afterOpen = await lstatRegular(filePath);
    if (afterOpen.dev !== current.dev || afterOpen.ino !== current.ino) {
      throw new ToolFailure('NOT_REGULAR_FILE', 'файл был подменён во время открытия');
    }
    if (current.size > MAX_FILE_BYTES) throw tooLarge();

    const buffer = Buffer.allocUnsafe(MAX_FILE_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      let bytesRead: number;
      try {
        ({ bytesRead } = await handle.read(buffer, total, buffer.length - total, total));
      } catch (error) {
        throw mapFsError(error);
      }
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total > MAX_FILE_BYTES) throw tooLarge();

    const bytes = Buffer.from(buffer.subarray(0, total));
    return { name, bytes, revision: sha256(bytes) };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Декодирует UTF-8 строго (некорректные последовательности — INVALID_ENCODING); BOM сохраняется. */
export function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new ToolFailure('INVALID_ENCODING', 'файл не является корректным UTF-8');
  }
}

/** Читает текст .gost и его ревизию. */
export async function readTextFile(workspace: Workspace, name: string): Promise<TextFile> {
  const raw = await readRawFile(workspace, name);
  return { name: raw.name, text: decodeUtf8(raw.bytes), revision: raw.revision };
}

/** Список обычных файлов .gost в корне (без вложенности, ссылок и слишком больших файлов). */
export async function listFiles(workspace: Workspace): Promise<FileEntry[]> {
  let entries;
  try {
    entries = await readdir(workspace.root, { withFileTypes: true });
  } catch (error) {
    throw mapFsError(error);
  }

  const files: FileEntry[] = [];
  for (const entry of entries) {
    if (!entry.name.toLowerCase().endsWith(EXTENSION)) continue;
    try {
      validateFileName(entry.name);
    } catch {
      continue;
    }
    try {
      const raw = await readRawFile(workspace, entry.name);
      files.push({ name: raw.name, size: raw.bytes.length, revision: raw.revision });
    } catch (error) {
      // Необычные, исчезнувшие или слишком большие элементы в список не попадают.
      if (error instanceof ToolFailure) continue;
      throw error;
    }
  }
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return files;
}

async function createTempFile(root: string): Promise<{ path: string; handle: FileHandle }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const tempPath = path.join(
      root,
      `.gost-write-${process.pid}-${randomBytes(8).toString('hex')}.tmp`,
    );
    try {
      const handle = await open(tempPath, 'wx', 0o600);
      return { path: tempPath, handle };
    } catch (error) {
      if (errnoCode(error) === 'EEXIST') continue;
      throw mapFsError(error);
    }
  }
  throw new ToolFailure('IO_ERROR', 'не удалось создать временный файл для записи');
}

async function syncDirectory(root: string): Promise<void> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(root, 'r');
    await handle.sync();
  } catch {
    // Часть платформ не умеет fsync каталога — запись уже атомарно переименована.
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * Атомарно перезаписывает файл .gost: временный файл в той же папке, fsync, повторная проверка
 * ревизии непосредственно перед rename. При любом сбое временный файл удаляется, цель не меняется.
 */
export async function writeTextAtomic(
  workspace: Workspace,
  name: string,
  text: string,
  expectedRevision: string,
): Promise<{ revision: string }> {
  if (!workspace.write) {
    throw new ToolFailure('WRITE_DISABLED', 'запись запрещена: сервер запущен без --write');
  }
  const target = resolveFilePath(workspace, name);
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > MAX_FILE_BYTES) throw tooLarge();

  const before = await readRawFile(workspace, name);
  if (before.revision !== expectedRevision) {
    throw new ToolFailure(
      'REVISION_MISMATCH',
      'файл изменился с момента чтения: обновите ревизию через gost_read',
      { currentRevision: before.revision },
    );
  }

  let handle: FileHandle | undefined;
  let tempPath: string | undefined;
  try {
    const temp = await createTempFile(workspace.root);
    tempPath = temp.path;
    handle = temp.handle;
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = undefined;

    // Перепроверка версии непосредственно перед атомарной заменой.
    const again = await readRawFile(workspace, name);
    if (again.revision !== expectedRevision) {
      throw new ToolFailure(
        'REVISION_MISMATCH',
        'файл изменился во время подготовки записи: обновите ревизию через gost_read',
        { currentRevision: again.revision },
      );
    }

    try {
      await rename(tempPath, target);
    } catch (error) {
      throw mapFsError(error);
    }
    tempPath = undefined;
    await syncDirectory(workspace.root);
    return { revision: sha256(bytes) };
  } catch (error) {
    if (handle !== undefined) await handle.close().catch(() => undefined);
    if (tempPath !== undefined) await unlink(tempPath).catch(() => undefined);
    if (error instanceof ToolFailure) throw error;
    throw mapFsError(error);
  }
}
