# Архитектура ядра (`@gost/core`)

Этот документ — спецификация для реализации. Решения продукта — в [decisions.md](decisions.md). Если код расходится с этим документом, прав документ; если документ неверен, его правят явно.

Все размеры — в миллиметрах. Система координат: начало в левом верхнем углу, `x` вправо, `y` вниз.

## 1. Структура репозитория

```
package.json              npm workspaces: ["packages/*"], общие скрипты
tsconfig.base.json        strict, ES2022, moduleResolution "bundler"
.prettierrc               { "singleQuote": true, "printWidth": 100 }
packages/
  core/
    package.json          name "@gost/core", "type": "module", main/types -> src/index.ts
    tsconfig.json         extends ../../tsconfig.base.json
    vitest.config.ts
    src/
      index.ts            публичный API (раздел 10)
      model/
        types.ts          типы модели (раздел 2)
        defaults.ts       DEFAULT_SETTINGS
        validate.ts       семантическая проверка модели и проверка формы JSON
      dsl/
        keywords.ts       таблица ключевых слов ru/en
        lexer.ts          строки -> токены (с INDENT/DEDENT)
        parser.ts         токены -> GostDocument + Diagnostic[]
        printer.ts        GostDocument -> канонический текст
      json/
        json.ts           toJSON / fromJSON
      text/
        strings.ts        словарь подписей ru/en
        display.ts        отображаемый текст символа (раздел 4.2)
        measure.ts        TextMeasurer, метрики шрифта ГОСТ 2.304 тип Б
        notation.ts       математическая нотация
        wrap.ts           перенос текста внутри фигуры
      geometry/
        types.ts          типы результата раскладки (раздел 5)
        profile.ts        константы размеров (раздел 6)
        shapes.ts         контуры фигур, точки подключения, innerSpan
      layout/             движок раскладки (раздел 7)
      render/
        svg.ts            Layout -> SVG-строка (раздел 8)
      checks/
        rules.ts          машиночитаемый чек-лист правил ГОСТ (раздел 9)
        invariants.ts     проверки над Layout
    test/
      fixtures/*.gost     эталонные документы
      *.test.ts
      __snapshots__/      golden SVG
```

Инструменты: TypeScript (strict), Vitest, fast-check (генеративные тесты), Prettier. Никаких рантайм-зависимостей у `@gost/core`.

Команды из корня:
- `npm test` — все тесты (vitest run);
- `npm run typecheck` — `tsc --noEmit -p packages/core`;
- `npm run format:check` — prettier --check.

## 2. Модель

```ts
export type Lang = 'ru' | 'en';

export interface DocumentSettings {
  notation: 'math' | 'code';          // отображение текста в символах
  loops: 'classic' | 'loop-limit';    // classic: for = «Подготовка», while/do-while = «Решение»
  returnStyle: 'line' | 'terminator'; // ранний return: линия к «Концу» или отдельный терминатор
  size: 'auto' | 10 | 15 | 20;        // размер a; auto = подбор 15 -> 20
  language: Lang;                     // язык ключевых слов при печати и генерируемых подписей
}

export interface GostDocument {
  title?: string;
  settings: DocumentSettings;
  schemes: Scheme[];                  // >= 1
}

export interface Scheme {
  id: string;
  kind: 'algorithm' | 'function';
  name: string;                       // строка после ключевого слова
  startText?: string;                 // атрибут «начало»
  endText?: string;                   // атрибут «конец»
  body: Block[];
}

interface BlockBase {
  id: string;
  comment?: string;                   // символ «Комментарий» (3.4.3)
  pageBreak?: boolean;                // разрыв листа перед блоком (этап 3)
}

export interface ProcessBlock extends BlockBase { kind: 'process'; text: string }
export interface InputBlock   extends BlockBase { kind: 'input';   text: string }
export interface OutputBlock  extends BlockBase { kind: 'output';  text: string }
export interface CallBlock    extends BlockBase { kind: 'call';    text: string }
export interface IfBlock      extends BlockBase { kind: 'if'; cond: string; then: Block[]; else?: Block[]; invert?: boolean }
export interface ForBlock     extends BlockBase { kind: 'for'; header: string; body: Block[] }
export interface WhileBlock   extends BlockBase { kind: 'while'; cond: string; body: Block[] }
export interface DoWhileBlock extends BlockBase { kind: 'do-while'; cond: string; body: Block[] }
export interface SwitchCase { id: string; value: string; body: Block[]; fallthrough?: boolean }
export interface SwitchBlock  extends BlockBase { kind: 'switch'; expr: string; cases: SwitchCase[]; default?: Block[] }
export interface BreakBlock    extends BlockBase { kind: 'break' }
export interface ContinueBlock extends BlockBase { kind: 'continue' }
export interface ReturnBlock   extends BlockBase { kind: 'return'; text?: string }

export type Block =
  | ProcessBlock | InputBlock | OutputBlock | CallBlock
  | IfBlock | ForBlock | WhileBlock | DoWhileBlock | SwitchBlock
  | BreakBlock | ContinueBlock | ReturnBlock;

export interface Diagnostic {
  severity: 'error' | 'warning';
  code: string;                       // например 'DSL-UNKNOWN-KEYWORD', 'GOST-4.2.1-ARROW'
  message: string;                    // на русском
  line?: number;                      // 1-based, для ошибок DSL
  column?: number;                    // 1-based
  blockId?: string;
}

export const DEFAULT_SETTINGS: DocumentSettings = {
  notation: 'math', loops: 'classic', returnStyle: 'line', size: 'auto', language: 'ru',
};
```

Соглашения:
- Необязательные поля **отсутствуют**, а не равны `undefined`/`false`. `invert`, `pageBreak`, `fallthrough` присутствуют только со значением `true`. Это нужно, чтобы `parse(print(doc))` давал глубоко равный объект.
- `else` отсутствует, если ветки «иначе» нет. `else: []` — ветка есть, но пустая (`пусто`).
- **ID не хранятся в файле.** Парсер назначает их детерминированно в порядке обхода (pre-order): схемы `s1, s2, …`, блоки и варианты `switch` — `b1, b2, …` (сквозной счётчик по документу; `SwitchCase` получает свой `b`-номер перед блоками своего тела). Пока файл не изменён, ID стабильны — этого достаточно для MCP-сценария «прочитал → изменил по ID».
- `break` относится к ближайшему объемлющему циклу или `switch`; `continue` — к ближайшему циклу.

### 2.1 Семантическая проверка (`validateDocument(doc): Diagnostic[]`)

| code | условие |
|---|---|
| `MODEL-JUMP-OUTSIDE` | `break` вне цикла и `switch`; `continue` вне цикла |
| `MODEL-UNREACHABLE` | в последовательности после завершающего блока есть ещё блоки |
| `MODEL-COMMENT-UNSUPPORTED` | `comment` у блока, который не рисуется одиночным символом без боковых выходов. Разрешён у `process`, `input`, `output`, `call`, а у `return` — только если он рисуется символом (есть `text` или `returnStyle: 'terminator'`) |
| `MODEL-EMPTY-TEXT` | пустая строка `text`/`cond`/`header`/`expr`/`value` |
| `MODEL-DUPLICATE-ID` | ID схем, блоков и вариантов `switch` не уникальны в документе (актуально для `fromJSON`) |
| `MODEL-LOOP-NO-REPEAT` | тело цикла завершающее (по правилам `terminates`, где `break`/`continue` этого цикла тоже считаются завершающими) и в нём нет ни одного `continue`, относящегося к этому циклу: цикл никогда не повторяется, условие (`do-while`) или нижняя граница недостижимы |

