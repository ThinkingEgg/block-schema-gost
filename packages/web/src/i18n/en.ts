import type { ru } from './ru';

type RuKey = keyof typeof ru;

type PlaceholderOf<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | PlaceholderOf<Rest>
  : never;

/** Английский словарь интерфейса: те же ключи и плейсхолдеры, что и в `ru.ts`. */
export const en = {
  'app.name': 'GOST diagrams',
  'app.title': '{dirty}{name} — GOST diagrams',
  'app.dirtyMark': '• ',
  'print.layoutError': 'Scheme “{name}”: {reason}.',
  'print.tryA3': 'Try A3 paper size.',

  'palette.label': 'Insert',
  'palette.inside': 'Shift — inside the selected block',
  'block.process': 'Process',
  'block.input': 'Input',
  'block.output': 'Output',
  'block.call': 'Call',
  'block.if': 'If',
  'block.for': 'For',
  'block.while': 'While',
  'block.do-while': 'Do while',
  'block.switch': 'Switch',
  'block.break': 'Break',
  'block.continue': 'Continue',
  'block.return': 'Return',

  'props.title': 'Properties',
  'props.text': 'Text',
  'props.returnValue': 'Return value',
  'props.comment': 'Comment',
  'props.pageBreak': 'Page break',
  'props.cond': 'Condition',
  'props.header': 'Loop header',
  'props.hasElse': 'Has “else” branch',
  'props.invert': 'Swap branches',
  'props.expr': 'Expression',
  'props.variants': 'Cases',
  'props.variantValue': 'Value',
  'props.fallthrough': 'fallthrough',
  'props.addVariant': 'Add case',
  'props.removeVariant': 'Remove case',
  'props.name': 'Name',
  'props.startText': 'Start text',
  'props.endText': 'End text',
  'props.deleteScheme': 'Delete scheme',
  'props.delete': 'Delete',
  'props.moveUp': 'Move up',
  'props.moveDown': 'Move down',

  'toolbar.label': 'File and editing',
  'file.new': 'New',
  'file.open': 'Open',
  'file.save': 'Save',
  'file.saveAs': 'Save as',
  'file.dirty': 'Unsaved changes',
  'file.watchHint': 'File change tracking is available in Chrome and Edge.',
  'examples.menu': 'Examples',
  'examples.menuLabel': 'Example documents',
  'examples.branching': 'Branching: sign of a number',
  'examples.loop': 'Loop: sum of elements',
  'examples.function': 'Function: factorial',
  'examples.switch': 'Switch: grade by score',

  'import.button': 'Import',
  'import.buttonTitle': 'Import a scheme from source code',
  'import.title': 'Import scheme',
  'import.language': 'Language',
  'import.language.python': 'Python',
  'import.language.c': 'C',
  'import.language.cpp': 'C++',
  'import.languageHint':
    'When you pick a file, the language is detected from its extension; you can change it manually.',
  'import.description':
    'Choose a .py, .c, .cpp, .cc, .cxx, .h or .hpp file in UTF-8, or paste code (up to 256 KiB).',
  'import.file': 'Source code file',
  'import.fileChosen': 'Selected file: {name}',
  'import.source': 'Source code',
  'import.sourcePlaceholder': 'Paste source code…',
  'import.sizeHint': 'Up to 256 KiB',
  'import.convert': 'Convert',
  'import.converting': 'Converting…',
  'import.open': 'Open scheme',
  'import.opening': 'Opening scheme…',
  'import.cancel': 'Cancel',
  'import.result': 'Conversion result',
  'import.warnings': 'Warnings',
  'import.warningsEmpty': 'No warnings.',
  'import.warningLine': 'Line {line}: {message}',
  'import.preview': 'DSL preview',
  'import.errorEmpty': 'Paste source code or choose a non-empty file.',
  'import.errorFileType': 'Choose a file with a .py, .c, .cpp, .cc, .cxx, .h or .hpp extension.',
  'import.errorFileSize': 'The file is larger than 256 KiB — reduce the source code.',
  'import.errorSourceSize': 'The source code is larger than 256 KiB — reduce it.',
  'import.errorEncoding': 'The file is not UTF-8 encoded.',
  'import.errorRead': 'Could not read the file: {reason}',
  'import.errorConvert': 'Could not convert the code: {reason}',
  'import.errorResult': 'The converter returned an invalid result.',
  'import.errorOpen': 'Could not open the scheme: {reason}',

  'edit.undo': 'Undo (Ctrl+Z)',
  'edit.redo': 'Redo (Ctrl+Shift+Z)',

  'settings.menu': 'Settings',
  'settings.title': 'Title',
  'settings.titlePlaceholder': 'untitled',
  'settings.notation': 'Notation',
  'settings.notation.math': 'mathematical',
  'settings.notation.code': 'code',
  'settings.returnStyle': 'Return',
  'settings.returnStyle.line': 'line',
  'settings.returnStyle.terminator': 'terminator',
  'settings.size': 'Symbol size',
  'settings.size.auto': 'auto',
  'settings.language': 'Keyword language',
  'settings.language.ru': 'Russian',
  'settings.language.en': 'English',
  'settings.uiLanguage': 'Interface language',
  'settings.uiLanguage.ru': 'Russian',
  'settings.uiLanguage.en': 'English',

  'export.menu': 'Export',
  'export.menuLabel': 'Export active scheme',
  'export.svg': 'SVG',
  'export.png': 'PNG (300 dpi)',
  'export.svgTitle': 'Download active scheme as SVG',
  'export.pngTitle': 'Download active scheme as PNG 300 dpi',
  'export.pdf': 'PDF — whole document',
  'export.pdfTitle': 'Download whole document as PDF',
  'export.pdfFailed': 'Could not export PDF: {reason}',
  'export.defaultName': 'scheme',
  'export.invalid': 'The text contains errors — fix them to export the current scheme.',
  'export.busy': 'Exporting…',
  'export.preparing': 'Preparing file…',
  'export.tooLarge': 'The scheme is too large to export as PNG 300 dpi.',
  'export.failed': 'Could not export the scheme: {reason}',
  'export.changed': 'The document changed during export — try exporting again.',

  'pdf.title': 'Export to PDF',
  'pdf.description': 'Whole document: all schemes with print options.',
  'pdf.paper': 'Paper size',
  'pdf.frame': 'ESKD frame',
  'pdf.titleBlock': 'Title block',
  'pdf.field.title': 'Title',
  'pdf.field.designation': 'Designation',
  'pdf.field.author': 'Author',
  'pdf.field.reviewer': 'Reviewed by',
  'pdf.field.organization': 'Organization',
  'pdf.submit': 'Download PDF',
  'pdf.preparing': 'Preparing PDF…',
  'pdf.cancel': 'Cancel',

  'text.label': 'Text (DSL)',
  'canvas.schemes': 'Schemes',
  'canvas.label': 'Scheme',
  'zoom.label': 'Zoom',
  'zoom.out': 'Zoom out',
  'zoom.in': 'Zoom in',
  'zoom.actual': '100%',
  'zoom.fit': 'Fit width',
  'splitter.label': 'Resize panes',

  'banner.textErrors': 'The text contains errors — showing the last valid version of the scheme.',
  'banner.external': 'The file was changed externally, and the editor has unsaved edits.',
  'banner.reload': 'Reload from disk',
  'banner.keep': 'Keep my version',

  'notice.close': 'Close',
  'notice.externalLoaded': 'The file was changed externally — a new version has been loaded.',
  'notice.restored': 'An unsaved document has been restored.',
  'notice.fixTextFirst': 'Fix the errors in the text first.',
  'notice.editRejected': 'The operation was rejected.',
  'notice.saved': 'Saved: {name}.',
  'notice.downloaded': 'File downloaded: {name}.',
  'notice.saveFailed': 'Could not save the file: {reason}',
  'notice.openFailed': 'Could not open the file: {reason}',
  'notice.exampleLoaded': 'Loaded example “{name}”.',
  'notice.imported': 'Scheme opened as a new document “{name}”.',
  'notice.failed': 'Error: {reason}',
  'notice.unknownError': 'unknown error',
  'confirm.discard': 'There are unsaved changes. Continue?',

  'diag.title': 'Diagnostics',
  'diag.toggle': 'Collapse or expand the diagnostics panel',
  'diag.summary': 'errors: {errors}, warnings: {warnings}',
  'diag.textErrors': 'Text errors',
  'diag.layoutWarnings': 'Layout warnings',
  'diag.internal': 'internal layout error',
  'diag.none': 'No issues.',
  'diag.noPosition': 'no text position',
} as const satisfies Record<RuKey, string>;

type SamePlaceholders<K extends RuKey> = [PlaceholderOf<(typeof ru)[K]>] extends [
  PlaceholderOf<(typeof en)[K]>,
]
  ? [PlaceholderOf<(typeof en)[K]>] extends [PlaceholderOf<(typeof ru)[K]>]
    ? true
    : false
  : false;

type PlaceholderMismatch = {
  [K in RuKey]: SamePlaceholders<K> extends true ? never : K;
}[RuKey];

/**
 * Проверка на этапе компиляции: набор `{плейсхолдеров}` каждой английской строки
 * должен совпадать с русской. При расхождении тип станет `never` и присваивание упадёт.
 */
export const enPlaceholdersMatch: [PlaceholderMismatch] extends [never] ? true : never = true;
