import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Three builds, so the scripts Chrome loads directly never share chunks:
 *   vite build                    → popup (+ public/ files), empties dist/
 *   vite build --mode content     → dist/content.js     (single self-contained IIFE)
 *   vite build --mode background  → dist/background.js  (single self-contained IIFE)
 * Content scripts cannot use `import`, so splitting them would break the figma.com box.
 */
export default defineConfig(({ mode }) => {
  if (mode === 'content' || mode === 'background') {
    return {
      publicDir: false,
      build: {
        outDir: 'dist',
        emptyOutDir: false,
        copyPublicDir: false,
        rollupOptions: {
          input: resolve(__dirname, `src/${mode}.ts`),
          output: {
            format: 'iife',
            entryFileNames: `${mode}.js`,
            inlineDynamicImports: true,
          },
        },
      },
    };
  }

  return {
    plugins: [react()],
    optimizeDeps: {
      exclude: ['@jsquash/avif'],
    },
    worker: {
      format: 'es',
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          popup: resolve(__dirname, 'popup.html'),
        },
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
        },
      },
    },
  };
});
