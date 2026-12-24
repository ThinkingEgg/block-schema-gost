import cUrl from 'tree-sitter-c/tree-sitter-c.wasm?url';
import cppUrl from 'tree-sitter-cpp/tree-sitter-cpp.wasm?url';
import { convertCFamily } from './cMapper';
import { parseSource } from './runtime';
import type { ImportResult } from './types';

export function importCFamily(source: string, language: 'c' | 'cpp'): Promise<ImportResult> {
  return parseSource(source, language === 'c' ? cUrl : cppUrl, (root) =>
    convertCFamily(root, language),
  );
}
