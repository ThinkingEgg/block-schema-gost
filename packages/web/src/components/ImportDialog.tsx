import { useEffect, useId, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { FileController } from '../files/FileController';
import { t, useI18n } from '../i18n';
import { MAX_SOURCE_BYTES, type ImportResult, type ImportWarning } from '../import/types';

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

/** Фокусируемые элементы открытого диалога импорта (для удержания Tab внутри него). */
export function focusableIn(dialog: HTMLElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hasAttribute('hidden') &&
      element.getAttribute('aria-hidden') !== 'true' &&
      element.tabIndex !== -1,
  );
}

export const DEFAULT_IMPORT_NAME = 'импорт.gost';

export type ImportLanguage = 'python' | 'c' | 'cpp';

const EXTENSION_LANGUAGES: ReadonlyArray<readonly [string, ImportLanguage]> = [
  ['.py', 'python'],
  ['.c', 'c'],
  ['.cpp', 'cpp'],
  ['.cc', 'cpp'],
  ['.cxx', 'cpp'],
  ['.h', 'c'],
  ['.hpp', 'cpp'],
];

export const SOURCE_ACCEPT = [
  ...EXTENSION_LANGUAGES.map(([extension]) => extension),
  'text/x-python',
  'text/x-c',
  'text/x-c++src',
  'text/x-c++hdr',
  'text/x-chdr',
].join(',');

/** Язык по расширению имени файла; null — расширение не поддерживается. */
export function detectImportLanguage(fileName: string): ImportLanguage | null {
  const baseName = (fileName.split(/[\\/]/).pop() ?? '').toLowerCase();
  for (const [extension, language] of EXTENSION_LANGUAGES) {
    if (baseName.endsWith(extension)) return language;
  }
  return null;
}

/** Имя нового документа .gost по выбранному файлу; для вставленного кода — имя по умолчанию. */
export function importedGostName(fileName: string | null): string {
  if (fileName === null) return DEFAULT_IMPORT_NAME;
  const baseName = fileName.split(/[\\/]/).pop() ?? '';
  if (detectImportLanguage(baseName) === null) return DEFAULT_IMPORT_NAME;
  const stem = baseName.replace(/\.[^.]+$/, '').trim();
  if (stem === '' || stem === '.' || stem === '..') return DEFAULT_IMPORT_NAME;
  return `${stem}.gost`;
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

function failureReason(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== '') return error.message;
  return t('notice.unknownError');
}

function isImportWarning(value: unknown): value is ImportWarning {
  if (typeof value !== 'object' || value === null) return false;
  const warning = value as { line?: unknown; message?: unknown };
  return (
    typeof warning.line === 'number' &&
    Number.isFinite(warning.line) &&
    typeof warning.message === 'string'
  );
}

function isImportResult(value: unknown): value is ImportResult {
  if (typeof value !== 'object' || value === null) return false;
  const result = value as { text?: unknown; warnings?: unknown };
  return (
    typeof result.text === 'string' &&
    result.text.trim() !== '' &&
    Array.isArray(result.warnings) &&
    result.warnings.every(isImportWarning)
  );
}

export interface ImportDialogProps {
  id: string;
  controller: FileController;
  dialogRef: RefObject<HTMLDivElement>;
  onClose: () => void;
}

/**
 * Модальный диалог импорта схемы из исходного кода Python/C/C++. Код не исполняется: выбранный
 * файл читается как UTF-8, «Преобразовать» только показывает предупреждения и предпросмотр DSL,
 * а документ заменяется лишь после отдельного подтверждения «Открыть схему».
 */
