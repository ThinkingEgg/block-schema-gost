import type { MouseEvent } from 'react';
import { t, useI18n, type MessageKey } from '../i18n';
import type { FileController, FileSession } from '../files/FileController';
import { PALETTE, type PaletteEntry } from '../model/edit';
import type { EditorState, EditorStore } from '../store/EditorStore';
import { ExamplesMenu } from './ExamplesMenu';
import { ExportMenu } from './ExportMenu';
import { ImportButton } from './ImportButton';
import { SettingsMenu } from './SettingsMenu';

interface ToolbarProps {
  state: EditorState;
  store: EditorStore;
  controller: FileController;
  session: FileSession;
  onInsert: (entry: PaletteEntry, inside: boolean) => void;
}

const PALETTE_LABELS: Record<PaletteEntry['kind'], MessageKey> = {
  process: 'block.process',
  input: 'block.input',
  output: 'block.output',
  call: 'block.call',
  if: 'block.if',
  for: 'block.for',
  while: 'block.while',
  'do-while': 'block.do-while',
  switch: 'block.switch',
  break: 'block.break',
  continue: 'block.continue',
  return: 'block.return',
};

/** Панель инструментов: файл, отмена и повтор, палитра вставки, настройки документа. */
export function Toolbar({ state, store, controller, session, onInsert }: ToolbarProps) {
  useI18n();
  const { file } = state;
  const hasSelection = state.selection !== null;
  return (
    <header className="toolbar" aria-label={t('toolbar.label')}>
      <div className="toolbar-group">
        <button type="button" onClick={() => void controller.newDocument()}>
          {t('file.new')}
        </button>
        <ExamplesMenu onSelect={(example) => void controller.loadExample(example)} />
        <button type="button" onClick={() => void controller.open()}>
          {t('file.open')}
        </button>
        <button type="button" onClick={() => void controller.save()}>
          {t('file.save')}
        </button>
        <button type="button" onClick={() => void controller.saveAs()}>
          {t('file.saveAs')}
        </button>
        <ImportButton controller={controller} />
      </div>
      <div className="toolbar-group">
        <button
          type="button"
          onClick={() => store.undo()}
          disabled={!state.canUndo}
          title={t('edit.undo')}
          aria-label={t('edit.undo')}
        >
          ↶
        </button>
        <button
          type="button"
          onClick={() => store.redo()}
          disabled={!state.canRedo}
          title={t('edit.redo')}
          aria-label={t('edit.redo')}
        >
          ↷
        </button>
      </div>
      <div className="toolbar-group palette" role="group" aria-label={t('palette.label')}>
        {PALETTE.map((entry) => (
          <button
            key={entry.kind}
            type="button"
            className="palette-button"
            title={`${t(PALETTE_LABELS[entry.kind])} (${entry.key})${hasSelection ? ` — ${t('palette.inside')}` : ''}`}
            onClick={(event: MouseEvent<HTMLButtonElement>) => onInsert(entry, event.shiftKey)}
          >
            {t(PALETTE_LABELS[entry.kind])}
          </button>
        ))}
      </div>
      <div className="file-status" title={file.dirty ? t('file.dirty') : undefined}>
        {file.dirty ? t('app.dirtyMark') : ''}
        {file.name}
      </div>
      <div className="toolbar-spacer" />
      {!session.supportsWatch && <span className="toolbar-hint">{t('file.watchHint')}</span>}
      <div className="toolbar-actions">
        <ExportMenu state={state} store={store} />
        <SettingsMenu store={store} state={state} />
      </div>
    </header>
  );
}
