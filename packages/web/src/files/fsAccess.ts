import {
  isAbortError,
  normalizeText,
  type FileRef,
  type FileService,
  type FileSnapshot,
  type OpenedFile,
} from './types';

/* Минимальные типы File System Access API: в lib.dom они не у всех версий TypeScript. */
export interface FsWritableStream {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

export interface FsFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FsWritableStream>;
}

export interface FsPickerWindow {
  showOpenFilePicker?: (options: unknown) => Promise<FsFileHandle[]>;
  showSaveFilePicker?: (options: unknown) => Promise<FsFileHandle>;
}

const PICKER_OPTIONS = {
  types: [{ description: 'Схема ГОСТ', accept: { 'text/plain': ['.gost'] } }],
};

export function isFsAccessAvailable(picker: FsPickerWindow): boolean {
  return (
    typeof picker.showOpenFilePicker === 'function' &&
    typeof picker.showSaveFilePicker === 'function'
  );
}

class HandleFileRef implements FileRef {
  readonly watchable = true;
  readonly name: string;

  constructor(private readonly handle: FsFileHandle) {
    this.name = handle.name;
  }

  async read(): Promise<FileSnapshot> {
    const file = await this.handle.getFile();
    return { text: normalizeText(await file.text()), modified: file.lastModified };
  }

  async write(text: string): Promise<{ modified: number }> {
    const writable = await this.handle.createWritable();
    await writable.write(text);
    await writable.close();
    // Время изменения после записи: по нему отличаем собственную запись от внешней (раздел 9).
    const file = await this.handle.getFile();
    return { modified: file.lastModified };
  }
}

/** Файловые операции через File System Access API (Chromium). */
export function createFsAccessService(picker: FsPickerWindow): FileService {
  return {
    supportsWatch: true,
    async pickOpen(): Promise<OpenedFile | null> {
      const openPicker = picker.showOpenFilePicker;
      if (openPicker === undefined) return null;
      let handles: FsFileHandle[];
      try {
        handles = await openPicker(PICKER_OPTIONS);
      } catch (error) {
        if (isAbortError(error)) return null;
        throw error;
      }
      const handle = handles[0];
      if (handle === undefined) return null;
      const ref = new HandleFileRef(handle);
      const snapshot = await ref.read();
      return { ref, text: snapshot.text, modified: snapshot.modified };
    },
    async pickSave(suggestedName: string): Promise<FileRef | null> {
      const savePicker = picker.showSaveFilePicker;
      if (savePicker === undefined) return null;
      try {
        const handle = await savePicker({ ...PICKER_OPTIONS, suggestedName });
        return new HandleFileRef(handle);
      } catch (error) {
        if (isAbortError(error)) return null;
        throw error;
      }
    },
  };
}
