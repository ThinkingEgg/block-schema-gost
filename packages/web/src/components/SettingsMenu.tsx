import { useEffect, useRef, useState } from 'react';
import type { DocumentSettings } from '@gost/core';
import { setLanguage, t, useI18n, type MessageKey } from '../i18n';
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
  const language = useI18n();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [titleDraft, setTitleDraft] = useState(title ?? '');
  const titleRef = useRef<string | null | undefined>(title);
  const draftRef = useRef(title ?? '');

  const updateTitleDraft = (value: string): void => {
    draftRef.current = value;
    setTitleDraft(value);
  };

  const commitTitle = (): void => {
    const next = draftRef.current.trim() === '' ? null : draftRef.current;
    if ((titleRef.current ?? null) === next) return;
    const result = store.edit({ op: 'setTitle', title: next });
    if (result.ok) titleRef.current = next;
  };

  /** Закрытие по клику вне меню и по Esc (раздел 10). */
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: PointerEvent): void => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) {
        commitTitle();
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        updateTitleDraft(titleRef.current ?? '');
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    titleRef.current = title;
    draftRef.current = title ?? '';
    setTitleDraft(title ?? '');
  }, [title]);

  const setSetting = <K extends keyof DocumentSettings>(
    key: K,
    value: DocumentSettings[K],
  ): void => {
    store.edit({ op: 'setSetting', key, value });
  };

  return (
    <div className="settings-menu" ref={menuRef}>
      <button
        type="button"
        className="settings-toggle"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            commitTitle();
            setOpen(false);
          } else {
            setOpen(true);
          }
        }}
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
          <SelectRow
            label="settings.uiLanguage"
            value={language}
            options={[
              { value: 'ru', label: t('settings.uiLanguage.ru') },
              { value: 'en', label: t('settings.uiLanguage.en') },
            ]}
            onChange={(value) => setLanguage(value === 'en' ? 'en' : 'ru')}
          />
          <label className="settings-row">
            <span>{t('settings.title')}</span>
            <input
              type="text"
              value={titleDraft}
              placeholder={t('settings.titlePlaceholder')}
              onChange={(event) => updateTitleDraft(event.target.value)}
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
