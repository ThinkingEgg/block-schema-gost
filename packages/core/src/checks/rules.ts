import type { Layout } from '../geometry/types';
import type { Diagnostic } from '../model/types';
import { gostMeasurer, type TextMeasurer } from '../text/measure';
import {
  RULE_IDS,
  checkArrow,
  checkConnectors,
  checkCross,
  checkFlowConnected,
  checkLabelOverlap,
  checkLabels,
  checkLineEndpoints,
  checkLineThrough,
  checkMerge,
  checkOrtho,
  checkSize,
  checkStart,
  checkSymbolOverlap,
  checkTextFit,
} from './invariants';

/** Правило чек-листа ГОСТ 19.701-90 (раздел 9 архитектуры). */
export interface Rule {
  id: string;
  clause: string;
  title: string;
  check(layout: Layout, measurer: TextMeasurer): Diagnostic[];
}

/** Все правила в порядке раздела 9. */
export const RULES: readonly Rule[] = [
  {
    id: RULE_IDS.size,
    clause: '4.1.3',
    title:
      'Размеры символов: основные b × a, расширенный вывод шириной 1,5b, терминатор b × 0,5a, соединитель 0,5a × 0,5a',
    check: (layout) => checkSize(layout),
  },
  {
    id: RULE_IDS.ortho,
    clause: '3.3.1.1',
    title: 'Линии ортогональны: отрезки ненулевой длины, соседние отрезки поворачивают на 90°',
    check: (layout) => checkOrtho(layout),
  },
  {
    id: RULE_IDS.lineEndpoints,
    clause: '3.3.1.1',
    title: 'Концы линий опираются на символы, другие линии или свободное продолжение',
    check: (layout) => checkLineEndpoints(layout),
  },
  {
    id: RULE_IDS.flowConnected,
    clause: '3.3.1.1',
    title: 'Линии потока соединяют символы по правилам входа и выхода',
    check: (layout) => checkFlowConnected(layout),
  },
  {
    id: RULE_IDS.arrow,
    clause: '4.2.1',
    title:
      'Линии потока, идущие справа налево или снизу вверх, имеют стрелку; на повороте вниз наконечник не ставится',
    check: (layout) => checkArrow(layout),
  },
  {
    id: RULE_IDS.cross,
    clause: '4.2.2',
    title: 'Линии не пересекаются и не накладываются, кроме слияния и продолжения',
    check: (layout) => checkCross(layout),
  },
  {
    id: RULE_IDS.symbolOverlap,
    clause: '4.1',
    title: 'Габариты символов не перекрываются',
    check: (layout) => checkSymbolOverlap(layout),
  },
  {
    id: RULE_IDS.lineThrough,
    clause: '4.2.4',
    title: 'Линии не проходят через внутренность символов',
    check: (layout) => checkLineThrough(layout),
  },
  {
    id: RULE_IDS.merge,
    clause: '4.2.3',
    title: 'Слияния линий не совпадают в одной точке',
    check: (layout) => checkMerge(layout),
  },
  {
    id: RULE_IDS.labels,
    clause: '4.3.1',
    title: 'Число подписей выходов ромба равно числу его выходов',
    check: (layout) => checkLabels(layout),
  },
  {
    id: RULE_IDS.connectors,
    clause: '3.4.1',
    title: 'Каждая метка соединителя встречается у двух соединителей',
    check: (layout) => checkConnectors(layout),
  },
  {
    id: RULE_IDS.start,
    clause: '3.4.2',
    title: 'Схема начинается ровно одним символом «начало» (терминатор)',
    check: (layout) => checkStart(layout),
  },
  {
    id: RULE_IDS.labelOverlap,
    clause: '4.3.1',
    title: 'Подписи не перекрывают символы, линии и друг друга',
    check: (layout, measurer) => checkLabelOverlap(layout, measurer),
  },
  {
    id: RULE_IDS.textFit,
    clause: '4.1.3',
    title: 'Текст помещается внутри символа',
    check: (layout, measurer) => checkTextFit(layout, measurer),
  },
];

/** Проверка раскладки всеми правилами; порядок диагностик — порядок RULES. */
export function checkLayout(layout: Layout, measurer: TextMeasurer = gostMeasurer): Diagnostic[] {
  return RULES.flatMap((rule) => rule.check(layout, measurer));
}