«Завершающий» блок (`terminates`):
- `break`, `continue`, `return` — да;
- `if` — да, если есть `else` и обе ветки завершающие;
- `switch` — да, если есть `default`, ни в одной колонке нет `break`, относящегося к этому `switch` (в любом месте колонки, включая вложенные `if`: такой `break` — обычный выход из `switch`), и каждая колонка либо завершающая, либо имеет `fallthrough` (тогда управление переходит в следующую колонку, которая проверяется сама). У `default` `fallthrough` не бывает;
- циклы и простые блоки — нет;
- последовательность завершающая, если она непуста и её последний блок завершающий.

## 3. DSL (формат `.gost`)

Отступы значимы (как в Python). Канонический отступ — 2 пробела; парсер принимает любой согласованный отступ пробелами, табуляция — ошибка. Строки — в двойных кавычках, экранирование `\"`, `\\`, `\n` (явный перенос строки в символе). Комментариев в файле **нет**: строка, начинающаяся с `#`, — ошибка с подсказкой использовать атрибут `[комментарий "…"]`. Пустые строки допускаются где угодно и не сохраняются.

### 3.1 Ключевые слова

Оба набора принимаются всегда, их можно смешивать. Принтер печатает набором из `settings.language`.

| Смысл | ru | en |
|---|---|---|
| заголовок документа | `документ` | `document` |
| блок настроек | `настройки` | `settings` |
| схема-алгоритм | `алгоритм` | `algorithm` |
| схема-функция | `функция` | `function` |
| процесс | `процесс` | `process` |
| ввод | `ввод` | `input` |
| вывод | `вывод` | `output` |
| вызов подпрограммы | `вызов` | `call` |
| если | `если` | `if` |
| иначе / иначе если | `иначе`, `иначе если` | `else`, `else if` |
| цикл for | `для` | `for` |
| цикл while | `пока` | `while` |
| цикл do-while | `делать пока` | `do while` |
| switch | `выбор` | `switch` |
| case | `вариант` | `case` |
| default (внутри `выбор`) | `иначе` | `else` |
| break | `прервать` | `break` |
| continue | `продолжить` | `continue` |
| return | `вернуть` | `return` |
| пустое тело | `пусто` | `pass` |

Атрибуты (в квадратных скобках в конце строки, через запятую):

| Атрибут ru | en | Где допустим | Поле модели |
|---|---|---|---|
| `комментарий "…"` | `comment "…"` | любой блок (допустимость проверяет `validateDocument`, раздел 2.1) | `comment` |
| `разрыв` | `page-break` | любой блок | `pageBreak: true` |
| `инвертировать` | `invert` | `если` | `invert: true` |
| `далее` | `fallthrough` | `вариант` | `fallthrough: true` |
| `начало "…"` | `start "…"` | схема | `startText` |
| `конец "…"` | `end "…"` | схема | `endText` |

Настройки (`ключ: значение`):

| ключ ru / en | значения ru / en | поле |
|---|---|---|
| `нотация` / `notation` | `математическая`/`math`, `код`/`code` | `notation` |
| `циклы` / `loops` | `классические`/`classic`, `граница`/`loop-limit` | `loops` |
| `возврат` / `return` | `линия`/`line`, `терминатор`/`terminator` | `returnStyle` |
| `размер` / `size` | `авто`/`auto`, `10`, `15`, `20` | `size` |
| `язык` / `language` | `русский`/`ru`, `английский`/`en` | `language` |

### 3.2 Грамматика

```
file      := header? settings? scheme+
header    := DOCUMENT STRING NL
settings  := SETTINGS ':' NL INDENT (KEY ':' VALUE NL)+ DEDENT
scheme    := (ALGORITHM | FUNCTION) STRING attrs? ':' NL INDENT body DEDENT
body      := EMPTY NL | statement+
statement := simple | if | for | while | dowhile | switch
simple    := (PROCESS | INPUT | OUTPUT | CALL) STRING attrs? NL
           | (BREAK | CONTINUE) attrs? NL
           | RETURN STRING? attrs? NL
if        := IF STRING attrs? ':' NL INDENT body DEDENT
             (ELSE IF STRING attrs? ':' NL INDENT body DEDENT)*
             (ELSE ':' NL INDENT body DEDENT)?
for       := FOR STRING attrs? ':' NL INDENT body DEDENT
while     := WHILE STRING attrs? ':' NL INDENT body DEDENT
dowhile   := DO WHILE STRING attrs? ':' NL INDENT body DEDENT
switch    := SWITCH STRING attrs? ':' NL INDENT case* default? DEDENT
case      := CASE STRING attrs? ':' NL INDENT body DEDENT
default   := ELSE ':' NL INDENT body DEDENT
attrs     := '[' attr (',' attr)* ']'
attr      := NAME STRING?
```

- `иначе если "c":` — сахар: `else: [IfBlock]`. Принтер печатает `иначе если`, когда `else` содержит ровно один `IfBlock` без `comment` и `pageBreak`; атрибуты вложенного `if` печатаются в строке `иначе если`.
- `пусто` допустим только как единственная инструкция тела и даёт пустой массив.
- В `выбор` должен быть хотя бы один `вариант`.

### 3.3 Каноническая печать

- Заголовок `документ` печатается, только если `title` задан.
- Блок `настройки` печатается, только если хотя бы одна настройка отличается от `DEFAULT_SETTINGS`; печатаются только отличающиеся ключи в порядке таблицы выше.
- Между схемами — одна пустая строка; в конце файла — один перевод строки.
- Атрибуты — в порядке таблицы атрибутов, через `, `.

Пример канонического файла:

```
документ "Лабораторная работа 1"
настройки:
  циклы: граница

алгоритм "Поиск максимума":
  ввод "a, n"
  процесс "max = a[0]" [комментарий "начальное значение"]
  для "i = 1, n - 1":
    если "a[i] > max":
      процесс "max = a[i]"
  вывод "max"

функция "fact(n)" [конец "Выход"]:
  если "n <= 1":
    вернуть "1"
  вернуть "n * fact(n - 1)"
```

Свойства, которые должны держаться всегда:
- `print(parse(t).document) === t` для любого канонического `t`;
- `parse(print(d)).document` глубоко равен `d` для любого корректного `d` с ID, назначенными парсером.

### 3.4 Ошибки

`parse(text): ParseResult`, где `ParseResult = { document?: GostDocument; diagnostics: Diagnostic[] }`. При любой ошибке (`severity: 'error'`) `document` отсутствует. Каждая ошибка DSL содержит `line` и `column`. Достаточно сообщать первую синтаксическую ошибку; после успешного разбора выполняется семантическая проверка `validateDocument` (раздел 2), её ошибки тоже возвращаются.

## 4. Текст

### 4.1 Словарь (`text/strings.ts`)

| ключ | ru | en |
|---|---|---|
| start | Начало | Start |
| end | Конец | End |
| yes | да | yes |
| no | нет | no |
| otherwise | иначе | otherwise |
| input | Ввод | Input |
| output | Вывод | Output |
| return | Возврат | Return |
| loop | Цикл | Loop |
| while | пока | while |

### 4.2 Отображаемый текст символа

