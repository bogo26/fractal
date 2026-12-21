import { defineConfig } from 'vite';

// `base` is relative so the build works on GitHub Pages under /<repo>/ and locally.
export default defineConfig({
  base: './',
  // Shown in Settings and in error messages, to tell which build a device is running.
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ')) },
  build: { target: 'es2022' },
  server: { host: true },
});
