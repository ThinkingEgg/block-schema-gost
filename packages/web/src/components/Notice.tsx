import { useEffect } from 'react';
import { t, useI18n } from '../i18n';
import type { Notice as NoticeState } from '../store/EditorStore';

/** Информационные уведомления скрываются сами; ошибки остаются до закрытия. */
const INFO_LIFETIME_MS = 5000;

interface NoticeProps {
  notice: NoticeState;
  onClose: () => void;
}

export function Notice({ notice, onClose }: NoticeProps) {
  useI18n();
  useEffect(() => {
    if (notice.kind !== 'info') return undefined;
    const timer = setTimeout(onClose, INFO_LIFETIME_MS);
    return () => clearTimeout(timer);
  }, [notice, onClose]);

  return (
    <div className={`notice notice-${notice.kind}`} role="status">
      <span className="notice-text">{notice.text}</span>
      <button
        type="button"
        className="notice-close"
        onClick={onClose}
        aria-label={t('notice.close')}
        title={t('notice.close')}
      >
        ×
      </button>
    </div>
  );
}
