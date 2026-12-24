import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { exportImage, ImageTooLargeError } from '../export/image';
import { defaultPrintOptions, type PrintOptions } from '../export/printOptions';
import { downloadBlob, exportFileName } from '../files/download';
import { t, useI18n } from '../i18n';
import { renderScheme } from '../store/derive';
import type { EditorState, EditorStore } from '../store/EditorStore';
import { NEW_DOCUMENT_TEXT, NEW_FILE_NAME } from '../store/template';
import { PdfDialog } from './PdfDialog';
import './ExportMenu.css';

type ExportFormat = 'svg' | 'png';
type BusyTask = ExportFormat | 'pdf';

export interface ExportMenuProps {
  state: EditorState;
  store: EditorStore;
}

interface PdfDialogState {
  key: string;
  options: PrintOptions;
}

function hasTextErrors(state: EditorState): boolean {
  return state.textDiagnostics.some((diagnostic) => diagnostic.severity === 'error');
}

/** Ключ сеанса настроек: при открытии другого файла параметры PDF не переносятся. */
function documentSessionKey(state: EditorState): string {
  return `${state.file.source}\u0000${state.file.name}`;
}

function defaultPdfTitle(doc: EditorState['doc']): string {
  return doc.title || doc.schemes[0].name;
}

function isPristineNewDocument(state: EditorState): boolean {
  return (
    state.file.name === NEW_FILE_NAME &&
    state.file.source === 'new' &&
    state.text === NEW_DOCUMENT_TEXT &&
    !state.file.dirty
  );
}

function failureReason(error: unknown): string {
  return error instanceof Error && error.message.trim() !== ''
    ? error.message
    : t('notice.unknownError');
}

function errorMessage(error: unknown): string {
  if (
    error instanceof ImageTooLargeError ||
    (error instanceof Error && error.name === 'ImageTooLargeError')
  ) {
    return t('export.tooLarge');
  }
  return t('export.failed', { reason: failureReason(error) });
}

function pdfErrorMessage(error: unknown): string {
  return t('export.pdfFailed', { reason: failureReason(error) });
}

/**
 * Компактное меню экспорта активной схемы в SVG/PNG 300 dpi и всего документа в PDF.
 * Экспорт — операция только чтения: документ, dirty и история не меняются.
 */