| Блок | Символ | Текст |
|---|---|---|
| начало схемы | terminator | `startText` ?? (`algorithm` ? `start` : `name`) |
| конец схемы | terminator | `endText` ?? `end` |
| process | process | `text` |
| input / output | data | `${input} ${text}` / `${output} ${text}` |
| call | predefined | `text` |
| if / while / do-while | decision | `cond` |
| switch | decision | `expr` |
| for (classic) | preparation | `header` |
| return с текстом, `returnStyle: line` | process | `${return} ${text}` |
| return, `returnStyle: terminator` | terminator | `text` ? `${return} ${text}` : (`endText` ?? `end`) |

Нотация применяется ко всему тексту блоков (не к подписям «да»/«нет» и не к началу/концу), если `notation: 'math'`. Префиксы («Ввод», «Возврат») к нотации не относятся: нотация применяется только к пользовательской части.

API (`text/strings.ts`, `text/display.ts`):

```ts
export type StringKey = 'start' | 'end' | 'yes' | 'no' | 'otherwise' | 'input' | 'output' | 'return' | 'loop' | 'while';
export function t(key: StringKey, lang: Lang): string;

// Текст символа для блоков, которые рисуются одним символом (строки таблицы выше),
// с учётом settings.notation, settings.language и settings.returnStyle.
// null — для break/continue, для return без символа (line-режим без текста)
// и для циклов в стиле loop-limit (они рисуются парой, см. loopLimitTexts).
export function blockSymbolText(block: Block, settings: DocumentSettings, scheme: Scheme): string | null;
export function schemeStartText(scheme: Scheme, settings: DocumentSettings): string;
export function schemeEndText(scheme: Scheme, settings: DocumentSettings): string;
// Текст частей «Границы цикла» для N-го цикла (раздел 7.5)
export function loopLimitTexts(block: ForBlock | WhileBlock | DoWhileBlock, n: number, settings: DocumentSettings):
  { open: string; close: string };   // строки разделены '\n'
```

### 4.3 Математическая нотация (`text/notation.ts`)

`toMath(text: string, lang: Lang): string`. Подстроки в одинарных и двойных кавычках не трогаются. Остальное — по порядку:

1. Вся строка целиком (после trim) вида `x++`, `++x` → `x := x + 1`; `x--`, `--x` → `x := x - 1`; `x op= y` для `+ - * / %` → `x := x op y` (затем к результату применяются шаги 2–4).
2. Операторы: `==` → `=`, `!=` → `≠`, `<=` → `≤`, `>=` → `≥`, `&&` → `и`/`and`, `||` → `или`/`or`, `!` (не перед `=`) → `не `/`not `, одиночный `=` (не часть `==`, `!=`, `<=`, `>=`, `:=`) → `:=`, `//` → ` div `, `%` → ` mod `.
3. Слова целиком: `and` → `и`, `or` → `или`, `not` → `не` (только для `ru`); `True`/`true` → `истина`/`true`, `False`/`false` → `ложь`/`false`.
4. Повторные пробелы схлопываются, края обрезаются.

Примеры (`ru`): `x += 1` → `x := x + 1`; `a[i] != 0 && !done` → `a[i] ≠ 0 и не done`; `print("a=b")` → `print("a=b")`.

### 4.4 Измерение (`text/measure.ts`)

```ts
export interface TextMeasurer { width(text: string, fontSize: number): number }
export const gostMeasurer: TextMeasurer;
```

Метрики ГОСТ 2.304 тип Б, `d = h / 10` (`h` — размер шрифта = высота прописных). Ширина строки — сумма ширин символов (ширина буквы + межбуквенный интервал `2d`), без интервала после последнего символа:

| символы | ширина знака |
|---|---|
| прописные кириллица/латиница (кроме ниже) | `6d` |
| `Ж Ш Щ Ы Ю Ф M W` | `7d` |
| строчные (кроме ниже) | `5d` |
| `ж ш щ ы ю ф m w` | `6d` |
| `i l j ! , . : ; ' \|` | `1d` |
| цифры | `5d` |
| пробел | `2d` (вместе с интервалами по обе стороны промежуток между словами = `6d`) |
| прочее (операторы, скобки, `≠ ≤ ≥`) | `4d` |

### 4.5 Перенос (`text/wrap.ts`)

```ts
// Перенос внутри фигуры; null — не помещается
export function wrapInShape(
  text: string, kind: SymbolKind, w: number, h: number, fontSize: number,
  m: TextMeasurer, p: Profile,
): string[] | null;
// Принудительный перенос: всегда возвращает строки (разрыв по символам, если иначе нельзя);
// число строк может превысить вместимость — тогда вызывающий выдаёт GOST-TEXT-FIT
export function wrapForced(
  text: string, kind: SymbolKind, w: number, h: number, fontSize: number,
  m: TextMeasurer, p: Profile,
): string[];
// Перенос в прямоугольник фиксированной ширины без ограничения по высоте (для комментария)
export function wrapToWidth(text: string, maxWidth: number, fontSize: number, m: TextMeasurer): string[];
// Высота текстового блока из n строк: fontSize + (n − 1)·1.7·fontSize (0 при n = 0)
export function textBlockHeight(n: number, fontSize: number): number;
// Размер символа «Комментарий» по перенесённым строкам (раздел 6)
export function commentSize(lines: readonly string[], fontSize: number, m: TextMeasurer, p: Profile):
  { w: number; h: number };
```

`wrapForced` сначала пробует `wrapInShape`, затем переносит по словам на ширине `innerSpan(…, yRel = 0)`, а слово, которое не влезает целиком, разрывает по символам.

- Межстрочный шаг (между базовыми линиями) — `1.7·fontSize`; высота блока из `n` строк — `fontSize + (n − 1)·1.7·fontSize`; блок центрируется по вертикали.
- Для `n = 1, 2, …` пока блок помещается по высоте с отступом `pad`: каждая строка `k` занимает полосу `[top_k, top_k + fontSize]` относительно центра; доступная ширина строки — `innerSpan(kind, w, h, y)` (раздел 6), взятая в более узком из краёв полосы. Слова набираются жадно. Первый `n`, при котором всё влезло, — ответ.
- Разрывы — по пробелам и по `\n` (явный перенос). Если одно «слово» шире строки, его можно разорвать после `,`, `+`, `-`, `*`, `/`, `=`, `<`, `>`, `≠`, `≤`, `≥`, `(`; если и так не влезает — `null`.

## 5. Результат раскладки (`geometry/types.ts`)

```ts
export interface Point { x: number; y: number }

export type SymbolKind =
  | 'terminator' | 'process' | 'predefined' | 'data' | 'decision' | 'preparation'
  | 'loop-open' | 'loop-close' | 'connector' | 'comment';

export interface PlacedSymbol {
  id: string;                 // уникален в Layout: 'start', 'end', 'sym-<blockId>', 'conn-<n>-src', 'conn-<n>-dst', 'cmt-<blockId>', ...
  kind: SymbolKind;
  blockId?: string;
  x: number; y: number; w: number; h: number;   // габаритный прямоугольник
  textLines: string[];        // уже перенесённые строки
  fontSize: number;
  expectedExitLabels?: number; // только для decision: сколько подписей выходов должно быть
}

export interface Polyline {
  id: string;
  points: Point[];            // >= 2; соседние точки отличаются ровно одной координатой
  arrow: boolean;             // стрелка в последней точке, по направлению последнего отрезка
  role: 'flow' | 'comment';   // comment — штриховая выноска к комментарию
  startsOn: 'symbol' | 'line' | 'free';  // line — ответвление от другой линии
  endsOn: 'symbol' | 'line' | 'free';    // line — слияние с другой линией (4.2.3); free — продолжается следующей линией
}

export interface TextLabel {
  text: string;
  x: number; y: number;       // y — базовая линия
  anchor: 'start' | 'middle' | 'end';
  fontSize: number;
  forSymbolId: string;        // к какому символу относится подпись
  role: 'exit' | 'case';
}

export interface Layout {
  schemeId: string;
  a: number; b: number; fontSize: number;
  width: number; height: number;   // всё содержимое в [0,width]×[0,height]
  symbols: PlacedSymbol[];
  lines: Polyline[];
  labels: TextLabel[];
  diagnostics: Diagnostic[];
}
```

