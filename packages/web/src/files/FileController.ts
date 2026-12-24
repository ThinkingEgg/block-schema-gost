import type { Example } from '../examples/examples';
import { t } from '../i18n';
import type { EditorStore } from '../store/EditorStore';
import { AUTOSAVE_DELAY_MS, startAutosave, type AutosaveStorage } from './autosave';
import type { FileRef, FileService, FileSnapshot, OpenedFile } from './types';

export const POLL_INTERVAL_MS = 1500;

/** Состояние файла, которое нужно интерфейсу: поддержка отслеживания и ожидающее решения внешнее изменение. */
export interface FileSession {
  readonly supportsWatch: boolean;
  /** Файл изменён снаружи, а в редакторе есть несохранённые правки: нужен выбор пользователя. */
  readonly externalChange: boolean;
}

interface PendingChange {
  modified: number;
  text: string;
}

export interface FileControllerOptions {
  store: EditorStore;
  files: FileService;
  autosave: AutosaveStorage;
  /** Опрос файла идёт только при видимой вкладке. */
  isVisible?: () => boolean;
  /** Подтверждение отбрасывания несохранённых правок. */
  confirm?: (message: string) => boolean;
  pollMs?: number;
  autosaveDelayMs?: number;
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : t('notice.unknownError');
}

/**
 * Файловые операции поверх хранилища: открыть, сохранить, отслеживание внешних изменений
 * и автосохранение. Все операции выполняются по очереди, поэтому опрос файла не перемешивается с записью.
 */
export class FileController {
  private readonly store: EditorStore;
  private readonly files: FileService;
  private readonly autosave: AutosaveStorage;
  private readonly isVisible: () => boolean;
  private readonly confirm: (message: string) => boolean;
  private readonly pollMs: number;
  private readonly autosaveDelayMs: number;

  private ref: FileRef | undefined;
  /** Время изменения файла, которое соответствует содержимому редактора (своя запись учтена). */
  private baseline: number | undefined;
  private pending: PendingChange | null = null;
  private queue: Promise<void> = Promise.resolve();
  private session: FileSession;
  private readonly sessionListeners = new Set<() => void>();
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private stopAutosave: (() => void) | undefined;

  constructor(options: FileControllerOptions) {
    this.store = options.store;
    this.files = options.files;
    this.autosave = options.autosave;
    this.isVisible =
      options.isVisible ??
      (() => typeof document === 'undefined' || document.visibilityState === 'visible');
    this.confirm = options.confirm ?? ((message) => window.confirm(message));
    this.pollMs = options.pollMs ?? POLL_INTERVAL_MS;
    this.autosaveDelayMs = options.autosaveDelayMs ?? AUTOSAVE_DELAY_MS;
    this.session = { supportsWatch: options.files.supportsWatch, externalChange: false };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.sessionListeners.add(listener);
    return () => {
      this.sessionListeners.delete(listener);
    };
  };

  getSession = (): FileSession => this.session;

  /** Восстанавливает несохранённый документ, запускает автосохранение и опрос файла. */
  async start(): Promise<void> {
    await this.enqueue(() => this.restore());
    this.stopAutosave = startAutosave(this.store, this.autosave, this.autosaveDelayMs);
    this.pollTimer = setInterval(() => {
      if (this.isVisible()) void this.checkExternal();
    }, this.pollMs);
  }

  stop(): void {
    if (this.pollTimer !== undefined) clearInterval(this.pollTimer);
    this.pollTimer = undefined;
    this.stopAutosave?.();
    this.stopAutosave = undefined;
  }

  newDocument(): Promise<void> {
    return this.enqueue(() => {
      if (!this.confirmDiscard()) return;
      this.detachFile();
      this.store.newDocument();
    });
  }

  /**
   * Загружает встроенный пример как новый самостоятельный документ: спрашивает подтверждение при
   * несохранённых правках, отвязывает текущий файл (сохранение не перезапишет исходник) и сбрасывает историю.
   */
  loadExample(example: Example): Promise<void> {
    return this.enqueue(() => {
      if (!this.confirmDiscard()) return;
      this.detachFile();
      this.store.replaceDocument(example.fileName, example.text, 'new');
      this.store.notify('info', t('notice.exampleLoaded', { name: t(example.titleKey) }));
    });
  }

  /**
   * Открывает результат импорта как новый несохранённый документ: спрашивает подтверждение при
   * несохранённых правках, отвязывает текущий файл и сбрасывает историю. Возвращает false, если
   * пользователь отказался потерять правки (тогда документ не меняется).
   */
  openImported(name: string, text: string): Promise<boolean> {
    let accepted = false;
    return this.enqueue(() => {
      if (!this.confirmDiscard()) return;
      this.detachFile();
      this.store.replaceImportedDocument(name, text);
      this.store.notify('info', t('notice.imported', { name }));
      accepted = true;
    }).then(() => accepted);
  }

