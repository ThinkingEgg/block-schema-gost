import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

function normalizeBase(raw: string | undefined): string {
  const value = raw?.trim();
  if (value === undefined || value === '' || value === '/') return '/';
  const withLeading = value.startsWith('/') ? value : `/${value}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export default defineConfig({
  // Для GitHub Pages в подкаталоге: VITE_BASE_PATH=/<repo>/ (по умолчанию корень /).
  base: normalizeBase(process.env.VITE_BASE_PATH),
  plugins: [react()],
  resolve: {
    // @gost/core подключается как TypeScript-исходник. Прямой путь вместо символической связи
    // node_modules/@gost/core: на Windows связь (junction) не разрешается сборщиком.
    alias: {
      '@gost/core': fileURLToPath(new URL('../core/src/index.ts', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
  },
});
