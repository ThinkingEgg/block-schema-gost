import type {
  Block,
  Diagnostic,
  DocumentSettings,
  GostDocument,
  Scheme,
  SlotRef,
  SwitchCase,
} from '../model/types';

/** Новый блок для операции insert: тела создаются пустыми. */
export type NewBlock =
  | { kind: 'process' | 'input' | 'output' | 'call'; text: string }
  | { kind: 'if'; cond: string; withElse?: boolean }
  | { kind: 'for'; header: string }
  | { kind: 'while' | 'do-while'; cond: string }
  | { kind: 'switch'; expr: string; cases: string[]; withDefault?: boolean }
  | { kind: 'break' }
  | { kind: 'continue' }
  | { kind: 'return'; text?: string };

export type AttrName = 'comment' | 'pageBreak' | 'invert' | 'fallthrough' | 'startText' | 'endText';

export type EditOp =
  | { op: 'insert'; at: SlotRef; block: NewBlock }
  | { op: 'delete'; id: string } // блок или вариант switch
  | { op: 'move'; id: string; to: SlotRef } // блок
  | { op: 'setText'; id: string; text: string } // главный текст узла
  | { op: 'setAttr'; id: string; attr: AttrName; value: string | boolean | null }
  | { op: 'setElse'; id: string; present: boolean } // if
  | { op: 'setDefault'; id: string; present: boolean } // switch
  | { op: 'insertCase'; switchId: string; index: number; value: string }
  | {
      op: 'setSetting';
      key: keyof DocumentSettings;
      value: DocumentSettings[keyof DocumentSettings];
    }
  | { op: 'setTitle'; title: string | null }
  | { op: 'insertScheme'; index: number; kind: 'algorithm' | 'function'; name: string }
  | { op: 'deleteScheme'; id: string };

export type EditResult =
  | { ok: true; doc: GostDocument; newIds: string[] } // newIds — id созданных узлов в порядке обхода
  | { ok: false; diagnostics: Diagnostic[] }; // документ не меняется

/** Любой узел дерева: схема, блок или вариант switch. */
export type TreeNode = Scheme | Block | SwitchCase;

export interface NodeInfo {
  kind: 'scheme' | 'block' | 'case';
  schemeId: string;
  node: TreeNode;
  parent?: SlotRef; // только у блока: его место в контейнере
  switchId?: string; // только у варианта
}

export type EditErrorCode =
  | 'EDIT-NOT-FOUND'
  | 'EDIT-BAD-SLOT'
  | 'EDIT-WRONG-KIND'
  | 'EDIT-MOVE-INTO-SELF'
  | 'EDIT-LAST-CASE'
  | 'EDIT-LAST-SCHEME';

/** Ошибка операции. Внутренний тип: applyEdit превращает его в диагностику. */
export class EditError extends Error {
  readonly diagnostic: Diagnostic;

  constructor(code: EditErrorCode, message: string, blockId?: string) {
    super(message);
    this.name = 'EditError';
    this.diagnostic =
      blockId === undefined
        ? { severity: 'error', code, message }
        : { severity: 'error', code, message, blockId };
  }
}
