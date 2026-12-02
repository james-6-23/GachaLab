import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    target: 'es2023',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'data-historical',
              test: /src\/data\/historical\//,
              priority: 20,
            },
            {
              name: 'data-i18n',
              test: /src\/data\/i18n\//,
              priority: 20,
            },
            {
              name: 'data-tables',
              test: /src\/data\/(reserves|names|world|wishes|abilities)\.ts/,
              priority: 15,
            },
          ],
        },
      },
    },
  },
});
