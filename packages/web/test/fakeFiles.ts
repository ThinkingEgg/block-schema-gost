import type { AutosaveRecord, AutosaveStorage } from '../src/files/autosave';
import type { FileRef, FileService, FileSnapshot, OpenedFile } from '../src/files/types';

/** Диск в памяти: время изменения растёт при каждой записи, в том числе внешней. */
export class FakeDisk {
  private readonly files = new Map<string, FileSnapshot>();
  private clock = 1_000;

  /** Файл появился или был изменён другой программой. */
  externalWrite(name: string, text: string): void {
    this.clock += 1_000;
    this.files.set(name, { text, modified: this.clock });
  }

  write(name: string, text: string): number {
    this.externalWrite(name, text);
    return this.clock;
  }

  read(name: string): FileSnapshot {
    const file = this.files.get(name);
    if (file === undefined) throw new Error(`файл не найден: ${name}`);
    return { ...file };
  }

  exists(name: string): boolean {
    return this.files.has(name);
  }
}

/**
 * Подменная реализация FileService. `supportsWatch` выбирает поведение FS Access (отслеживание)
 * или скачивания (без чтения обратно).
 */
export class FakeFileService implements FileService {
  /** Имя файла, который «выберет» пользователь в pickOpen; null — отмена. */
  openName: string | null = null;
  /** Имя, которое вернёт pickSave; по умолчанию — предложенное. null — отмена. */
  saveName: string | null | undefined = undefined;
  /** Ошибка записи для следующей операции записи. */
  failWrites: Error | null = null;
  saveDialogs = 0;

  constructor(
    readonly disk: FakeDisk,
    readonly supportsWatch = true,
  ) {}

  async pickOpen(): Promise<OpenedFile | null> {
    if (this.openName === null) return null;
    const snapshot = this.disk.read(this.openName);
    return { ref: this.ref(this.openName), text: snapshot.text, modified: snapshot.modified };
  }

  async pickSave(suggestedName: string): Promise<FileRef | null> {
    this.saveDialogs += 1;
    const name = this.saveName === undefined ? suggestedName : this.saveName;
    if (name === null) return null;
    return this.ref(name);
  }

  private ref(name: string): FileRef {
    const disk = this.disk;
    const watchable = this.supportsWatch;
    return {
      name,
      watchable,
      read: async () => disk.read(name),
      write: async (text: string) => {
        if (this.failWrites !== null) {
          const error = this.failWrites;
          this.failWrites = null;
          throw error;
        }
        const modified = disk.write(name, text);
        return watchable ? { modified } : undefined;
      },
    };
  }
}

/** Автосохранение в памяти. */
export class MemoryAutosave implements AutosaveStorage {
  record: AutosaveRecord | undefined;
  saves = 0;

  async load(): Promise<AutosaveRecord | undefined> {
    return this.record;
  }

  async save(record: AutosaveRecord): Promise<void> {
    this.saves += 1;
    this.record = record;
  }
}
