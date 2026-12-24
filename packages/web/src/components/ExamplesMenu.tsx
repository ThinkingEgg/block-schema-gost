import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { EXAMPLES, type Example } from '../examples/examples';
import { t, useI18n } from '../i18n';
import './ExamplesMenu.css';

export interface ExamplesMenuProps {
  onSelect: (example: Example) => void;
}

/**
 * Компактное меню примеров рядом с «Новый». Доступность как у меню:
 * стрелки/Home/End водят фокус, Esc и клик вне закрывают, выбор возвращает фокус на кнопку.
 */
export function ExamplesMenu({ onSelect }: ExamplesMenuProps) {
  useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(false);
  const menuId = useId();

  openRef.current = open;

  const closeMenu = (restoreFocus: boolean): void => {
    openRef.current = false;
    setOpen(false);
    if (restoreFocus) toggleRef.current?.focus();
  };

  /**
   * Клавиатура меню: слушатель ставится в layout-эффекте (раньше глобальных горячих клавиш App),
   * чтобы открытое меню не запускало команды редактора.
   */
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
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

  /** При открытии фокус — на первом пункте меню. */
  useEffect(() => {
    if (!open) return;
    const first = panelRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)',
    );
    first?.focus();
  }, [open]);

  const toggleMenu = (): void => {
    if (open) {
      closeMenu(false);
      return;
    }
    openRef.current = true;
    setOpen(true);
  };

  const selectExample = (example: Example): void => {
    closeMenu(true);
    onSelect(example);
  };

  return (
    // settings-menu — общий для shortcuts.ts признак «фокус внутри меню».
    <div className="examples-menu settings-menu" ref={rootRef}>
      <button
        ref={toggleRef}
        type="button"
        className="examples-toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={t('examples.menuLabel')}
        onClick={toggleMenu}
      >
        {t('examples.menu')}
        <span className="examples-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div
          ref={panelRef}
          id={menuId}
          className="examples-panel"
          role="menu"
          aria-label={t('examples.menuLabel')}
        >
          {EXAMPLES.map((example) => (
            <button
              key={example.id}
              type="button"
              role="menuitem"
              className="examples-item"
              title={t(example.titleKey)}
              onClick={() => selectExample(example)}
            >
              {t(example.titleKey)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
