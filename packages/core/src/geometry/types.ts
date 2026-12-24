import type { ContainerField, Diagnostic } from '../model/types';

export interface Point {
  x: number;
  y: number;
}

export type SymbolKind =
  | 'terminator'
  | 'process'
  | 'predefined'
  | 'data'
  | 'decision'
  | 'preparation'
  | 'loop-open'
  | 'loop-close'
  | 'connector'
  | 'comment';

export interface PlacedSymbol {
  id: string; // уникален в Layout: 'start', 'end', 'sym-<blockId>', 'conn-<n>-src', 'conn-<n>-dst', 'cmt-<blockId>', ...
  kind: SymbolKind;
  blockId?: string;
  x: number;
  y: number;
  w: number;
  h: number; // габаритный прямоугольник
  textLines: string[]; // уже перенесённые строки
  fontSize: number;
  expandedOutput?: true; // только для увеличенного блока вывода
  expectedExitLabels?: number; // только для decision: сколько подписей выходов должно быть
}

export interface Polyline {
  id: string;
  points: Point[]; // >= 2; соседние точки отличаются ровно одной координатой
  arrow: boolean; // стрелка в последней точке, по направлению последнего отрезка
  role: 'flow' | 'comment'; // comment — штриховая выноска к комментарию
  startsOn: 'symbol' | 'line' | 'free'; // line — ответвление от другой линии
  endsOn: 'symbol' | 'line' | 'free'; // line — слияние с другой линией (4.2.3); free — продолжается следующей линией
}

export interface TextLabel {
  text: string;
  x: number;
  y: number; // y — базовая линия
  anchor: 'start' | 'middle' | 'end';
  fontSize: number;
  forSymbolId: string; // к какому символу относится подпись
  role: 'exit' | 'case';
}

export interface Layout {
  schemeId: string;
  a: number;
  b: number;
  fontSize: number;
  width: number;
  height: number; // всё содержимое в [0,width]×[0,height]
  symbols: PlacedSymbol[];
  lines: Polyline[];
  labels: TextLabel[];
  diagnostics: Diagnostic[];
  slots: LayoutSlot[]; // точки вставки для редактора (раздел 7.9)
}

/** Точка вставки: «вставить перед i-м блоком контейнера» (i = n — в конец), раздел 7.9. */
export interface LayoutSlot {
  ownerId: string; // как в SlotRef (раздел 13)
  field: ContainerField;
  index: number;
  x: number;
  y: number; // точка на линии потока, мм, в тех же координатах, что и всё остальное
}
