import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  findNode,
  type Block,
  type EditOp,
  type GostDocument,
  type Scheme,
  type SwitchCase,
} from '@gost/core';
import { t, useI18n, type MessageKey } from '../i18n';
import type { FocusBus } from '../ui/focusBus';
import { commentAllowed } from '../model/edit';
import { moveSelected, deleteSelected } from '../model/actions';
import type { EditorStore } from '../store/EditorStore';

/** Выполняет операцию; true, если она применена (при отказе notice уже показан хранилищем). */
function apply(store: EditorStore, op: EditOp): boolean {
  return store.edit(op).ok;
}

interface TextRowProps {
  label: MessageKey;
  value: string;
  multiline?: boolean;
  inputRef?: RefObject<HTMLInputElement | HTMLTextAreaElement>;
  onCommit: (text: string) => boolean;
}

/**
 * Текстовое поле панели: Enter (в многострочном — Ctrl+Enter) и потеря фокуса применяют значение,
 * Esc откатывает (раздел 7.1). Отказ операции тоже возвращает значение модели.
 */
function TextRow({ label, value, multiline = false, inputRef, onCommit }: TextRowProps) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const valueRef = useRef(value);

  useEffect(() => {
    valueRef.current = value;
    draftRef.current = value;
    setDraft(value);
  }, [value]);

  const commit = (): void => {
    const next = draftRef.current;
    if (next === valueRef.current) return;
    if (!onCommit(next)) {
      draftRef.current = valueRef.current;
      setDraft(valueRef.current);
    }
  };

  const revert = (element: HTMLElement): void => {
    draftRef.current = valueRef.current;
    setDraft(valueRef.current);
    element.blur();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      revert(event.currentTarget);
      return;
    }
    if (event.key !== 'Enter') return;
    if (multiline ? !event.ctrlKey : event.shiftKey) return;
    event.preventDefault();
    commit();
  };

  const common = {
    value: draft,
    onChange: (event: { target: { value: string } }) => {
      draftRef.current = event.target.value;
      setDraft(event.target.value);
    },
    onBlur: commit,
    onKeyDown,
  };

  return (
    <label className="props-row">
      <span className="props-label">{t(label)}</span>
      {multiline ? (
        <textarea
          ref={inputRef as RefObject<HTMLTextAreaElement>}
          rows={3}
          spellCheck={false}
          {...common}
        />
      ) : (
        <input
          ref={inputRef as RefObject<HTMLInputElement>}
          type="text"
          spellCheck={false}
          {...common}
        />
      )}
    </label>
  );
}

