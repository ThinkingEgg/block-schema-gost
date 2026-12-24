import grammarUrl from 'tree-sitter-python/tree-sitter-python.wasm?url';
import { convertPython } from './pythonMapper';
import { parseSource } from './runtime';
import type { ImportResult } from './types';

export function importPython(source: string): Promise<ImportResult> {
  return parseSource(source, grammarUrl, convertPython);
}
