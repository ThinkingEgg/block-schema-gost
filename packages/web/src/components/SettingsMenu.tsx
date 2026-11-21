import { useEffect, useRef, useState } from 'react';
import type { DocumentSettings } from '@gost/core';
import { t, type MessageKey } from '../i18n';
import type { EditorState, EditorStore } from '../store/EditorStore';

interface SettingsMenuProps {
  state: EditorState;
  store: EditorStore;
}

interface SelectOption {
  value: string;
  label: string;
}

interface SelectRowProps {
  label: MessageKey;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}

function SelectRow({ label, value, options, onChange }: SelectRowProps) {
  return (
    <label className="settings-row">
      <span>{t(label)}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Выпадающее меню «Настройки»: каждое изменение — операция редактирования документа. */
export function SettingsMenu({ state, store }: SettingsMenuProps) {
  const { settings, title } = state.doc;
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [titleDraft, setTitleDraft] = useState(title ?? '');

  /** Закрытие по клику вне меню и по Esc (раздел 10). */
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: PointerEvent): void => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node))
        setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    setTitleDraft(title ?? '');
  }, [title]);

  const setSetting = <K extends keyof DocumentSettings>(
    key: K,
    value: DocumentSettings[K],
  ): void => {
    store.edit({ op: 'setSetting', key, value });
  };

  const commitTitle = (): void => {
    const next = titleDraft.trim() === '' ? null : titleDraft;
    if ((title ?? null) === next) return;
    store.edit({ op: 'setTitle', title: next });
  };

  return (
    <div className="settings-menu" ref={menuRef}>
      <button
        type="button"
        className="settings-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {t('settings.menu')}
      </button>
      {open && (
        <div className="settings-panel">
          <SelectRow
            label="settings.notation"
            value={settings.notation}
            options={[
              { value: 'math', label: t('settings.notation.math') },
              { value: 'code', label: t('settings.notation.code') },
            ]}
            onChange={(value) => setSetting('notation', value === 'code' ? 'code' : 'math')}
          />
          <SelectRow
            label="settings.loops"
            value={settings.loops}
            options={[
              { value: 'classic', label: t('settings.loops.classic') },
              { value: 'loop-limit', label: t('settings.loops.loopLimit') },
            ]}
            onChange={(value) =>
              setSetting('loops', value === 'loop-limit' ? 'loop-limit' : 'classic')
            }
          />
          <SelectRow
            label="settings.returnStyle"
            value={settings.returnStyle}
            options={[
              { value: 'line', label: t('settings.returnStyle.line') },
              { value: 'terminator', label: t('settings.returnStyle.terminator') },
            ]}
            onChange={(value) =>
              setSetting('returnStyle', value === 'terminator' ? 'terminator' : 'line')
            }
          />
          <SelectRow
            label="settings.size"
            value={String(settings.size)}
            options={[
              { value: 'auto', label: t('settings.size.auto') },
              { value: '10', label: '10' },
              { value: '15', label: '15' },
              { value: '20', label: '20' },
            ]}
            onChange={(value) =>
              setSetting('size', value === 'auto' ? 'auto' : (Number(value) as 10 | 15 | 20))
            }
          />
          <SelectRow
            label="settings.language"
            value={settings.language}
            options={[
              { value: 'ru', label: t('settings.language.ru') },
              { value: 'en', label: t('settings.language.en') },
            ]}
            onChange={(value) => setSetting('language', value === 'en' ? 'en' : 'ru')}
          />
          <label className="settings-row">
            <span>{t('settings.title')}</span>
            <input
              type="text"
              value={titleDraft}
              placeholder={t('settings.titlePlaceholder')}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={commitTitle}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
            />
          </label>
        </div>
      )}
    </div>
  );
}
