import type { GostDocument } from '@gost/core';
import { t, useI18n } from '../i18n';

interface SchemeTabsProps {
  doc: GostDocument;
  activeSchemeId: string;
  onSelect: (schemeId: string) => void;
}

/** Вкладки схем документа. */
export function SchemeTabs({ doc, activeSchemeId, onSelect }: SchemeTabsProps) {
  useI18n();
  return (
    <div className="scheme-tabs" role="tablist" aria-label={t('canvas.schemes')}>
      {doc.schemes.map((scheme) => {
        const active = scheme.id === activeSchemeId;
        return (
          <button
            key={scheme.id}
            type="button"
            role="tab"
            aria-selected={active}
            className={active ? 'scheme-tab scheme-tab-active' : 'scheme-tab'}
            onClick={() => onSelect(scheme.id)}
          >
            {scheme.name}
          </button>
        );
      })}
    </div>
  );
}