## 6. Профиль размеров (`geometry/profile.ts`, `geometry/shapes.ts`)

Все величины выражены через `a` и вынесены в константы одного файла. Пропорции фигур взяты из практики применения ГОСТ 19.003-80 и **подлежат сверке** с его чертежами; меняются только в `profile.ts`.

| Константа | Значение |
|---|---|
| `b` (ширина символа) | `1.5a` |
| высота основных символов | `a` |
| терминатор | `b × 0.5a`, торцы — полуокружности радиуса `0.25a` |
| соединитель | окружность диаметром `0.5a` |
| «Предопределённый процесс» | прямоугольник + вертикальные линии на расстоянии `0.1b` от боковых сторон |
| «Данные» | параллелограмм, верхняя сторона смещена вправо на `0.25a` |
| «Подготовка» | шестиугольник, боковые вершины на середине высоты, срез по горизонтали `0.25a` |
| «Граница цикла» | прямоугольник со срезанными углами `0.25a × 0.25a`: у `loop-open` — верхние, у `loop-close` — нижние |
| `vGap` (между символами по потоку) | `0.5a` |
| `hGap` (между колонками) | `0.5a` |
| `hStub` (горизонтальный участок от вершины до поворота) | `0.5a` |
| `mergeOffset` (между точками слияния) | `0.25a` |
| толщина основной линии | `0.5` мм |
| выноска комментария | штриховая, `0.25` мм, штрих 3, пробел 1.5 |
| стрелка | открытая, длина `3`, полуширина `1` |
| шрифт | `3.5` (по умолчанию), минимум `2.5` |
| `pad` (отступ текста от контура) | `1` |

API:

```ts
// geometry/profile.ts
export interface Profile {
  a: number; b: number;
  terminatorH: number;      // 0.5a
  connectorD: number;       // 0.5a
  predefinedInset: number;  // 0.1b
  dataSkew: number;         // 0.25a
  preparationInset: number; // 0.25a
  loopCut: number;          // 0.25a
  vGap: number; hGap: number; hStub: number; mergeOffset: number;
  lineWidth: number;        // 0.5
  thinLineWidth: number;    // 0.25
  dash: [number, number];   // [3, 1.5]
  arrowLength: number;      // 3
  arrowHalfWidth: number;   // 1
  pad: number;              // 1
  lineStep: number;         // 1.7 (множитель межстрочного шага)
  commentBracket: number;   // 2 — длина горизонтальных «усиков» скобки комментария
  commentMaxTextWidth: number; // 2b
}
export const SIZE_STEPS: readonly number[];   // [15, 20]
export const FONT_SIZES: readonly number[];   // [3.5, 2.5]
export const LINE_STEP: number;               // 1.7
export function profileFor(a: number): Profile;
// geometry/shapes.ts также экспортирует fmtNum(n): string — единый формат чисел SVG (≤ 3 знаков)

// geometry/shapes.ts
export function symbolSize(kind: Exclude<SymbolKind, 'comment'>, p: Profile): { w: number; h: number };
export function anchors(s: { x: number; y: number; w: number; h: number }):
  { top: Point; bottom: Point; left: Point; right: Point };
export function outlinePath(s: PlacedSymbol, p: Profile): string;   // атрибут d для <path>
export function extraPaths(s: PlacedSymbol, p: Profile): string[];  // доп. линии (у predefined — две вертикали)
export function innerSpan(kind: SymbolKind, w: number, h: number, yRel: number, p: Profile): number;
```

Точки подключения любого символа с габаритом `(x, y, w, h)`: верх `(x + w/2, y)`, низ `(x + w/2, y + h)`, левая `(x, y + h/2)`, правая `(x + w, y + h/2)`.

Контуры (`outlinePath`, замкнутые, по часовой стрелке от левого верхнего угла):
- process, predefined — прямоугольник; у predefined `extraPaths` — вертикали на `x + inset` и `x + w − inset`;
- terminator — прямоугольник со скруглёнными торцами (дуги радиуса `h/2`);
- data — `(x + skew, y) → (x + w, y) → (x + w − skew, y + h) → (x, y + h)`;
- decision — ромб по серединам сторон габарита;
- preparation — `(x + inset, y) → (x + w − inset, y) → (x + w, y + h/2) → (x + w − inset, y + h) → (x + inset, y + h) → (x, y + h/2)`;
- loop-open — прямоугольник, у которого верхние углы срезаны на `loopCut` по обеим осям; loop-close — то же с нижними углами;
- connector — окружность, вписанная в габарит;
- comment — **не замкнут**: скобка `(x + bracket, y) → (x, y) → (x, y + h) → (x + bracket, y + h)`.

Текст внутри символа: строки центрируются по горизонтали (`text-anchor="middle"`, `x + w/2`); первая базовая линия на `cy − blockH/2 + fontSize`, где `cy = y + h/2`, `blockH = textBlockHeight(n, fontSize)`, далее шаг `lineStep·fontSize`. У комментария текст выровнен влево (`text-anchor="start"`) от `x + bracket + pad`, вертикально — так же по центру.

Размер символа комментария: `w = bracket + pad + max(ширина строк)`, `h = textBlockHeight(n) + 2`, строки — `wrapToWidth(text, commentMaxTextWidth, …)`.

`innerSpan(kind, w, h, yRel, p)` — доступная ширина для **центрированной** строки текста на высоте `yRel` (относительно центра фигуры; используется `|yRel|`), уже за вычетом `2·pad`. Формулы точные — по фактическому контуру на этой высоте:
- process — `w − 2pad`;
- predefined — `w − 2·predefinedInset − 2pad`;
- data — `w − dataSkew − 2·dataSkew·|yRel|/h − 2pad` (центр строки — центр габарита, ограничивает ближняя наклонная сторона);
- terminator — `r = h/2`; если `|yRel| ≥ r`, то 0; иначе `w − 2·(r − √(r² − yRel²)) − 2pad`;
- decision — `w·(1 − 2|yRel|/h) − 2pad`;
- preparation — `w − 2·preparationInset·(2|yRel|/h) − 2pad`;
- loop-open, loop-close — `w − 2·max(0, loopCut − (h/2 − |yRel|)) − 2pad` (для простоты срез учитывается симметрично сверху и снизу);
- connector — `r = h/2`; `2·√(max(0, r² − yRel²)) − 2pad`;
- comment — `w − bracket − 2pad`.

Точки подключения у «Данных» (`data`) — на наклонных сторонах: левая `(x + dataSkew/2, y + h/2)`, правая `(x + w − dataSkew/2, y + h/2)`; у остальных фигур — по габариту, как указано выше.

**Сбалансированный перенос.** Для выбранного минимального числа строк `n` разрывы выбираются так, чтобы минимизировать максимальное отношение `ширина строки / доступная ширина строки` (динамическое программирование по допустимым точкам разрыва), а не жадно. При равенстве предпочитается вариант, где строка не заканчивается одиночным оператором (`+ - * / = < > ≠ ≤ ≥ :=`), а следующая не начинается с одиночного числа или идентификатора длиной ≤ 2 символов.

