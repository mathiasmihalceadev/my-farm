import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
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
    load: (moduleId) => (moduleId === resolved ? `export default ${JSON.stringify([...walk(root), ...ATLAS_FILES].sort())};` : null),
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

/** The atlases the build packs: each folder of small PNGs becomes one picture and a Phaser JSON-hash atlas. */
const ATLASES = [
  { name: 'items', dir: 'public/assets/items' },
  // the journal's ink sketches (v0.4): fewer requests, and the hosted build stays under its file limit
  { name: 'journal', dir: 'public/assets/sprites/journal' },
];

/** Files the atlases add to the asset folder (served by the dev server, written by the build). */
const ATLAS_FILES = ATLASES.flatMap((a) => [`atlas/${a.name}.png`, `atlas/${a.name}.json`]);

/**
 * A folder of PNGs (the item icons, the journal sketches) packed into one picture and a Phaser JSON-hash
 * atlas, so the game makes one request instead of one per file. Each cell is one picture with a 1 px
 * transparent gap, so nothing bleeds when it is scaled or turned. The PNGs stay the source of truth:
 * adding one to its folder is all it takes.
 */
function packedAtlas(name: string, folder: string): Plugin {
  const dir = resolve(folder);
  let cache: { key: string; png: Buffer; json: string } | null = null;
  const build = () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
    const key = files.map((f) => `${f}:${statSync(join(dir, f)).mtimeMs}`).join('|');
    if (cache?.key === key) return cache;
    const icons = files.map((f) => ({ name: f.slice(0, -4), png: PNG.sync.read(readFileSync(join(dir, f))) }));
    const cw = Math.max(1, ...icons.map((i) => i.png.width)) + 1;
    const ch = Math.max(1, ...icons.map((i) => i.png.height)) + 1;
    const cols = Math.max(1, Math.ceil(Math.sqrt(icons.length)));
    const out = new PNG({ width: cols * cw, height: Math.max(1, Math.ceil(icons.length / cols)) * ch });
    const frames: Record<string, unknown> = {};
    icons.forEach(({ name: n, png }, i) => {
      const x = (i % cols) * cw;
      const y = Math.floor(i / cols) * ch;
      PNG.bitblt(png, out, 0, 0, png.width, png.height, x, y);
      const size = { w: png.width, h: png.height };
      frames[n] = { frame: { x, y, ...size }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, ...size }, sourceSize: size };
    });
    const json = JSON.stringify({ frames, meta: { image: `${name}.png`, format: 'RGBA8888', size: { w: out.width, h: out.height }, scale: '1' } });
    cache = { key, png: PNG.sync.write(out), json };
    return cache;
  };
  const url = new RegExp(`/assets/atlas/${name}\\.(png|json)(\\?|$)`);
  return {
    name: `atlas-${name}`,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = url.exec(req.url ?? '');
        if (!m) return next();
        const a = build();
        res.setHeader('Content-Type', m[1] === 'png' ? 'image/png' : 'application/json');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(m[1] === 'png' ? a.png : a.json);
      });
    },
    generateBundle() {
      const a = build();
      this.emitFile({ type: 'asset', fileName: `assets/atlas/${name}.png`, source: a.png });
      this.emitFile({ type: 'asset', fileName: `assets/atlas/${name}.json`, source: a.json });
    },
  };
}

/**
 * The home-screen web app (`vite build --mode pwa`): the manifest, icons and iOS tags in the page, and a
 * service worker that caches every built file so the game plays offline. Other builds (the artifact, the
 * tests) leave all of it out.
 */
function homeScreenApp(): Plugin {
  let on = false;
  let outDir = 'dist';
  return {
    name: 'home-screen-app',
    configResolved: (c) => {
      on = c.mode === 'pwa' && c.command === 'build';
      outDir = resolve(c.root, c.build.outDir);
    },
    transformIndexHtml: (html) =>
      on
        ? html.replace(
            '</head>',
            [
              '<link rel="manifest" href="./manifest.webmanifest" />',
              '<link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />',
              '<meta name="apple-mobile-web-app-capable" content="yes" />',
              '<meta name="mobile-web-app-capable" content="yes" />',
              '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
              '<meta name="apple-mobile-web-app-title" content="Beyond the Forest" />',
              '<meta name="theme-color" content="#0b0b1e" />',
              '</head>',
            ].join('\n    '),
          )
        : html,
    closeBundle: () => {
      if (!on) return;
      const src = resolve(import.meta.dirname, 'pwa');
      mkdirSync(join(outDir, 'icons'), { recursive: true });
      for (const f of readdirSync(src)) {
        if (f.endsWith('.png')) copyFileSync(join(src, f), join(outDir, 'icons', f));
      }
      copyFileSync(join(src, 'manifest.webmanifest'), join(outDir, 'manifest.webmanifest'));
      const list = (dir: string): string[] =>
        readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(dir, e.name)) : [relative(outDir, join(dir, e.name)).split(sep).join('/')]));
      const files = list(outDir)
        .filter((f) => f !== 'sw.js')
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      const sw = readFileSync(join(src, 'sw.js'), 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__FILES__', JSON.stringify(['./', ...files.map((f) => `./${f}`)]));
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

export default defineConfig({
  // Relative URLs so dist/ runs from any static host or sub-folder.
  base: './',
  plugins: [assetManifest(), ...ATLASES.map((a) => packedAtlas(a.name, a.dir)), homeScreenApp()],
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
