import { normalizeText, type FileRef, type FileService, type OpenedFile } from './types';

/** Скачивание файла с заданным именем: единственный способ «сохранить» без File System Access API. */
export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

class DownloadFileRef implements FileRef {
  readonly watchable = false;

  constructor(readonly name: string) {}

  read(): Promise<never> {
    return Promise.reject(new Error('чтение файла недоступно в этом браузере'));
  }

  async write(text: string): Promise<undefined> {
    downloadText(this.name, text);
    return undefined;
  }
}

/** Выбор файла через `<input type="file">`; отмена определяется событием `cancel`. */
function pickWithInput(): Promise<OpenedFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.gost,text/plain';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file === undefined) {
        resolve(null);
        return;
      }
      file
        .text()
        .then((text) =>
          resolve({
            ref: new DownloadFileRef(file.name),
            text: normalizeText(text),
            modified: file.lastModified,
          }),
        )
        .catch(reject);
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** Файловые операции без FS Access: открыть через input, сохранить скачиванием. Внешние изменения не отслеживаются. */
export function createFallbackService(): FileService {
  return {
    supportsWatch: false,
    pickOpen: pickWithInput,
    pickSave: async (suggestedName: string) => new DownloadFileRef(suggestedName),
  };
}
