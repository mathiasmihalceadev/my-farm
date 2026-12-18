import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs so dist/ runs from any static host or sub-folder.
  base: './',
  build: {
    outDir: 'dist',
    // public/assets is the game's asset folder; keep Vite's bundle apart from it.
    assetsDir: 'bundle',
    chunkSizeWarningLimit: 2000,
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