interface CheckRowProps {
  label: MessageKey;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function CheckRow({ label, checked, onChange }: CheckRowProps) {
  return (
    <label className="props-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{t(label)}</span>
    </label>
  );
}

interface BodyProps {
  store: EditorStore;
  doc: GostDocument;
  selection: string;
  mainRef: RefObject<HTMLInputElement | HTMLTextAreaElement>;
}

function SchemeFields({
  store,
  scheme,
  mainRef,
}: {
  store: EditorStore;
  scheme: Scheme;
  mainRef: BodyProps['mainRef'];
}) {
  return (
    <>
      <TextRow
        label="props.name"
        value={scheme.name}
        inputRef={mainRef}
        onCommit={(text) => apply(store, { op: 'setText', id: scheme.id, text })}
      />
      <TextRow
        label="props.startText"
        value={scheme.startText ?? ''}
        onCommit={(text) =>
          apply(store, {
            op: 'setAttr',
            id: scheme.id,
            attr: 'startText',
            value: text === '' ? null : text,
          })
        }
      />
      <TextRow
        label="props.endText"
        value={scheme.endText ?? ''}
        onCommit={(text) =>
          apply(store, {
            op: 'setAttr',
            id: scheme.id,
            attr: 'endText',
            value: text === '' ? null : text,
          })
        }
      />
      <div className="props-buttons">
        <button type="button" onClick={() => apply(store, { op: 'deleteScheme', id: scheme.id })}>
          {t('props.deleteScheme')}
        </button>
      </div>
    </>
  );
}

function VariantFields({ store, variant }: { store: EditorStore; variant: SwitchCase }) {
  return (
    <div className="props-variant">
      <TextRow
        label="props.variantValue"
        value={variant.value}
        onCommit={(text) => apply(store, { op: 'setText', id: variant.id, text })}
      />
      <CheckRow
        label="props.fallthrough"
        checked={variant.fallthrough === true}
        onChange={(checked) =>
          apply(store, { op: 'setAttr', id: variant.id, attr: 'fallthrough', value: checked })
        }
      />
      <button type="button" onClick={() => apply(store, { op: 'delete', id: variant.id })}>
        {t('props.removeVariant')}
      </button>
    </div>
  );
}

/** Панель свойств выделенного узла (раздел 7.1). Монтируется заново при смене выделения. */
function Fields({ store, doc, selection, mainRef }: BodyProps) {
  const info = findNode(doc, selection);
  if (info === undefined) return null;
  const { settings } = doc;

  if (info.kind === 'scheme') {
    return <SchemeFields store={store} scheme={info.node as Scheme} mainRef={mainRef} />;
  }

  if (info.kind === 'case') {
    const variant = info.node as SwitchCase;
    return <VariantFields store={store} variant={variant} />;
  }

  const block = info.node as Block;
  const id = block.id;
  let main: ReactNode = null;
  switch (block.kind) {
    case 'process':
    case 'input':
    case 'output':
    case 'call':
      main = (
        <TextRow
          label="props.text"
          value={block.text}
          multiline
          inputRef={mainRef}
          onCommit={(text) => apply(store, { op: 'setText', id, text })}
        />
      );
      break;
    case 'return':
      main = (
        <TextRow
          label="props.returnValue"
          value={block.text ?? ''}
          inputRef={mainRef}
          onCommit={(text) => apply(store, { op: 'setText', id, text })}
        />
      );
      break;
    case 'if':
    case 'while':
    case 'do-while':
      main = (
        <TextRow
          label="props.cond"
          value={block.cond}
          inputRef={mainRef}
          onCommit={(text) => apply(store, { op: 'setText', id, text })}
        />
      );
      break;
    case 'for':
      main = (
        <TextRow
          label="props.header"
          value={block.header}
          inputRef={mainRef}
          onCommit={(text) => apply(store, { op: 'setText', id, text })}
        />
      );
      break;
    case 'switch':
      main = (
        <TextRow
          label="props.expr"
          value={block.expr}
          inputRef={mainRef}
          onCommit={(text) => apply(store, { op: 'setText', id, text })}
        />
      );
      break;
    default:
      break;
  }

  return (
    <>
      {main}
      {commentAllowed(block, settings) && (
        <TextRow
          label="props.comment"
          value={block.comment ?? ''}
          onCommit={(text) =>
            apply(store, { op: 'setAttr', id, attr: 'comment', value: text === '' ? null : text })
          }
        />
      )}
      <CheckRow
        label="props.pageBreak"
        checked={block.pageBreak === true}
        onChange={(checked) =>
          apply(store, { op: 'setAttr', id, attr: 'pageBreak', value: checked })
        }
      />
      {block.kind === 'if' && (
        <>
          <CheckRow
            label="props.hasElse"
            checked={block.else !== undefined}
            onChange={(present) => apply(store, { op: 'setElse', id, present })}
          />
          <CheckRow
            label="props.invert"
            checked={block.invert === true}
            onChange={(checked) =>
              apply(store, { op: 'setAttr', id, attr: 'invert', value: checked })
            }
          />
        </>
      )}
      {block.kind === 'switch' && (
        <>
          <CheckRow
            label="props.hasElse"
            checked={block.default !== undefined}
            onChange={(present) => apply(store, { op: 'setDefault', id, present })}
          />
          <div className="props-group">
            <span className="props-label">{t('props.variants')}</span>
            {block.cases.map((variant) => (
              <VariantFields key={variant.id} store={store} variant={variant} />
            ))}
            <button
              type="button"
              onClick={() =>
                apply(store, {
                  op: 'insertCase',
                  switchId: id,
                  index: block.cases.length,
                  value: String(block.cases.length + 1),
                })
              }
            >
              {t('props.addVariant')}
            </button>
          </div>
        </>
      )}
      <div className="props-buttons">
        <button type="button" onClick={() => deleteSelected(store, selection)}>
          {t('props.delete')}
        </button>
        <button type="button" onClick={() => moveSelected(store, -1, selection)}>
          {t('props.moveUp')}
        </button>
        <button type="button" onClick={() => moveSelected(store, 1, selection)}>
          {t('props.moveDown')}
        </button>
      </div>
    </>
  );
}

interface PropertiesPanelProps {
  store: EditorStore;
  doc: GostDocument;
  selection: string;
  focusBus: FocusBus;
}

/** Панель свойств справа поверх холста; видна, когда что-то выделено. */
export function PropertiesPanel({ store, doc, selection, focusBus }: PropertiesPanelProps) {
  useI18n();
  const mainRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => focusBus.attach(() => setTick((value) => value + 1)), [focusBus]);

  useEffect(() => {
    if (!focusBus.take()) return;
    const element = mainRef.current;
    if (element === null) return;
    element.focus();
    element.select();
  }, [focusBus, tick, selection]);

  if (findNode(doc, selection) === undefined) return null;
  return (
    <aside className="properties" aria-label={t('props.title')}>
      <div className="properties-title">{t('props.title')}</div>
      <Fields key={selection} store={store} doc={doc} selection={selection} mainRef={mainRef} />
    </aside>
  );
}
