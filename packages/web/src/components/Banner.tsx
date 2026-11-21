import type { ReactNode } from 'react';

interface BannerProps {
  tone: 'error' | 'warning';
  children: ReactNode;
  actions?: ReactNode;
}

/** Полоса над холстом: ошибки текста и внешнее изменение файла. */
export function Banner({ tone, children, actions }: BannerProps) {
  return (
    <div className={`banner banner-${tone}`} role="alert">
      <span className="banner-text">{children}</span>
      {actions !== undefined && <span className="banner-actions">{actions}</span>}
    </div>
  );
}
