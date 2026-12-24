import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Banner } from './components/Banner';
import { Canvas } from './components/Canvas';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { Notice } from './components/Notice';
import { PropertiesPanel } from './components/PropertiesPanel';
import { SchemeTabs } from './components/SchemeTabs';
import { TextEditor, type TextEditorHandle } from './components/TextEditor';
import { Toolbar } from './components/Toolbar';
import { cancelDragSession } from './interaction/dragSession';
import type { FileController } from './files/FileController';
import { useFileSession } from './files/useFileSession';
import { initLanguage, t, useI18n } from './i18n';
import { installShortcuts } from './keyboard/shortcuts';
import { focusesAfterInsert, paletteEntryFor, type PaletteEntry } from './model/edit';
import { deleteSelected, insertBlock, moveSelected, selectStep } from './model/actions';
import { renderScheme } from './store/derive';
import type { EditorStore } from './store/EditorStore';
import { useEditor } from './store/useEditor';
import { FocusBus } from './ui/focusBus';
import { readPref, writePref } from './ui/prefs';

const LEFT_PANE_KEY = 'leftWidth';
const LEFT_PANE_SHARE = 0.45;
const MIN_PANE_PX = 220;
const MIN_CANVAS_PX = 320;
const SPLITTER_PX = 6;

function clampLeftWidth(width: number, containerWidth: number): number {
  const max = Math.max(MIN_PANE_PX, containerWidth - MIN_CANVAS_PX - SPLITTER_PX);
  return Math.round(Math.min(Math.max(width, MIN_PANE_PX), max));
}

function initialLeftWidth(): number {
  const stored = Number(readPref(LEFT_PANE_KEY));
  const width =
    Number.isFinite(stored) && stored > 0 ? stored : window.innerWidth * LEFT_PANE_SHARE;
  return clampLeftWidth(width, window.innerWidth);
}

export interface AppProps {
  store: EditorStore;
  controller: FileController;
}

/** Корень приложения: панель инструментов, текст слева, схема справа, диагностика внизу. */
export function App({ store, controller }: AppProps) {
  const state = useEditor(store);
  const session = useFileSession(controller);
  const language = useI18n();
  const editorRef = useRef<TextEditorHandle>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const [focusBus] = useState(() => new FocusBus());
  const [leftWidth, setLeftWidth] = useState(initialLeftWidth);

  const rendered = useMemo(
    () => renderScheme(state.doc, state.activeSchemeId),
    [state.doc, state.activeSchemeId],
  );
  const hasTextErrors = state.textDiagnostics.some((diagnostic) => diagnostic.severity === 'error');
  const clearNotice = useCallback(() => store.clearNotice(), [store]);

  /** Вставка палитрой или клавишей; фокус — в главное поле нового блока (раздел 7.2). */
  const insertFromPalette = useCallback(
    (entry: PaletteEntry, inside: boolean) => {
      const result = insertBlock(store, entry, inside);
      if (result.ok && focusesAfterInsert(entry.kind)) focusBus.request();
    },
    [store, focusBus],
  );

  useEffect(
    () =>
      installShortcuts(window, {
        new: () => void controller.newDocument(),
        open: () => void controller.open(),
        save: () => void controller.save(),
        saveAs: () => void controller.saveAs(),
        undo: () => store.undo(),
        redo: () => store.redo(),
        selectPrev: () => selectStep(store, -1),
        selectNext: () => selectStep(store, 1),
        focusProperties: () => {
          if (store.getState().selection !== null) focusBus.request();
        },
        escape: () => {
          if (!cancelDragSession()) store.select(null);
        },
        delete: () => void deleteSelected(store),
        moveUp: () => void moveSelected(store, -1),
        moveDown: () => void moveSelected(store, 1),
        palette: (key, inside) => {
          const entry = paletteEntryFor(key);
          if (entry !== undefined) insertFromPalette(entry, inside);
        },
      }),
    [store, controller, focusBus, insertFromPalette],
  );

  useEffect(() => {
    initLanguage();
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t('app.title', {
      dirty: state.file.dirty ? t('app.dirtyMark') : '',
      name: state.file.name,
    });
  }, [language, state.file.dirty, state.file.name]);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const workspace = workspaceRef.current;
    if (workspace === null) return;
    event.preventDefault();
    let latest = leftWidth;
    const onMove = (moveEvent: PointerEvent): void => {
      const rect = workspace.getBoundingClientRect();
      latest = clampLeftWidth(moveEvent.clientX - rect.left - SPLITTER_PX / 2, rect.width);
      setLeftWidth(latest);
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      writePref(LEFT_PANE_KEY, String(latest));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="app">
      <Toolbar
        state={state}
        store={store}
        controller={controller}
        session={session}
        onInsert={insertFromPalette}
      />
      <main
        className="workspace"
        ref={workspaceRef}
        style={{
          gridTemplateColumns: `min(${leftWidth}px, max(45%, 100% - ${MIN_CANVAS_PX + SPLITTER_PX}px)) ${SPLITTER_PX}px minmax(0, 1fr)`,
        }}
      >
        <section className="pane pane-text" aria-label={t('text.label')}>
          <TextEditor ref={editorRef} store={store} />
        </section>
        <div
          className="splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('splitter.label')}
          onPointerDown={startResize}
        />
        <section className="pane pane-canvas" aria-label={t('canvas.label')}>
          <SchemeTabs
            doc={state.doc}
            activeSchemeId={state.activeSchemeId}
            onSelect={(schemeId) => store.setActiveScheme(schemeId)}
          />
          {hasTextErrors && <Banner tone="error">{t('banner.textErrors')}</Banner>}
          {session.externalChange && state.file.dirty && (
            <Banner
              tone="warning"
              actions={
                <>
                  <button type="button" onClick={() => void controller.reloadFromDisk()}>
                    {t('banner.reload')}
                  </button>
                  <button type="button" onClick={() => controller.keepMine()}>
                    {t('banner.keep')}
                  </button>
                </>
              }
            >
              {t('banner.external')}
            </Banner>
          )}
          <div className="canvas-area">
            <Canvas
              store={store}
              doc={state.doc}
              rendered={rendered}
              selection={state.selection}
              onActivate={(id) => {
                store.select(id);
                focusBus.request();
              }}
            />
            {state.selection !== null && (
              <PropertiesPanel
                store={store}
                doc={state.doc}
                selection={state.selection}
                focusBus={focusBus}
              />
            )}
            {state.notice !== null && <Notice notice={state.notice} onClose={clearNotice} />}
          </div>
        </section>
      </main>
      <DiagnosticsPanel
        textDiagnostics={state.textDiagnostics}
        rendered={rendered}
        onReveal={(diagnostic) => {
          if (diagnostic.line !== undefined)
            editorRef.current?.reveal(diagnostic.line, diagnostic.column ?? 1);
        }}
        onSelectBlock={(id) => store.select(id)}
      />
    </div>
  );
}
