import {
  applyEdit,
  findNode,
  nodeAtPath,
  parse,
  pathOf,
  print,
  type Diagnostic,
  type EditOp,
  type EditResult,
  type GostDocument,
} from '@gost/core';
import { t } from '../i18n';
import { NEW_DOCUMENT_TEXT, NEW_FILE_NAME } from './template';

/** Глубина истории (раздел 4.2). */
export const HISTORY_LIMIT = 200;
/** Пауза без нажатий, после которой серия набора текста фиксируется (раздел 4.2). */
export const TYPING_PAUSE_MS = 600;

/** fs — есть FileSystemFileHandle; upload — открыт через input или сохранён скачиванием. */
export type FileSource = 'new' | 'fs' | 'upload' | 'autosave';

export interface FileInfo {
  name: string;
  dirty: boolean;
  source: FileSource;
}

export interface Notice {
  kind: 'error' | 'info';
  text: string;
}

export interface EditorState {
  text: string;
  doc: GostDocument;
  textDiagnostics: Diagnostic[];
  activeSchemeId: string;
  selection: string | null;
  canUndo: boolean;
  canRedo: boolean;
  file: FileInfo;
  notice: Notice | null;
}

/** Запись истории: состояние до изменения. Путь выделения — относительно документа этого состояния. */
export interface HistoryEntry {
  text: string;
  selectionPath: number[] | null;
  activeSchemeIndex: number;
}

type Patch = Partial<Omit<EditorState, 'file'>> & { file?: Partial<FileInfo> };
type Listener = () => void;

function isError(diagnostic: Diagnostic): boolean {
  return diagnostic.severity === 'error';
}

function keepScheme(doc: GostDocument, schemeId: string): string {
  return doc.schemes.some((scheme) => scheme.id === schemeId) ? schemeId : doc.schemes[0].id;
}

/** Выделение после структурной операции: созданный узел, иначе прежний, если он ещё есть. */
function selectionAfterEdit(
  doc: GostDocument,
  newIds: string[],
  previous: string | null,
): string | null {
  const created = newIds[0];
  if (created !== undefined) return created;
  if (previous !== null && findNode(doc, previous) !== undefined) return previous;
  return null;
}

/**
 * Хранилище редактора (раздел 4). Текст — источник истины для сохранения и истории;
 * `doc` — последняя корректная модель или результат структурной операции.
 */
export class EditorStore {
  private state: EditorState;
  private readonly listeners = new Set<Listener>();
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private seriesOpen = false;
  private seriesTimer: ReturnType<typeof setTimeout> | undefined;
  /** Текст последнего сохранения; null — базы нет (например, автосохранение), документ считается изменённым. */
  private savedText: string | null;

  constructor(text: string = NEW_DOCUMENT_TEXT) {
    const parsed = parse(text);
    if (parsed.document === undefined) throw new Error('начальный текст документа не разбирается');
    const document = parsed.document;
    this.savedText = text;
    this.state = {
      text,
      doc: document,
      textDiagnostics: parsed.diagnostics,
      activeSchemeId: document.schemes[0].id,
      selection: null,
      canUndo: false,
      canRedo: false,
      file: { name: NEW_FILE_NAME, dirty: false, source: 'new' },
      notice: null,
    };
  }

  getState = (): EditorState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Правка текста из редактора. Ошибки разбора не меняют `doc` (показывается последняя корректная версия). */
  setText(text: string): void {
    if (text === this.state.text) return;
    if (!this.seriesOpen) {
      this.pushPast(this.snapshot());
      this.future = [];
      this.seriesOpen = true;
    }
    this.restartSeriesTimer();
    this.commit(this.textPatch(text, this.snapshot()));
  }

  /** Структурная операция. Текст должен быть корректен; результат `applyEdit` становится `doc`. */
  edit(op: EditOp): EditResult {
    this.commitTyping();
    const before = this.state;
    if (before.textDiagnostics.some(isError)) {
      this.notify('error', t('notice.fixTextFirst'));
      return { ok: false, diagnostics: before.textDiagnostics.filter(isError) };
    }
    const result = applyEdit(before.doc, op);
    if (!result.ok) {
      const first = result.diagnostics[0];
      this.notify('error', first === undefined ? t('notice.editRejected') : first.message);
      return result;
    }
    const text = print(result.doc);
    const patch: Patch = {
      doc: result.doc,
      textDiagnostics: [],
      selection: selectionAfterEdit(result.doc, result.newIds, before.selection),
      activeSchemeId: keepScheme(result.doc, before.activeSchemeId),
    };
    if (text !== before.text) {
      this.pushPast(this.snapshot());
      this.future = [];
      patch.text = text;
    }
    this.commit(patch);
    return result;
  }

  undo(): void {
    this.commitTyping();
    const entry = this.past.pop();
    if (entry === undefined) return;
    this.pushFuture(this.snapshot());
    this.commit(this.textPatch(entry.text, entry));
  }

  redo(): void {
    this.commitTyping();
    const entry = this.future.pop();
    if (entry === undefined) return;
    this.pushPast(this.snapshot());
    this.commit(this.textPatch(entry.text, entry));
  }

