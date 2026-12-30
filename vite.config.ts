import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: 'client',
  // Relative addresses keep the game working behind a proxy that puts it in a subfolder.
  base: './',
  define: { __VERSION__: JSON.stringify(process.env.VERSION?.replace(/^v\.?/, '') || 'unknown') },
  build: { outDir: '../dist', emptyOutDir: true },
  test: { root: '.' },
});
