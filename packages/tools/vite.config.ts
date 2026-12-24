import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@gost/core': fileURLToPath(new URL('../core/src/index.ts', import.meta.url)) },
  },
  build: {
    target: 'node24',
    ssr: 'src/cli.ts',
    rolldownOptions: {
      external: [/^node:/, /^@modelcontextprotocol\//, /^zod(\/|$)/],
      output: {
        entryFileNames: 'cli.js',
        banner: (chunk) => (chunk.isEntry ? '#!/usr/bin/env node' : ''),
      },
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});