  /** Закрывает текущую серию набора: следующая правка текста станет новой записью истории. */
  commitTyping(): void {
    if (this.seriesTimer !== undefined) {
      clearTimeout(this.seriesTimer);
      this.seriesTimer = undefined;
    }
    this.seriesOpen = false;
  }

  newDocument(): void {
    this.loadText(NEW_FILE_NAME, NEW_DOCUMENT_TEXT, 'new');
  }

  /**
   * Замена документа без записи в историю (встроенный пример как новый самостоятельный документ):
   * прошлое и будущее очищаются, поэтому отмена не вернёт предыдущий документ.
   */
  replaceDocument(name: string, text: string, source: FileSource): void {
    this.commitTyping();
    this.past = [];
    this.future = [];
    this.savedText = source === 'autosave' ? null : text;
    const patch: Patch = {
      ...this.textPatch(text, { selectionPath: null, activeSchemeIndex: 0 }),
      file: { name, source },
    };
    this.commit(patch);
  }

  /**
   * Замена документа результатом импорта: новый несохранённый документ без истории.
   * Базы сохранения нет, поэтому документ всегда dirty, а отмена не вернёт прежний текст.
   */
  replaceImportedDocument(name: string, text: string): void {
    this.commitTyping();
    this.past = [];
    this.future = [];
    this.savedText = null;
    const patch: Patch = {
      ...this.textPatch(text, { selectionPath: null, activeSchemeIndex: 0 }),
      file: { name, source: 'new' },
    };
    this.commit(patch);
  }

  /** Загрузка документа (файл, автосохранение, внешнее изменение): одна запись истории. */
  loadText(name: string, text: string, source: FileSource): void {
    this.commitTyping();
    this.pushPast(this.snapshot());
    this.future = [];
    this.savedText = source === 'autosave' ? null : text;
    const patch: Patch = {
      ...this.textPatch(text, { selectionPath: null, activeSchemeIndex: 0 }),
      file: { name, source },
    };
    this.commit(patch);
  }

  /** Выделение узла (схема, блок или вариант). Не попадает в историю; null — снять выделение. */
  select(id: string | null): void {
    if (id === this.state.selection) return;
    if (id !== null && findNode(this.state.doc, id) === undefined) return;
    this.commit({ selection: id });
  }

  setActiveScheme(schemeId: string): void {
    if (schemeId === this.state.activeSchemeId) return;
    if (!this.state.doc.schemes.some((scheme) => scheme.id === schemeId)) return;
    this.commit({ activeSchemeId: schemeId, selection: null });
  }

  /** Текст `text` записан на диск (или скачан): dirty сбрасывается, если текущий текст совпадает. */
  markSaved(text: string, file: Partial<FileInfo> = {}): void {
    this.savedText = text;
    this.commit({ file });
  }

  notify(kind: Notice['kind'], text: string): void {
    this.commit({ notice: { kind, text } });
  }

  clearNotice(): void {
    if (this.state.notice === null) return;
    this.commit({ notice: null });
  }

  /** Разбор текста и вычисление патча состояния; `hint` задаёт выделение и схему относительно исходного состояния. */
  private textPatch(text: string, hint: Omit<HistoryEntry, 'text'>): Patch {
    const parsed = parse(text);
    if (parsed.document === undefined) {
      return { text, textDiagnostics: parsed.diagnostics };
    }
    const doc = parsed.document;
    const selection =
      hint.selectionPath === null ? null : (nodeAtPath(doc, hint.selectionPath) ?? null);
    const index = Math.min(Math.max(hint.activeSchemeIndex, 0), doc.schemes.length - 1);
    return {
      text,
      doc,
      textDiagnostics: parsed.diagnostics,
      selection,
      activeSchemeId: doc.schemes[index].id,
    };
  }

  private snapshot(): HistoryEntry {
    const { text, doc, selection, activeSchemeId } = this.state;
    const selectionPath = selection === null ? null : (pathOf(doc, selection) ?? null);
    const index = doc.schemes.findIndex((scheme) => scheme.id === activeSchemeId);
    return { text, selectionPath, activeSchemeIndex: Math.max(index, 0) };
  }

  private pushPast(entry: HistoryEntry): void {
    this.past.push(entry);
    if (this.past.length > HISTORY_LIMIT) this.past.splice(0, this.past.length - HISTORY_LIMIT);
  }

  private pushFuture(entry: HistoryEntry): void {
    this.future.push(entry);
    if (this.future.length > HISTORY_LIMIT)
      this.future.splice(0, this.future.length - HISTORY_LIMIT);
  }

  private restartSeriesTimer(): void {
    if (this.seriesTimer !== undefined) clearTimeout(this.seriesTimer);
    this.seriesTimer = setTimeout(() => {
      this.seriesTimer = undefined;
      this.commitTyping();
    }, TYPING_PAUSE_MS);
  }

  /** Применяет патч, пересчитывает dirty и доступность отмены и уведомляет подписчиков. */
  private commit(patch: Patch): void {
    const current = this.state;
    const text = patch.text ?? current.text;
    const file: FileInfo = {
      ...current.file,
      ...patch.file,
      dirty: this.savedText === null || text !== this.savedText,
    };
    this.state = {
      ...current,
      ...patch,
      file,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
    };
    for (const listener of this.listeners) listener();
  }
}
