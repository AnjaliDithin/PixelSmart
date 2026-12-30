import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    exclude: ['@jsquash/avif'],
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 4101,
    proxy: {
      '/v1': 'http://localhost:4100',
    },
  },
});
