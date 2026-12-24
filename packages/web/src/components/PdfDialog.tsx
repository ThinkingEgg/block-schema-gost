import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { PrintOptions } from '../export/printOptions';
import { t, useI18n } from '../i18n';

export interface PdfDialogProps {
  initialOptions: PrintOptions;
  busy: boolean;
  error: string | null;
  invalid: boolean;
  onExport: (options: PrintOptions) => void;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

function focusableIn(dialog: HTMLElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hasAttribute('hidden') &&
      element.getAttribute('aria-hidden') !== 'true' &&
      element.tabIndex !== -1,
  );
}

/** Модальный диалог параметров экспорта всего документа в PDF. */
export function PdfDialog({
  initialOptions,
  busy,
  error,
  invalid,
  onExport,
  onClose,
}: PdfDialogProps) {
  useI18n();
  const [draft, setDraft] = useState<PrintOptions>(() => ({ ...initialOptions }));
  const dialogRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const descriptionId = useId();

  busyRef.current = busy;
  onCloseRef.current = onClose;

  /** Начальный фокус — на диалоге (объявляется его название), при busy — обратно на диалог. */
  useEffect(() => {
    if (!busy && dialogRef.current !== null && dialogRef.current.contains(document.activeElement)) {
      return;
    }
    dialogRef.current?.focus();
  }, [busy]);

  /** Esc закрывает диалог (кроме времени экспорта), Tab не выходит за его пределы. */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!busyRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (dialog === null) return;
      const items = focusableIn(dialog);
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const index = active === null ? -1 : items.indexOf(active as HTMLElement);
      if (event.shiftKey) {
        if (index <= 0) {
          event.preventDefault();
          last.focus();
        }
        return;
      }
      if (index === -1 || index === items.length - 1) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const setField = <K extends keyof PrintOptions>(key: K, value: PrintOptions[K]): void => {
    setDraft((previous) => ({ ...previous, [key]: value }));
  };

  const closeFromBackdrop = (event: { target: EventTarget; currentTarget: EventTarget }): void => {
    if (busyRef.current) return;
    if (event.target === event.currentTarget) onCloseRef.current();
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy || invalid) return;
    onExport({ ...draft });
  };

  const textField = (key: 'title' | 'designation' | 'author' | 'reviewer' | 'organization') => (
    <label className="pdf-field">
      <span>{t(`pdf.field.${key}`)}</span>
      <input
        type="text"
        value={draft[key]}
        disabled={busy}
        autoComplete="off"
        onChange={(event) => setField(key, event.target.value)}
      />
    </label>
  );

  return createPortal(
    <div
      className="export-dialog-backdrop"
      onMouseDown={closeFromBackdrop}
      onClick={closeFromBackdrop}
    >
      <div
        ref={dialogRef}
        className="pdf-dialog settings-menu"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={busy ? true : undefined}
        tabIndex={-1}
      >
        <h2 id={titleId} className="pdf-dialog-title">
          {t('pdf.title')}
        </h2>
        <p id={descriptionId} className="pdf-description">
          {t('pdf.description')}
        </p>
        <form className="pdf-form" onSubmit={submit}>
          <label className="pdf-row">
            <span>{t('pdf.paper')}</span>
            <select
              value={draft.paper}
              disabled={busy}
              onChange={(event) => setField('paper', event.target.value === 'A3' ? 'A3' : 'A4')}
            >
              <option value="A4">A4</option>
              <option value="A3">A3</option>
            </select>
          </label>
          <label className="pdf-check">
            <input
              type="checkbox"
              checked={draft.frame}
              disabled={busy}
              onChange={(event) => setField('frame', event.target.checked)}
            />
            <span>{t('pdf.frame')}</span>
          </label>
          {draft.frame && (
            <fieldset className="pdf-title-block" disabled={busy}>
              <legend>{t('pdf.titleBlock')}</legend>
              {textField('title')}
              {textField('designation')}
              {textField('author')}
              {textField('reviewer')}
              {textField('organization')}
            </fieldset>
          )}
          {invalid && <p className="export-hint pdf-hint">{t('export.invalid')}</p>}
          {error !== null && (
            <p className="export-error pdf-error" role="alert">
              {error}
            </p>
          )}
          {busy && (
            <p className="export-status pdf-status" role="status">
              {t('pdf.preparing')}
            </p>
          )}
          <div className="pdf-actions">
            <button type="button" disabled={busy} onClick={onClose}>
              {t('pdf.cancel')}
            </button>
            <button type="submit" className="pdf-submit" disabled={busy || invalid}>
              {t('pdf.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
