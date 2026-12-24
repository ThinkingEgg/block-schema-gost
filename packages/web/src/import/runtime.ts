import { Language, Parser, type Node } from 'web-tree-sitter';
import runtimeUrl from 'web-tree-sitter/web-tree-sitter.wasm?url';
import { MAX_SOURCE_BYTES, type ImportResult } from './types';

let runtime: Promise<void> | undefined;
const languages = new Map<string, Promise<Language>>();

async function loadLanguage(url: string): Promise<Language> {
  runtime ??= Parser.init({ locateFile: () => runtimeUrl }).catch((error) => {
    runtime = undefined;
    throw error;
  });
  await runtime;
  let language = languages.get(url);
  if (!language) {
    language = Language.load(url).catch((error) => {
      languages.delete(url);
      throw error;
    });
    languages.set(url, language);
  }
  return language;
}

/** Грамматики общие для сеанса, дерево и парсер принадлежат одному импорту. */
export async function parseSource(
  source: string,
  grammarUrl: string,
  convert: (root: Node) => ImportResult,
): Promise<ImportResult> {
  if (!source.trim()) throw new Error('Вставьте код или выберите непустой файл.');
  if (new TextEncoder().encode(source).length > MAX_SOURCE_BYTES) {
    throw new Error('Размер исходного кода превышает 256 КиБ.');
  }
  const language = await loadLanguage(grammarUrl);
  const parser = new Parser();
  try {
    parser.setLanguage(language);
    const tree = parser.parse(source);
    if (!tree) throw new Error('Не удалось разобрать исходный код.');
    try {
      return convert(tree.rootNode);
    } finally {
      tree.delete();
    }
  } finally {
    parser.delete();
  }
}