  open(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.confirmDiscard()) return;
      let opened: OpenedFile | null;
      try {
        opened = await this.files.pickOpen();
      } catch (error) {
        this.store.notify('error', t('notice.openFailed', { reason: reasonOf(error) }));
        return;
      }
      if (opened === null) return;
      this.ref = opened.ref;
      this.baseline = opened.ref.watchable ? opened.modified : undefined;
      this.setPending(null);
      this.store.loadText(opened.ref.name, opened.text, opened.ref.watchable ? 'fs' : 'upload');
    });
  }

  save(): Promise<void> {
    return this.enqueue(async () => {
      if (this.ref === undefined) {
        await this.pickAndWrite();
        return;
      }
      await this.writeTo(this.ref);
    });
  }

  saveAs(): Promise<void> {
    return this.enqueue(() => this.pickAndWrite());
  }

  /** Проверяет, не изменён ли файл снаружи. Вызывается по таймеру при видимой вкладке. */
  checkExternal(): Promise<void> {
    return this.enqueue(async () => {
      const ref = this.ref;
      if (ref === undefined || !ref.watchable) return;
      let snapshot: FileSnapshot;
      try {
        snapshot = await ref.read();
      } catch {
        return; // файл недоступен: опрос пропускается до следующего раза
      }
      if (snapshot.modified === this.baseline) return;

      const { text, file } = this.store.getState();
      if (snapshot.text === text) {
        this.baseline = snapshot.modified;
        this.setPending(null);
        return;
      }
      if (!file.dirty) {
        this.baseline = snapshot.modified;
        this.store.loadText(ref.name, snapshot.text, 'fs');
        this.store.notify('info', t('notice.externalLoaded'));
        return;
      }
      if (this.pending?.modified === snapshot.modified) return;
      this.setPending({ modified: snapshot.modified, text: snapshot.text });
    });
  }

  /** Баннер: «Загрузить с диска» — заменить текст версией с диска (одна запись истории). */
  reloadFromDisk(): Promise<void> {
    return this.enqueue(() => {
      const pending = this.pending;
      const ref = this.ref;
      if (pending === null || ref === undefined) return;
      this.baseline = pending.modified;
      this.setPending(null);
      this.store.loadText(ref.name, pending.text, 'fs');
    });
  }

  /** Баннер: «Оставить мою версию» — следующее сохранение перезапишет файл. */
  keepMine(): void {
    const pending = this.pending;
    if (pending === null) return;
    this.baseline = pending.modified;
    this.setPending(null);
  }

  private async restore(): Promise<void> {
    const record = await this.autosave.load();
    if (record === undefined || !record.dirty) return;
    if (this.store.getState().file.dirty) return; // пользователь уже успел что-то изменить
    this.store.loadText(record.name, record.text, 'autosave');
    this.store.notify('info', t('notice.restored'));
  }

  private confirmDiscard(): boolean {
    if (!this.store.getState().file.dirty) return true;
    return this.confirm(t('confirm.discard'));
  }

  private detachFile(): void {
    this.ref = undefined;
    this.baseline = undefined;
    this.setPending(null);
  }

  private async pickAndWrite(): Promise<void> {
    let picked: FileRef | null;
    try {
      picked = await this.files.pickSave(this.store.getState().file.name);
    } catch (error) {
      this.store.notify('error', t('notice.saveFailed', { reason: reasonOf(error) }));
      return;
    }
    if (picked === null) return;
    this.ref = picked;
    await this.writeTo(picked);
  }

  private async writeTo(ref: FileRef): Promise<void> {
    const text = this.store.getState().text;
    try {
      const written = await ref.write(text);
      this.baseline = written?.modified;
      this.setPending(null);
      this.store.markSaved(text, { name: ref.name, source: ref.watchable ? 'fs' : 'upload' });
      this.store.notify(
        'info',
        ref.watchable
          ? t('notice.saved', { name: ref.name })
          : t('notice.downloaded', { name: ref.name }),
      );
    } catch (error) {
      this.store.notify('error', t('notice.saveFailed', { reason: reasonOf(error) }));
    }
  }

  private setPending(change: PendingChange | null): void {
    this.pending = change;
    const externalChange = change !== null;
    if (this.session.externalChange === externalChange) return;
    this.session = { supportsWatch: this.session.supportsWatch, externalChange };
    for (const listener of this.sessionListeners) listener();
  }

  /** Операции идут по очереди; ошибка одной операции не останавливает очередь. */
  private enqueue(task: () => void | Promise<void>): Promise<void> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run.catch((error: unknown) => {
      this.store.notify('error', t('notice.failed', { reason: reasonOf(error) }));
    });
  }
}