Если вычисленное значение отрицательно, возвращается 0.

## 7. Движок раскладки

```ts
export function layoutScheme(doc: GostDocument, schemeId: string, measurer?: TextMeasurer): Layout;
```

Детерминирован: одинаковый вход → побайтно одинаковый результат.

### 7.1 Подбор размера

Кандидаты `(a, fontSize)` по порядку: `(15, 3.5) → (15, 2.5) → (20, 3.5) → (20, 2.5)`. Если `settings.size` задан числом, `a` фиксирован, перебирается только шрифт. Выбирается первый кандидат, при котором `wrapInShape` вернул не `null` для **каждого** символа схемы. Если не подошёл ни один, берётся последний, тексты переносятся принудительно (по символам), а для каждого непомещающегося символа добавляется диагностика `warning` `GOST-TEXT-FIT` с `blockId`. Шрифт и `a` едины на всю схему.

### 7.2 Фреймы

Раскладка рекурсивная. Каждая инструкция и каждая последовательность раскладывается во **фрейм**:
- локальные координаты, вход — в точке `(axis, 0)`, нормальный выход — в `(axis, height)`;
- `left`/`right` — протяжённость влево и вправо от `axis` (включая комментарии, линии, соединители, подписи);
- `hasExit` — есть ли нормальный выход (у последовательности, заканчивающейся переходом, его нет);
- символы, линии, подписи;
- список **ожидающих переходов** (break/continue/return, ещё не проведённых).

**Последовательность**: фреймы ставятся друг под другом с общей осью; между выходом одного и входом следующего — вертикальная линия длиной `vGap` (`startsOn/endsOn` — `symbol` или `free` в зависимости от того, что на концах). Если у фрейма нет выхода, последующие инструкции недостижимы — это ошибка модели `MODEL-UNREACHABLE` (проверяется в `validateDocument`).

**Схема**: терминатор «Начало», тело, терминатор «Конец». «Конец» рисуется, если у тела есть выход или в него ведут переходы `return` (режим `line`). В режиме `terminator` последний `return` верхнего уровня сам является терминатором, и «Конец» после него не рисуется.

**Простые символы** (process, input, output, call): символ `b × a` по оси.

