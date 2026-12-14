import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: { environment: 'jsdom', setupFiles: ['./src/test/setup.js'], css: false },
  server: {
    // The API runs on port 4000 in development; the browser sees one origin, so the
    // same-site session cookie works.
    proxy: { '/api': 'http://localhost:4000' },
  },
});