export function ExportMenu({ state, store }: ExportMenuProps) {
  useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<BusyTask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pdfSession, setPdfSession] = useState<{ key: string; options: PrintOptions } | null>(null);
  const [pdfDialog, setPdfDialog] = useState<PdfDialogState | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(false);
  const busyRef = useRef<BusyTask | null>(null);
  const pdfDialogRef = useRef<PdfDialogState | null>(null);
  const sessionKeyRef = useRef(documentSessionKey(state));
  const previousStateRef = useRef(state);
  const menuId = useId();
  const hintId = useId();
  const invalid = hasTextErrors(state);
  const sessionKey = documentSessionKey(state);

  openRef.current = open;
  pdfDialogRef.current = pdfDialog;

  const closeMenu = (restoreFocus: boolean): void => {
    openRef.current = false;
    setOpen(false);
    if (restoreFocus) toggleRef.current?.focus();
  };

  const reportError = (message: string): void => {
    setError(message);
    // Если меню уже закрыли во время экспорта, показываем ошибку уведомлением.
    if (!openRef.current) store.notify('error', message);
  };

  // Сменился файл или документ заменён («Новый»/загрузка) — настройки PDF этого сеанса не переносим.
  useEffect(() => {
    const previous = previousStateRef.current;
    previousStateRef.current = state;
    const keyChanged = sessionKeyRef.current !== sessionKey;
    const documentReplaced = state.doc !== previous.doc && state.text === previous.text;
    const loadedDifferentText = state.text !== previous.text && !state.file.dirty;
    const newDocument = isPristineNewDocument(state) && !isPristineNewDocument(previous);
    if (!keyChanged && !documentReplaced && !loadedDifferentText && !newDocument) return;
    sessionKeyRef.current = sessionKey;
    setPdfSession(null);
    setPdfError(null);
    if (pdfDialogRef.current !== null) {
      setPdfDialog(null);
      toggleRef.current?.focus();
    }
  }, [state, sessionKey]);

  /**
   * Клавиатура меню и диалога PDF.
   * Слушатель ставится один раз в layout-эффекте (раньше глобальных горячих клавиш App),
   * чтобы клавиши открытого меню/диалога не срабатывали как команды редактора.
   */
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (pdfDialogRef.current !== null) {
        // Esc и Tab обрабатывает сам диалог; остальные некомандные клавиши не отдаём редактору.
        if (event.key === 'Escape' || event.key === 'Tab') return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        event.stopImmediatePropagation();
        return;
      }
      if (!openRef.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        openRef.current = false;
        setOpen(false);
        toggleRef.current?.focus();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.key === 'Tab') return;
      event.stopImmediatePropagation();
      if (
        event.key !== 'ArrowDown' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'Home' &&
        event.key !== 'End'
      ) {
        return;
      }
      const items = Array.from(
        panelRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
          [],
      );
      if (items.length === 0) return;
      let index = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'Home') index = 0;
      else if (event.key === 'End') index = items.length - 1;
      else if (index < 0) index = event.key === 'ArrowUp' ? items.length - 1 : 0;
      else if (event.key === 'ArrowDown') index = (index + 1) % items.length;
      else index = (index - 1 + items.length) % items.length;
      event.preventDefault();
      items[index]?.focus();
    };
    const onOutside = (event: Event): void => {
      if (!openRef.current) return;
      const root = rootRef.current;
      if (root !== null && event.target instanceof Node && root.contains(event.target)) return;
      openRef.current = false;
      setOpen(false);
    };
    // Уход фокуса из меню (например, по Tab) прекращает перехват клавиатуры.
    const onFocusIn = (event: FocusEvent): void => {
      if (!openRef.current) return;
      const root = rootRef.current;
      if (root !== null && event.target instanceof Node && root.contains(event.target)) return;
      openRef.current = false;
      setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('click', onOutside, true);
    document.addEventListener('focus', onFocusIn, true);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('mousedown', onOutside, true);
      document.removeEventListener('click', onOutside, true);
      document.removeEventListener('focus', onFocusIn, true);
      document.removeEventListener('focusin', onFocusIn, true);
    };
  }, []);

  /** Фокус: при открытии — на первый доступный пункт, во время экспорта — на меню. */
  useEffect(() => {
    if (!open) return;
    if (busy !== null) {
      panelRef.current?.focus();
      return;
    }
    const active = document.activeElement;
    if (
      active instanceof HTMLButtonElement &&
      active.getAttribute('role') === 'menuitem' &&
      !active.disabled
    ) {
      return;
    }
    const first = panelRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)',
    );
    (first ?? panelRef.current)?.focus();
  }, [open, busy, invalid]);

  const toggleMenu = (): void => {
    if (busyRef.current !== null) return;
    if (open) {
      closeMenu(false);
      return;
    }
    setError(null);
    openRef.current = true;
    setOpen(true);
  };

  const startExport = async (format: ExportFormat): Promise<void> => {
    if (busyRef.current !== null) return;
    const current = store.getState();
    if (hasTextErrors(current)) {
      // Не экспортируем последнюю корректную (устаревшую) модель при ошибках DSL.
      reportError(t('notice.fixTextFirst'));
      return;
    }

    busyRef.current = format;
    setBusy(format);
    setError(null);
    const snapshotText = current.text;
    const snapshotSchemeId = current.activeSchemeId;
    try {
      const rendered = renderScheme(current.doc, current.activeSchemeId);
      const scheme = current.doc.schemes.find((item) => item.id === rendered.schemeId);
      const name = exportFileName(
        current.file.name,
        scheme?.name ?? '',
        format,
        t('export.defaultName'),
      );
      const blob = await exportImage(rendered, format);

      // Пока шёл экспорт, текст могли изменить: не выгружаем устаревший файл.
      const latest = store.getState();
      if (hasTextErrors(latest)) {
        reportError(t('notice.fixTextFirst'));
        return;
      }
      if (latest.text !== snapshotText || latest.activeSchemeId !== snapshotSchemeId) {
        reportError(t('export.changed'));
        return;
      }

      downloadBlob(name, blob);
      setError(null);
      if (openRef.current) closeMenu(true);
    } catch (caught) {
      reportError(errorMessage(caught));
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const openPdfDialog = (): void => {
    if (busyRef.current !== null) return;
    const current = store.getState();
    if (hasTextErrors(current)) {
      reportError(t('notice.fixTextFirst'));
      return;
    }
    const key = documentSessionKey(current);
    const stored = pdfSession !== null && pdfSession.key === key ? pdfSession.options : null;
    const options = stored ?? defaultPrintOptions(defaultPdfTitle(current.doc));
    setError(null);
    setPdfError(null);
    closeMenu(false);
    setPdfDialog({ key, options: { ...options } });
  };

  const closePdfDialog = (): void => {
    if (busyRef.current !== null) return;
    setPdfDialog(null);
    setPdfError(null);
    toggleRef.current?.focus();
  };

  const submitPdf = async (options: PrintOptions): Promise<void> => {
    if (busyRef.current !== null) return;
    const dialog = pdfDialogRef.current;
    if (dialog === null) return;
    const current = store.getState();
    if (documentSessionKey(current) !== dialog.key) {
      // Файл уже другой — параметры и документ этого сеанса не экспортируем.
      setPdfSession(null);
      setPdfDialog(null);
      setPdfError(null);
      toggleRef.current?.focus();
      store.notify('error', t('export.changed'));
      return;
    }
    if (hasTextErrors(current)) {
      setPdfError(t('notice.fixTextFirst'));
      return;
    }

    setPdfSession({ key: dialog.key, options: { ...options } });
    busyRef.current = 'pdf';
    setBusy('pdf');
    setPdfError(null);
    const snapshotText = current.text;
    const snapshotKey = dialog.key;
    const name = exportFileName(current.file.name, '', 'pdf', t('export.defaultName'));
    try {
      const { exportPdf } = await import('../export/pdf');
      const blob = await exportPdf(current.doc, options);

      // Пока шёл экспорт, файл или текст могли измениться: устаревший PDF не скачиваем.
      const latest = store.getState();
      if (documentSessionKey(latest) !== snapshotKey || latest.text !== snapshotText) {
        const message = hasTextErrors(latest) ? t('notice.fixTextFirst') : t('export.changed');
        if (pdfDialogRef.current !== null) setPdfError(message);
        else store.notify('error', message);
        return;
      }
      if (hasTextErrors(latest)) {
        const message = t('notice.fixTextFirst');
        if (pdfDialogRef.current !== null) setPdfError(message);
        else store.notify('error', message);
        return;
      }

      downloadBlob(name, blob);
      setPdfError(null);
      setPdfDialog(null);
      toggleRef.current?.focus();
    } catch (caught) {
      const message = pdfErrorMessage(caught);
      if (pdfDialogRef.current !== null) setPdfError(message);
      else store.notify('error', message);
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  return (
    // settings-menu — общий для shortcuts.ts признак «фокус внутри меню» (Esc не снимает выделение).
    <div className="export-menu settings-menu" ref={rootRef}>
      <button
        ref={toggleRef}
        type="button"
        className="export-toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-busy={busy !== null ? true : undefined}
        aria-disabled={busy !== null ? true : undefined}
        title={t('export.menuLabel')}
        onClick={toggleMenu}
      >
        {busy !== null ? t('export.busy') : t('export.menu')}
        <span className="export-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div
          ref={panelRef}
          id={menuId}
          className="export-panel"
          role="menu"
          aria-label={t('export.menuLabel')}
          aria-busy={busy !== null ? true : undefined}
          tabIndex={-1}
        >
          <button
            type="button"
            role="menuitem"
            className="export-item"
            title={t('export.svgTitle')}
            disabled={invalid || busy !== null}
            aria-describedby={invalid ? hintId : undefined}
            onClick={() => void startExport('svg')}
          >
            {t('export.svg')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="export-item"
            title={t('export.pngTitle')}
            disabled={invalid || busy !== null}
            aria-describedby={invalid ? hintId : undefined}
            onClick={() => void startExport('png')}
          >
            {t('export.png')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="export-item"
            title={t('export.pdfTitle')}
            disabled={invalid || busy !== null}
            aria-describedby={invalid ? hintId : undefined}
            onClick={openPdfDialog}
          >
            {t('export.pdf')}
          </button>
          {invalid && (
            <p id={hintId} className="export-hint">
              {t('export.invalid')}
            </p>
          )}
          {busy !== null && (
            <p className="export-status" role="status">
              {t('export.preparing')}
            </p>
          )}
          {error !== null && (
            <p className="export-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      {pdfDialog !== null && (
        <PdfDialog
          initialOptions={pdfDialog.options}
          busy={busy === 'pdf'}
          error={pdfError}
          invalid={invalid}
          onExport={(options) => void submitPdf(options)}
          onClose={closePdfDialog}
        />
      )}
    </div>
  );
}
