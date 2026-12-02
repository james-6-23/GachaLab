import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/healthz': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'es2023',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        admin: resolve(import.meta.dirname, 'admin.html'),
      },
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'data-historical',
              test: /src\/data\/historical\//,
              priority: 30,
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
