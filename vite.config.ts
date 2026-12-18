import { readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * `virtual:asset-manifest`: the list of files in public/assets (paths relative to it).
 * The game loads optional art and sounds only if they are listed, so a missing file
 * is skipped (or replaced by a placeholder) without a 404. New files are picked up
 * by the dev server and by the next build, with no code change.
 */
function assetManifest(): Plugin {
  const id = 'virtual:asset-manifest';
  const resolved = `\0${id}`;
  const root = resolve('public/assets');
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [relative(root, join(dir, e.name)).split(sep).join('/')]));
  return {
    name: 'asset-manifest',
    resolveId: (source) => (source === id ? resolved : null),
    load: (moduleId) => (moduleId === resolved ? `export default ${JSON.stringify(walk(root).sort())};` : null),
    configureServer(server) {
      const refresh = (file: string) => {
        if (!file.startsWith(root)) return;
        const mod = server.moduleGraph.getModuleById(resolved);
        if (mod) server.moduleGraph.invalidateModule(mod);
      };
      server.watcher.on('add', refresh);
      server.watcher.on('unlink', refresh);
    },
  };
}

export default defineConfig({
  // Relative URLs so dist/ runs from any static host or sub-folder.
  base: './',
  plugins: [assetManifest()],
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
