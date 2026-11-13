import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Design-preview server (UI/UX direction review only). NOT part of the production build: the app's
 * `vite build` uses apps/web/index.html, and this config's root is `design-preview/`, which nothing
 * in `src/` imports. Fictional, static data; no API calls.
 *   npx vite --config vite.preview.config.ts
 */
export default defineConfig({
  root: 'design-preview',
  plugins: [react(), tailwindcss()],
  server: { port: 5181, strictPort: true, host: '127.0.0.1' },
});
