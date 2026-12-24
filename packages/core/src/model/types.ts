export type Lang = 'ru' | 'en';

export interface DocumentSettings {
  notation: 'math' | 'code'; // отображение текста в символах
  /** @deprecated Для совместимости с прежними .gost и JSON; форма определяется видом цикла. */
  loops: 'classic' | 'loop-limit';
  returnStyle: 'line' | 'terminator'; // ранний return: линия к «Концу» или отдельный терминатор
  size: 'auto' | 10 | 15 | 20; // размер a; auto = подбор 15 -> 20
  language: Lang; // язык ключевых слов при печати и генерируемых подписей
}

export interface GostDocument {
  title?: string;
  settings: DocumentSettings;
  schemes: Scheme[]; // >= 1
}

export interface Scheme {
  id: string;
  kind: 'algorithm' | 'function';
  name: string; // строка после ключевого слова
  startText?: string; // атрибут «начало»
  endText?: string; // атрибут «конец»
  body: Block[];
}

interface BlockBase {
  id: string;
  comment?: string; // символ «Комментарий» (3.4.3)
  pageBreak?: boolean; // разрыв листа перед блоком (этап 3)
}

export interface ProcessBlock extends BlockBase {
  kind: 'process';
  text: string;
}
export interface InputBlock extends BlockBase {
  kind: 'input';
  text: string;
}
export interface OutputBlock extends BlockBase {
  kind: 'output';
  text: string;
}
export interface CallBlock extends BlockBase {
  kind: 'call';
  text: string;
}
export interface IfBlock extends BlockBase {
  kind: 'if';
  cond: string;
  then: Block[];
  else?: Block[];
  invert?: boolean;
}
export interface ForBlock extends BlockBase {
  kind: 'for';
  header: string;
  body: Block[];
}
export interface WhileBlock extends BlockBase {
  kind: 'while';
  cond: string;
  body: Block[];
}
export interface DoWhileBlock extends BlockBase {
  kind: 'do-while';
  cond: string;
  body: Block[];
}
export interface SwitchCase {
  id: string;
  value: string;
  body: Block[];
  fallthrough?: boolean;
}
export interface SwitchBlock extends BlockBase {
  kind: 'switch';
  expr: string;
  cases: SwitchCase[];
  default?: Block[];
}
export interface BreakBlock extends BlockBase {
  kind: 'break';
}
export interface ContinueBlock extends BlockBase {
  kind: 'continue';
}
export interface ReturnBlock extends BlockBase {
  kind: 'return';
  text?: string;
}

export type Block =
  | ProcessBlock
  | InputBlock
  | OutputBlock
  | CallBlock
  | IfBlock
  | ForBlock
  | WhileBlock
  | DoWhileBlock
  | SwitchBlock
  | BreakBlock
  | ContinueBlock
  | ReturnBlock;

/** Контейнер блоков: тело схемы/цикла/варианта, ветки if, default у switch (architecture.md, раздел 13). */
export type ContainerField = 'body' | 'then' | 'else' | 'default';

/**
 * Место в контейнере: «перед блоком с индексом index» (index = длина — в конец).
 * ownerId — id схемы ('body'), if ('then' | 'else'), цикла ('body'), switch ('default') или варианта ('body').
 */
export interface SlotRef {
  ownerId: string;
  field: ContainerField;
  index: number;
}

export interface Diagnostic {
  severity: 'error' | 'warning';
  code: string; // например 'DSL-UNKNOWN-KEYWORD', 'GOST-4.2.1-ARROW'
  message: string; // на русском
  line?: number; // 1-based, для ошибок DSL
  column?: number; // 1-based
  blockId?: string;
}
