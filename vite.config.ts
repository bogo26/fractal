import { defineConfig } from 'vite';

// `base` is relative so the build works on GitHub Pages under /<repo>/ and locally.
export default defineConfig({
  base: './',
  build: { target: 'es2022' },
  server: { host: true },
});
