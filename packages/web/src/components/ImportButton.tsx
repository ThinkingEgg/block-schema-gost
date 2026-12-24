import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FileController } from '../files/FileController';
import { t, useI18n } from '../i18n';
import { focusableIn, ImportDialog } from './ImportDialog';
import './ImportDialog.css';

export interface ImportButtonProps {
  controller: FileController;
}

/**
 * Компактная кнопка «Импорт» и модальный диалог импорта. Клавиатурный слушатель ставится один
 * раз в layout-эффекте (раньше глобальных горячих клавиш), чтобы Esc/Tab и буквы палитры не
 * срабатывали как команды редактора, пока диалог открыт.
 */
export function ImportButton({ controller }: ImportButtonProps) {
  useI18n();
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const dialogId = useId();

  openRef.current = open;

  const closeDialog = useCallback((): void => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!openRef.current) return;
      const dialog = dialogRef.current;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setOpen(false);
        buttonRef.current?.focus();
        return;
      }
      if (event.key === 'Tab') {
        event.stopImmediatePropagation();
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
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      const inside = dialog !== null && target instanceof Node && dialog.contains(target);
      const typing =
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement;
      if (inside && typing) return;
      if (event.key === 'Enter' || event.key === ' ') return;
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="import-toggle"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        title={t('import.buttonTitle')}
        onClick={() => {
          if (open) closeDialog();
          else setOpen(true);
        }}
      >
        {t('import.button')}
      </button>
      {open && (
        <ImportDialog
          id={dialogId}
          controller={controller}
          dialogRef={dialogRef}
          onClose={closeDialog}
        />
      )}
    </>
  );
}