export function ImportDialog({ id, controller, dialogRef, onClose }: ImportDialogProps) {
  useI18n();
  const [language, setLanguage] = useState<ImportLanguage>('python');
  const [source, setSource] = useState('');
  const [sourceFile, setSourceFile] = useState<string | null>(null);
  const [tooLarge, setTooLarge] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const [opening, setOpening] = useState(false);

  const requestRef = useRef(0);
  const sourceRevisionRef = useRef(0);
  const mountedRef = useRef(true);
  const wasOpeningRef = useRef(false);
  const languageRef = useRef<ImportLanguage>(language);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  languageRef.current = language;
  const titleId = useId();
  const descriptionId = useId();
  const warningsId = useId();
  const previewId = useId();
  const languageId = useId();
  const languageHintId = useId();
  const fileId = useId();
  const sourceId = useId();
  const sizeHintId = useId();
  const busy = converting || opening;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
      sourceRevisionRef.current += 1;
    };
  }, []);

  /** Начальный фокус — на диалоге (объявляется название); busy не оставляет фокус вне окна. */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (!dialog.contains(document.activeElement)) dialog.focus();
  }, [dialogRef, busy]);

  /** После отказа открыть схему возвращаем фокус на кнопку, когда она снова доступна. */
  useEffect(() => {
    if (opening) {
      wasOpeningRef.current = true;
      return;
    }
    if (!wasOpeningRef.current) return;
    wasOpeningRef.current = false;
    openButtonRef.current?.focus();
  }, [opening]);

  const resetResult = (): void => {
    requestRef.current += 1;
    setConverting(false);
    setResult(null);
    setError(null);
  };

  const invalidate = (): number => {
    sourceRevisionRef.current += 1;
    resetResult();
    return sourceRevisionRef.current;
  };

  const changeSource = (event: ChangeEvent<HTMLTextAreaElement>): void => {
    const value = event.target.value;
    invalidate();
    setSource(value);
    const oversized = utf8Length(value) > MAX_SOURCE_BYTES;
    setTooLarge(oversized);
    if (oversized) setError(t('import.errorSourceSize'));
  };

  const changeLanguage = (event: ChangeEvent<HTMLSelectElement>): void => {
    if (opening) return;
    const value = event.target.value;
    if (value !== 'python' && value !== 'c' && value !== 'cpp') return;
    if (value === language) return;
    resetResult();
    setLanguage(value);
  };

  const changeFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) return;

    const revision = invalidate();
    setTooLarge(false);
    const detected = detectImportLanguage(file.name);
    if (detected === null) {
      setError(t('import.errorFileType'));
      return;
    }
    setLanguage(detected);
    if (file.size > MAX_SOURCE_BYTES) {
      setError(t('import.errorFileSize'));
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      if (!mountedRef.current || revision !== sourceRevisionRef.current) return;
      if (buffer.byteLength > MAX_SOURCE_BYTES) {
        setError(t('import.errorFileSize'));
        return;
      }
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      } catch {
        if (!mountedRef.current || revision !== sourceRevisionRef.current) return;
        setError(t('import.errorEncoding'));
        return;
      }
      if (!mountedRef.current || revision !== sourceRevisionRef.current) return;
      invalidate();
      setSource(text);
      setSourceFile(file.name);
      setTooLarge(false);
    } catch (caught) {
      if (!mountedRef.current || revision !== sourceRevisionRef.current) return;
      setError(t('import.errorRead', { reason: failureReason(caught) }));
    }
  };

  const convert = async (): Promise<void> => {
    if (converting || opening) return;
    if (source.trim() === '') {
      setError(t('import.errorEmpty'));
      return;
    }
    if (utf8Length(source) > MAX_SOURCE_BYTES) {
      setTooLarge(true);
      setResult(null);
      setError(t('import.errorSourceSize'));
      return;
    }
    const requestId = ++requestRef.current;
    const revision = sourceRevisionRef.current;
    const snapshot = source;
    const snapshotLanguage = language;
    const isCurrent = (): boolean =>
      mountedRef.current &&
      requestId === requestRef.current &&
      revision === sourceRevisionRef.current &&
      snapshotLanguage === languageRef.current;
    setConverting(true);
    setResult(null);
    setError(null);
    try {
      let converted: unknown;
      if (snapshotLanguage === 'python') {
        const { importPython } = await import('../import/python');
        if (!isCurrent()) return;
        converted = await importPython(snapshot);
      } else {
        const { importCFamily } = await import('../import/cFamily');
        if (!isCurrent()) return;
        converted = await importCFamily(snapshot, snapshotLanguage);
      }
      if (!isCurrent()) return;
      if (!isImportResult(converted)) {
        setResult(null);
        setError(t('import.errorResult'));
        return;
      }
      setResult(converted);
    } catch (caught) {
      if (!isCurrent()) return;
      setResult(null);
      setError(t('import.errorConvert', { reason: failureReason(caught) }));
    } finally {
      if (mountedRef.current && requestId === requestRef.current) setConverting(false);
    }
  };

  const openScheme = async (): Promise<void> => {
    if (result === null || converting || opening) return;
    setOpening(true);
    setError(null);
    const name = importedGostName(sourceFile);
    try {
      const accepted = await controller.openImported(name, result.text);
      if (!mountedRef.current) return;
      if (accepted) {
        onClose();
        return;
      }
      setOpening(false);
    } catch (caught) {
      if (!mountedRef.current) return;
      setOpening(false);
      setError(t('import.errorOpen', { reason: failureReason(caught) }));
    }
  };

  const closeFromBackdrop = (event: { target: EventTarget; currentTarget: EventTarget }): void => {
    if (event.target === event.currentTarget) onClose();
  };

  return createPortal(
    <div
      className="import-dialog-backdrop"
      onMouseDown={closeFromBackdrop}
      onClick={closeFromBackdrop}
    >
      <div
        ref={dialogRef}
        id={id}
        className="import-dialog settings-menu"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={busy ? true : undefined}
        tabIndex={-1}
      >
        <header className="import-header">
          <h2 id={titleId} className="import-title">
            {t('import.title')}
          </h2>
        </header>
        <p id={descriptionId} className="import-description">
          {t('import.description')}
        </p>

        <div className="import-body">
          <div className="import-controls">
            <div className="import-field">
              <label className="import-label" htmlFor={languageId}>
                {t('import.language')}
              </label>
              <select
                id={languageId}
                className="import-language-select"
                value={language}
                disabled={opening}
                aria-describedby={languageHintId}
                onChange={changeLanguage}
              >
                <option value="python">{t('import.language.python')}</option>
                <option value="c">{t('import.language.c')}</option>
                <option value="cpp">{t('import.language.cpp')}</option>
              </select>
              <p id={languageHintId} className="import-hint">
                {t('import.languageHint')}
              </p>
            </div>
            <div className="import-field">
              <label className="import-label" htmlFor={fileId}>
                {t('import.file')}
              </label>
              <input
                id={fileId}
                className="import-file"
                type="file"
                accept={SOURCE_ACCEPT}
                disabled={opening}
                onChange={(event) => void changeFile(event)}
              />
            </div>
          </div>
          {sourceFile !== null && (
            <p className="import-file-chosen" aria-live="polite">
              {t('import.fileChosen', { name: sourceFile })}
            </p>
          )}

          <div className="import-field">
            <div className="import-label-row">
              <label className="import-label" htmlFor={sourceId}>
                {t('import.source')}
              </label>
              <span id={sizeHintId} className="import-size-hint">
                {t('import.sizeHint')}
              </span>
            </div>
            <textarea
              id={sourceId}
              className="import-textarea"
              value={source}
              rows={8}
              spellCheck={false}
              autoComplete="off"
              placeholder={t('import.sourcePlaceholder')}
              aria-describedby={sizeHintId}
              disabled={opening}
              onChange={changeSource}
            />
          </div>

          {converting && (
            <p className="import-status" role="status">
              {t('import.converting')}
            </p>
          )}
          {opening && (
            <p className="import-status" role="status">
              {t('import.opening')}
            </p>
          )}
          {error !== null && (
            <p className="import-error" role="alert">
              {error}
            </p>
          )}

          {result !== null && (
            <section className="import-result" aria-label={t('import.result')} aria-live="polite">
              <div className="import-warnings-block">
                <h3 id={warningsId} className="import-section-title">
                  {t('import.warnings')}
                </h3>
                {result.warnings.length === 0 ? (
                  <p className="import-no-warnings">{t('import.warningsEmpty')}</p>
                ) : (
                  <ul className="import-warnings" aria-labelledby={warningsId}>
                    {result.warnings.map((warning, index) => (
                      <li key={`${warning.line}-${index}`} className="import-warning">
                        {t('import.warningLine', {
                          line: warning.line,
                          message: warning.message,
                        })}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="import-preview-block">
                <h3 id={previewId} className="import-section-title">
                  {t('import.preview')}
                </h3>
                <pre className="import-preview" aria-labelledby={previewId} tabIndex={0}>
                  {result.text}
                </pre>
              </div>
            </section>
          )}
        </div>

        <div className="import-actions">
          <button type="button" className="import-cancel" disabled={opening} onClick={onClose}>
            {t('import.cancel')}
          </button>
          <button
            type="button"
            className="import-convert"
            disabled={busy || source.trim() === '' || tooLarge}
            aria-busy={converting ? true : undefined}
            onClick={() => void convert()}
          >
            {t('import.convert')}
          </button>
          <button
            ref={openButtonRef}
            type="button"
            className="import-open"
            disabled={busy || result === null}
            onClick={() => void openScheme()}
          >
            {t('import.open')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