**Комментарий** к блоку (только у блоков из 2.1): символ `comment` справа от символа блока, его левый край на расстоянии `hGap` от правого края символа, по вертикали центрирован по символу. Штриховая выноска (`role: 'comment'`, `arrow: false`, `startsOn: 'symbol'`, `endsOn: 'symbol'`) — горизонтальный отрезок от правой точки символа до левого края `comment`. Символ `comment` — квадратная скобка «[» высотой, равной высоте текста + 2, и текст правее скобки; ширина текста не более `2b` (перенос по 4.5, как у прямоугольника). Протяжённость фрейма вправо включает комментарий.

### 7.3 Ветвление `if`

Стороны выходов ромба:

| случай | ветка «да» (then) | ветка «нет» (else) |
|---|---|---|
| есть `else` | влево | вправо |
| есть `else`, `invert` | вправо | влево |
| нет `else` | вниз | вправо (обход) |
| нет `else`, `invert` | вправо | вниз |
| нет `else`, ветка `then` без нормального выхода (завершается переходом), без `invert` | вправо | вниз |
| нет `else`, ветка `then` без нормального выхода, `invert` | вниз | вправо (обход) |
| нет `else`, `then` = ровно один переход без атрибутов, без `invert` | из вершины: `break`/`return` — вправо, `continue` — влево | вниз |

**Две колонки (влево/вправо).** Колонки начинаются на `y = a + vGap`. Ось левой колонки `xL = axis − max(b/2 + hStub, right(левая) + hGap/2)`; ось правой `xR = axis + max(b/2 + hStub, left(правая) + hGap/2)`. Линия выхода: от вершины горизонтально до оси колонки, затем вниз до её входа. Пустая колонка — только эта линия, продолженная до `yM`. Слияние на `yM = max(низ колонок) + vGap/2`:
- левая колонка: вниз до `yM`, вправо до `axis`, вниз до `yM + 2·mergeOffset` (это низ фрейма, `endsOn: 'free'`);
- правая колонка: вниз до `yM + mergeOffset`, влево до `axis` со стрелкой, `endsOn: 'line'`.
Если выхода нет у одной колонки, линия другой идёт до низа фрейма сама. Если ни у одной — у фрейма нет выхода.

**Вниз + обход справа.** Тело — под ромбом по оси (`y = a + vGap`). Обход: от правой вершины вправо до `xB = axis + max(b/2 + hStub, right(тело) + hGap)`, вниз до `yM = низ тела + vGap/2`, влево до `axis` со стрелкой, `endsOn: 'line'` (слияние с линией тела, которая идёт от низа тела до `yM + mergeOffset` = низ фрейма). Если у тела нет выхода, обход сам доходит до низа фрейма.

**Подписи.** «да»/«нет» у каждого выхода: у бокового — над горизонтальным отрезком, в 1 мм от вершины (anchor `start` для правого, `end` для левого), базовая линия на 0.5 мм выше линии; у нижнего — справа от вертикального отрезка, в 1 мм от него, базовая линия на `fontSize + 0.5` ниже вершины. `expectedExitLabels = 2`.

### 7.4 Циклы, стиль `classic`

**`for` — «Подготовка».** Шестиугольник по оси, вход сверху. Тело — на `y = a + vGap`.
- Возврат: от низа тела вниз до `yBack = низ тела + vGap/2`, влево до `xL = axis − max(b/2 + hStub, left(тело) + hGap)`, вверх до `a/2`, вправо до левой вершины шестиугольника, `arrow: true`.
- Выход: от правой вершины вправо до `xR = axis + max(b/2 + hStub, right(тело) + hGap)`, вниз до `yExit = yBack + vGap/2`, влево до `axis` со стрелкой. Низ фрейма = `yExit`, `endsOn: 'free'`.
- Подписей нет.

**`while` — «Решение» с предусловием.** Сверху внутренний отрезок оси длиной `0.5a` (вход в фрейм → верх ромба). Ромб; «да» — вниз в тело; «нет» — из правой вершины в `xR`, вниз до `yExit`, влево до `axis` со стрелкой. Возврат: от низа тела вниз до `yBack`, влево до `xL`, вверх до `0.25a`, вправо до `axis` со стрелкой, `endsOn: 'line'` (слияние с верхним отрезком). `expectedExitLabels = 2`.

**`do-while` — «Решение» с постусловием.** Сверху внутренний отрезок `0.5a`, затем тело, затем ромб. «да» — из левой вершины влево до `xL`, вверх до `0.25a`, вправо до `axis` со стрелкой, `endsOn: 'line'`. «нет» — вниз, это нормальный выход. Если в цикле есть прямые `break`, справа добавляется полоса `xR`: вниз до `yExit = низ ромба + vGap/2` и влево до оси со стрелкой, `endsOn: 'line'`.

### 7.5 Циклы, стиль `loop-limit`

Все циклы — пара «Граница цикла» по оси с телом между ними. Имя цикла `${loop} N` (N — порядковый номер цикла в схеме, с 1, в порядке обхода).
- `for`: верх — `[имя, header]`, низ — `[имя]`;
- `while`: верх — `[имя, "${while} ${cond}"]`, низ — `[имя]`;
- `do-while`: верх — `[имя]`, низ — `[имя, "${while} ${cond}"]`.

Прямые `break` идут в полосу справа: вертикаль `xR` до уровня под нижней границей, затем влево до оси со стрелкой. `continue` в этом стиле всегда через соединители.

### 7.6 `switch`

Ромб по оси, линия из нижней вершины. Колонки: по одной на каждый `case` и одна для `default` (всегда, даже если `default` нет — тогда пустая колонка «иначе»). Колонка 0 — на оси фрейма, остальные — правее, слева направо, на расстоянии, исключающем пересечение протяжённостей с `hGap` между ними.
- Шина: на `yBus = a + vGap/2` одна линия от оси вправо до оси последней колонки и вниз (`startsOn: 'line'`, начинается на линии из ромба); колонка 0 продолжает линию из ромба вниз; средние колонки — короткие вертикали от шины вниз (`startsOn: 'line'`). Колонки начинаются на `yCol = yBus + vGap`.
- Подписи `case`: значение `case` (или «иначе») справа от вертикали колонки, в 1 мм, базовая линия на `yBus + fontSize + 0.5`. `role: 'case'`, `forSymbolId` — ромб. `expectedExitLabels = число колонок`.
- Слияние на `yM = max(низ колонок) + vGap/2`: самая правая колонка с выходом идёт вниз до `yM` и влево до оси со стрелкой, `endsOn: 'line'`; остальные колонки с выходом — вниз до этой линии (`endsOn: 'line'`, точки различны); колонка 0 — по оси до низа фрейма `yM + mergeOffset`.
- `break`, стоящий последней инструкцией варианта, — это обычный конец колонки (ничего не рисуется).
- `fallthrough` у варианта i — переход к началу колонки i+1, всегда через соединители.

### 7.7 Переходы

`continue`, стоящий последней инструкцией **верхнего уровня** тела цикла, — пустая операция: ничего не рисуется, тело просто заканчивается нормально (аналогично завершающему `break` в варианте `switch`).

Инструкции `break`, `continue`, `return` (кроме `return` в режиме `terminator`, последнего `return` верхнего уровня и завершающего `continue` тела цикла) создают фрейм без выхода: вертикальный отрезок `vGap/2` от входа и зарезервированное под ним место `0.5a` под соединитель. Если у `return` есть текст и `returnStyle: 'line'`, перед этим стоит символ «Процесс» `Возврат <text>`.

Каждый переход проводится одним из двух способов.

**Прямая линия** — только в эти цели:
- `break` цикла → вертикаль выхода `xR` этого цикла;
- `continue` цикла `classic` `for`/`while` → вертикаль возврата `xL` этого цикла;
- `return` (режим `line`) → полоса `xRet` справа от всего содержимого схемы, которая спускается до уровня над «Концом» и входит влево в ось. Первый (самый верхний) `return` создаёт полосу, остальные сливаются с ней.

Маршрут: от конца отрезка перехода (или от вершины ромба в особом случае из 7.3) горизонтально до вертикали цели, `arrow: true`, `endsOn: 'line'`. Подпись «да» в особом случае ставится как у обычного бокового выхода.

**Пара соединителей** — во всех остальных случаях, а также если прямой маршрут пересекает или касается любой линии или символа (кроме конечной точки на целевой вертикали). Исходный соединитель — в зарезервированном месте под отрезком перехода (или в конце горизонтального отрезка `hStub` от вершины ромба). Целевой соединитель стоит слева от целевой вертикали на расстоянии `hStub`; от его правой точки — горизонтальная линия вправо до вертикали, `arrow: true`, `endsOn: 'line'`. Целевые места («посадочные отрезки») — вертикальные отрезки оси:

| переход | посадочный отрезок |
|---|---|
| `break` цикла | ось сразу под точкой выхода из цикла (внутри фрейма цикла) |
| `continue` | ось сразу под телом цикла (до линии возврата / нижней границы / условия `do-while`) |
| `break` из `switch` | ось сразу под слиянием `switch` |
| `fallthrough` | начало колонки i+1, сразу под подписью |
| `return` (`line`) | ось сразу над «Концом» |

Несколько целевых соединителей на одном посадочном отрезке стоят друг под другом с шагом `0.5a + mergeOffset`. Метки — числа `1, 2, …`, одна пара на переход, сквозная нумерация по схеме в порядке обхода. Протяжённость фрейма учитывает соединители до вычисления полос `xL`/`xR`.

Точная геометрия (`D = connectorD`):
- **Исходный соединитель.** Фрейм перехода: линия от `(axis, 0)` до `(axis, vGap/2)` (`endsOn: 'symbol'`), соединитель с габаритом `(axis − D/2, vGap/2, D, D)`. Высота фрейма `vGap/2 + D`, выхода нет.
- **Посадочный отрезок** с `k` целевыми соединителями — участок оси длиной `L = mergeOffset + k·(D + mergeOffset)`. Если `k = 0`, посадочного отрезка нет (`L = 0`). Соединитель `j` (с 0) имеет центр на `y = top + mergeOffset + j·(D + mergeOffset) + D/2` и габарит `(axis − hStub − D, cy − D/2, D, D)`. Линия подачи — от `(axis − hStub, cy)` до `(axis, cy)`, `arrow: true`, `startsOn: 'symbol'`, `endsOn: 'line'`. Сам участок оси — часть сквозной линии, на которую эти подачи сливаются.
- **Посадочный отрезок без входящей линии сверху** (тело цикла без выхода, `switch` без выхода, «Конец», в который ведут только переходы). Первый соединитель ставится на саму ось: габарит `(axis − D/2, top, D, D)`, и линия оси начинается от его нижней точки (`startsOn: 'symbol'`). Остальные `k − 1` соединителей подаются слева, как обычно, начиная ниже первого. Длина отрезка `L = D + (k − 1)·(D + mergeOffset) + mergeOffset`. Линия никогда не начинается «из ниоткуда»: `startsOn: 'free'` означает только продолжение другой линии.

### 7.8 Идентификаторы элементов

- Символы: `start`, `end`; символ блока — `sym-<blockId>`; части «Границы цикла» — `sym-<blockId>-open`, `sym-<blockId>-close`; комментарий — `cmt-<blockId>`; соединители — `conn-<n>-src`, `conn-<n>-dst`.
- Линии: `ln-1, ln-2, …` в порядке добавления в итоговый `Layout`.
- Порядок массивов `symbols`, `lines`, `labels` детерминирован: в порядке обхода модели сверху вниз.
- После раскладки всё содержимое сдвигается так, чтобы минимальные `x` и `y` по символам, линиям и подписям равнялись 0. Ширина подписи оценивается через `measurer`, высота — `fontSize`.

**Тело цикла без выхода** (заканчивается переходом). Если в цикл ведут `continue` через соединители, возвратная линия (`for`/`while`) или линия к нижней границе / условию начинается от соединителя на оси (см. «Посадочный отрезок без входящей линии сверху»). Если таких нет, её начало — точка слияния самого нижнего прямого `continue` на `xL`. Если `continue` нет вовсе, возвратная линия не рисуется.

**Итерации.** Раскладка выполняется проходами. Проход 1 считает все разрешённые переходы прямыми. После раскладки каждый прямой маршрут проверяется на пересечения; провалившиеся помечаются «через соединители», и раскладка повторяется с учётом пометок. Пометки только добавляются, поэтому процесс сходится не более чем за `число переходов + 1` проходов.

### 7.9 Точки вставки (для редактора)

`Layout` дополняется полем `slots: LayoutSlot[]` (в `geometry/types.ts`):

```ts
export interface LayoutSlot {
  ownerId: string;            // как в SlotRef (раздел 13)
  field: ContainerField;
  index: number;
  x: number; y: number;       // точка на линии потока, мм, в тех же координатах, что и всё остальное
}
```

- Слот `(owner, field, i)` означает «вставить перед i-м блоком контейнера» (`i = n` — в конец).
- Точка слота лежит **на вертикальном отрезке линии потока** (`role: 'flow'`), по которому управление идёт к месту вставки (единственное исключение — ветка `then`, состоящая из одного перехода, который выходит прямо из вершины ромба (7.3, последняя строка): её входной слот — в середине горизонтального отрезка от вершины): для `i < n` — на линии, входящей в i-й блок контейнера, для `i = n` — на линии, выходящей из последнего блока контейнера к его концу; для пустого контейнера — на линии, проходящей через пустую ветку/тело. Если отрезок длиннее `1 мм`, точка — в его середине по вертикали.
- Слоты создаются только для достижимых мест: `i = n` — только если последовательность до этого места имеет нормальный выход. Для каждого `SlotRef`, возвращаемого `allSlots(doc, schemeId)` (раздел 13) и достижимого, в `layout.slots` ровно один слот; и наоборот.
- Слоты разных `SlotRef` не совпадают: расстояние между точками > 1 мм.
- Слоты не влияют на геометрию и не рисуются в SVG; `checkLayout` их не проверяет. Порядок — в порядке обхода модели.
- Если два контейнера имеют общий участок линии (например, конец тела `if` и место сразу после `if`), точки слотов всё равно различны: используются разные отрезки (до точки слияния и после неё).

## 8. SVG (`render/svg.ts`)

```ts
export function renderSvg(layout: Layout, opts?: { padding?: number }): string;
```

- Корень: `<svg xmlns="http://www.w3.org/2000/svg" width="{W}mm" height="{H}mm" viewBox="{-p} {-p} {W} {H}">`, где `p = padding ?? 5`, `W = width + 2p`, `H = height + 2p`.
- Числа — не более 3 знаков после запятой, без хвостовых нулей.
- Символы — `<path>` по контуру из `shapes.ts`, `fill="none"`, `stroke="#000"`, `stroke-width="0.5"`. У «Предопределённого процесса» — две дополнительные вертикальные линии. У комментария — скобка «[».
- Линии — `<polyline>` с `fill="none"`; штриховые — `stroke-dasharray="3 1.5"`, толщина `0.25`. Стрелка — открытая, `<polyline>` из трёх точек (задняя левая, остриё, задняя правая), толщина основной линии, `stroke-linejoin="round"`. Остриё — ровно в последней точке линии (на осевой целевой линии или контура символа), задние точки — на `arrowLength` назад вдоль последнего отрезка с боковым смещением ±`arrowHalfWidth`. Скругление соединения имеет радиус `lineWidth/2`, поэтому наконечник доходит до целевой линии на полную толщину и не выступает за её дальний край. «Митра» не годится: при остром угле она либо пробивает линию насквозь (остриё в последней точке), либо даёт визуальный зазор (остриё отодвинуто — последние ~0,5 мм тоньше 0,2 мм и при отрисовке пропадают).
- Текст — `<text>` с `font-family="'GOST type B', 'GOST Type BU', 'ISOCPEUR', sans-serif"`, `font-size="{fontSize}"`, `font-style="italic"`; строки символа центрируются (`text-anchor="middle"`) по правилам 4.5. Специальные символы XML экранируются.
- Порядок элементов детерминирован: символы → линии → подписи, в порядке массивов `Layout`.

## 9. Проверки (`checks/`)

`rules.ts` экспортирует `RULES: Rule[]`:

```ts
export interface Rule {
  id: string;                 // 'GOST-4.2.1-ARROW'
  clause: string;             // '4.2.1'
  title: string;              // на русском
  check(layout: Layout, measurer: TextMeasurer): Diagnostic[];
}
export function checkLayout(layout: Layout, measurer?: TextMeasurer): Diagnostic[];
```

| id | пункт | что проверяет | severity |
|---|---|---|---|
| `GOST-4.1.3-SIZE` | 4.1.3 | основные символы `b × a`; терминатор `b × 0.5a`; соединитель `0.5a × 0.5a`; `b = 1.5a` | error |
| `GOST-4.2-ORTHO` | 3.3.1.1 | все отрезки горизонтальны или вертикальны, у линии ≥ 2 точек, без нулевых отрезков; соседние отрезки линии поворачивают на 90° (не продолжают друг друга по той же оси и не идут назад) | error |
| `GOST-LINE-ENDPOINTS` | 3.3.1.1 | `startsOn`/`endsOn: 'symbol'` — точка совпадает с одной из точек подключения (`anchors`) какого-либо символа; `'line'` — точка лежит на отрезке другой линии; `endsOn: 'free'` — ровно одна другая линия начинается в этой точке с `startsOn: 'free'`, и наоборот | error |
| `GOST-FLOW-CONNECTED` | 3.3.1.1 | входящие/исходящие линии `flow` в точках подключения: `start` — 0 вх., 1 исх.; прочие терминаторы — ≥ 1 вх., 0 исх.; соединитель — (1 вх., 0 исх.) или (0 вх., 1 исх.); остальные символы, кроме комментария, — ≥ 1 вх. и ≥ 1 исх.; комментарий — ровно одна линия `comment`, оканчивающаяся в его левой точке, и ни одной линии `flow` в его точках подключения | error |
| `GOST-4.2.1-ARROW` | 4.2.1 | у линии `flow` с любым отрезком справа налево или снизу вверх `arrow = true` | error |
| `GOST-4.2.2-CROSS` | 4.2.2 | отрезки разных линий не пересекаются и не накладываются; допускается только касание в точке, где линия `endsOn: 'line'`/`startsOn: 'line'` или где конец одной совпадает с началом другой | error |
| `GOST-SYMBOL-OVERLAP` | 4.1 | габариты символов не пересекаются | error |
| `GOST-LINE-THROUGH-SYMBOL` | 4.2.4 | никакой отрезок не проходит через внутренность символа: для `data` — через внутренность параллелограмма по его фактическому контуру (точки подключения лежат на наклонных сторонах), для остальных фигур — через внутренность габарита | error |
| `GOST-4.2.3-MERGE` | 4.2.3 | никакие две линии с `endsOn: 'line'` не заканчиваются в одной точке | error |
| `GOST-4.3.1-LABELS` | 4.3.1 | у каждого ромба число подписей с `forSymbolId` = `expectedExitLabels` | error |
| `GOST-3.4.1-CONNECTORS` | 3.4.1 | каждая метка соединителя встречается ровно у двух соединителей | error |
| `GOST-3.4.2-START` | 3.4.2 | ровно один символ с id `start` | error |
| `GOST-LABEL-OVERLAP` | 4.3.1 | прямоугольник каждой подписи (`TextLabel`: ширина по `measurer`, высота `fontSize` над базовой линией, сдвиг по `anchor`) не пересекает ни габарит символа, ни отрезок линии, ни прямоугольник другой подписи | error |
| `GOST-TEXT-FIT` | 4.1.3 | каждая строка текста помещается в `innerSpan` | warning |

Сравнение координат — с допуском `1e-6`.

## 10. Публичный API (`src/index.ts`)

```ts
export * from './model/types';
export { DEFAULT_SETTINGS } from './model/defaults';
export { parse } from './dsl/parser';            // (text) => ParseResult
export { print } from './dsl/printer';           // (doc) => string
export { toJSON, fromJSON } from './json/json';  // (doc) => string; (json) => ParseResult
export { validateDocument } from './model/validate';
export { layoutScheme } from './layout';         // (doc, schemeId, measurer?) => Layout
export { renderSvg } from './render/svg';
export { checkLayout, RULES } from './checks/rules';
export { gostMeasurer } from './text/measure';
export type * from './geometry/types';
export * from './edit';                          // раздел 13: applyEdit, findNode, allSlots, …
```

## 11. Тесты

- Юнит-тесты на каждый модуль.
- `test/fixtures/*.gost`: для каждого — разбор без ошибок, `print(parse)` равен исходнику, раскладка каждой схемы проходит `checkLayout` без ошибок, SVG совпадает с golden-снапшотом.
- Генеративный тест (fast-check): случайные корректные документы глубиной ≤ 4 (переходы только в допустимом контексте, без недостижимого кода) → round-trip DSL и `checkLayout` без ошибок для каждой схемы.

## 13. Операции редактирования (`src/edit/`)

Структурное редактирование модели — общее для веб-редактора (этап 2) и MCP (этап 5). Чистые функции без побочных эффектов: входной документ не изменяется, неизменённые поддеревья переиспользуются (structural sharing).

```ts
export type ContainerField = 'body' | 'then' | 'else' | 'default';

// Место в контейнере. ownerId — id схемы (field 'body'), блока if ('then' | 'else'),
// цикла ('body'), switch ('default') или варианта SwitchCase ('body').
export interface SlotRef { ownerId: string; field: ContainerField; index: number }

export type NewBlock =
  | { kind: 'process' | 'input' | 'output' | 'call'; text: string }
  | { kind: 'if'; cond: string; withElse?: boolean }
  | { kind: 'for'; header: string }
  | { kind: 'while' | 'do-while'; cond: string }
  | { kind: 'switch'; expr: string; cases: string[]; withDefault?: boolean }
  | { kind: 'break' } | { kind: 'continue' }
  | { kind: 'return'; text?: string };

export type EditOp =
  | { op: 'insert'; at: SlotRef; block: NewBlock }
  | { op: 'delete'; id: string }                          // блок или вариант switch
  | { op: 'move'; id: string; to: SlotRef }               // блок
  | { op: 'setText'; id: string; text: string }           // главный текст узла (см. ниже)
  | { op: 'setAttr'; id: string; attr: 'comment' | 'pageBreak' | 'invert' | 'fallthrough' | 'startText' | 'endText';
      value: string | boolean | null }                     // null / false — убрать
  | { op: 'setElse'; id: string; present: boolean }       // if
  | { op: 'setDefault'; id: string; present: boolean }    // switch
  | { op: 'insertCase'; switchId: string; index: number; value: string }
  | { op: 'setSetting'; key: keyof DocumentSettings; value: DocumentSettings[keyof DocumentSettings] }
  | { op: 'setTitle'; title: string | null }
  | { op: 'insertScheme'; index: number; kind: 'algorithm' | 'function'; name: string }
  | { op: 'deleteScheme'; id: string };

export type EditResult =
  | { ok: true; doc: GostDocument; newIds: string[] }      // newIds — id созданных узлов в порядке обхода
  | { ok: false; diagnostics: Diagnostic[] };              // документ не меняется

export function applyEdit(doc: GostDocument, op: EditOp): EditResult;
export function findNode(doc: GostDocument, id: string): NodeInfo | undefined;
export function allSlots(doc: GostDocument, schemeId: string): SlotRef[];          // в порядке обхода
export function validMoveTargets(doc: GostDocument, id: string): SlotRef[];        // слоты, куда move допустим
export function pathOf(doc: GostDocument, id: string): number[] | undefined;
export function nodeAtPath(doc: GostDocument, path: number[]): string | undefined; // id
```

`NodeInfo = { kind: 'scheme' | 'block' | 'case'; schemeId: string; node: Scheme | Block | SwitchCase; parent?: SlotRef; switchId?: string }` — `parent` есть только у блока (его место в контейнере), `switchId` — только у варианта.

`ContainerField` и `SlotRef` объявляются в `model/types.ts` (их использует и `geometry/types.ts`), `edit/` их реэкспортирует.

Правила:
- **Корректность гарантируется.** Результат каждой операции проходит `validateDocument`; если появляются ошибки, операция отклоняется (`ok: false`) с этими диагностиками, документ не меняется. Так пользователь и нейросеть не могут получить схему, нарушающую правила (например, перенести `прервать` за пределы цикла).
- Собственные ошибки операций: `EDIT-NOT-FOUND` (нет узла), `EDIT-BAD-SLOT` (нет такого контейнера или индекс вне `0..n`), `EDIT-WRONG-KIND` (операция неприменима к узлу), `EDIT-MOVE-INTO-SELF` (перенос блока внутрь самого себя), `EDIT-LAST-CASE` (удаление последнего варианта), `EDIT-LAST-SCHEME` (удаление последней схемы). Сообщения — на русском.
- `setText`: process/input/output/call/return — `text` (для return пустая строка убирает текст); if/while/do-while — `cond`; for — `header`; switch — `expr`; вариант — `value`; схема — `name`.
- `move`: `to` задаётся в нумерации **текущего** документа (до переноса) — так же, как `allSlots` и `layout.slots`: «поставить перед блоком, который сейчас стоит на месте `to.index`». Если блок стоит в том же контейнере на месте `k`, то слоты `k` и `k + 1` означают его же место (успешная операция, возвращается тот же объект документа), а для `to.index > k + 1` блок оказывается перед бывшим `to.index`-м блоком (итоговый индекс `to.index − 1`).
- **ID.** Id существующих узлов не меняются. Новые узлы получают id `b<N>` (схемы — `s<N>`), где `N` — следующее число после максимального числового суффикса среди всех id документа данного вида; новые узлы нумеруются в порядке обхода.
- Новые блоки создаются с пустыми телами (`then: []`, `body: []`, у `switch` — по варианту на каждую строку `cases` с пустыми телами; `withElse` → `else: []`, `withDefault` → `default: []`).
- `pathOf`/`nodeAtPath` — путь индексов от документа: `[индекс схемы, …]`, где каждый следующий шаг — индекс в порядке «детей» узла: у `if` сначала блоки `then`, затем `else`; у `switch` — варианты, затем блоки `default`; у варианта — блоки тела. Нужны, чтобы сохранять выделение при повторном разборе текста (id после разбора меняются).

## 12. Открытые вопросы и отложенное

| # | Вопрос | Когда |
|---|---|---|
| 1 | Пропорции фигур в `profile.ts` (терминатор, параллелограмм, шестиугольник, «Граница цикла», вертикали «Предопределённого процесса») взяты из практики ГОСТ 19.003-80; сверить с его чертежами. | до релиза |
| 2 | `gostMeasurer` считает ширину по таблице ГОСТ 2.304, а SVG пока рисуется подставным шрифтом (обычно Arial) — текст выглядит уже, чем рассчитан, и переносы вроде «Вывод» / «b» кажутся лишними. Встроить свободный шрифт ГОСТ 2.304 тип Б и измерять по его реальным метрикам. | этап 3 |
| 3 | `fromJSON` не снимает BOM в начале строки. | при работе над MCP (этап 5) |
| 4 | Пустое место под ромбом, когда ветка «да» из нескольких инструкций уходит вправо и заканчивается переходом: фрейм занимает высоту колонки целиком. Возможное решение — «профиль» фрейма вместо габарита. | после этапа 2 |
| 5 | Импорт Python: `break` внутри `match` относится к циклу, а в модели — к `switch`. Импортёр должен это учитывать. | этап 4 |
