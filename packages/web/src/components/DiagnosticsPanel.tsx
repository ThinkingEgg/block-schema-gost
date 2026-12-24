import { useState, type ReactNode } from 'react';
import type { Diagnostic } from '@gost/core';
import { t, useI18n } from '../i18n';
import type { RenderedScheme } from '../store/derive';

interface DiagnosticsPanelProps {
  textDiagnostics: Diagnostic[];
  rendered: RenderedScheme;
  onReveal: (diagnostic: Diagnostic) => void;
  /** Клик по предупреждению раскладки выделяет блок (раздел 11). */
  onSelectBlock: (blockId: string) => void;
}

function positionOf(diagnostic: Diagnostic): string {
  if (diagnostic.line === undefined) return t('diag.noPosition');
  return `${diagnostic.line}:${diagnostic.column ?? 1}`;
}

/** Нижняя панель диагностики: ошибки текста, предупреждения раскладки, внутренние ошибки (только в разработке). */
export function DiagnosticsPanel({
  textDiagnostics,
  rendered,
  onReveal,
  onSelectBlock,
}: DiagnosticsPanelProps) {
  useI18n();
  const [open, setOpen] = useState(true);
  const textErrors = textDiagnostics.filter((d) => d.severity === 'error');
  const layoutWarnings = rendered.layout.diagnostics;
  const internal = rendered.internalErrors;
  const errorCount = textErrors.length + internal.length;
  const warningCount = layoutWarnings.length + textDiagnostics.length - textErrors.length;
  const total = textDiagnostics.length + layoutWarnings.length + internal.length;

  return (
    <section
      className={open ? 'diagnostics' : 'diagnostics diagnostics-collapsed'}
      aria-label={t('diag.title')}
    >
      <button
        type="button"
        className="diagnostics-head"
        aria-expanded={open}
        title={t('diag.toggle')}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="diagnostics-title">{t('diag.title')}</span>
        <span className="diagnostics-summary">
          {t('diag.summary', { errors: errorCount, warnings: warningCount })}
        </span>
      </button>
      {open && (
        <div className="diagnostics-body">
          {total === 0 && <p className="diagnostics-empty">{t('diag.none')}</p>}
          {textDiagnostics.length > 0 && (
            <DiagnosticGroup title={t('diag.textErrors')}>
              {textDiagnostics.map((diagnostic, index) => (
                <li key={`text-${index}`} className={`diag-${diagnostic.severity}`}>
                  <button
                    type="button"
                    className="diag-position"
                    disabled={diagnostic.line === undefined}
                    onClick={() => onReveal(diagnostic)}
                  >
                    {positionOf(diagnostic)}
                  </button>
                  <span> — {diagnostic.message}</span>
                </li>
              ))}
            </DiagnosticGroup>
          )}
          {layoutWarnings.length > 0 && (
            <DiagnosticGroup title={t('diag.layoutWarnings')}>
              {layoutWarnings.map((diagnostic, index) => (
                <li key={`layout-${index}`} className={`diag-${diagnostic.severity}`}>
                  <button
                    type="button"
                    className="diag-position"
                    disabled={diagnostic.blockId === undefined}
                    onClick={() => {
                      if (diagnostic.blockId !== undefined) onSelectBlock(diagnostic.blockId);
                    }}
                  >
                    {diagnostic.code}
                  </button>
                  <span> — {diagnostic.message}</span>
                </li>
              ))}
            </DiagnosticGroup>
          )}
          {internal.length > 0 && (
            <DiagnosticGroup title={t('diag.internal')}>
              {internal.map((diagnostic, index) => (
                <li key={`internal-${index}`} className="diag-error">
                  <span className="diag-code">{diagnostic.code}</span>
                  <span> — {diagnostic.message}</span>
                </li>
              ))}
            </DiagnosticGroup>
          )}
        </div>
      )}
    </section>
  );
}

function DiagnosticGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="diagnostic-group">
      <h3>{title}</h3>
      <ul>{children}</ul>
    </div>
  );
}
