import { copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { build as bundle, type BuildOptions } from 'esbuild';
import { build as buildRenderer } from 'vite';

const packaging = process.argv[2] === '--package';

const address = packaging
  ? process.argv[3]
  : (process.argv[2] ?? 'http://localhost:3000');

if (!address) throw new Error('Provide the Web origin after --package.');

const server = new URL(address);
const local = ['localhost', '127.0.0.1'].includes(server.hostname);
if (
  (server.protocol !== 'https:' && !(local && server.protocol === 'http:')) ||
  server.href !== `${server.origin}/`
) {
  throw new Error(
    'Use the HTTPS origin of the Overture web app or local HTTP.',
  );
}

const bundled = {
  outExtension: { '.js': '.cjs' },
  platform: 'node',
  format: 'cjs',
  bundle: true,
  external: ['electron'],
} satisfies BuildOptions;

await bundle({
  ...bundled,
  entryPoints: ['src/main/index.ts'],
  outdir: 'dist/main',
  // The Claude Agent SDK is an ES module and fails to load without the address of its file.
  banner: {
    js: "const moduleUrl = require('node:url').pathToFileURL(__filename).href;",
  },
  define: {
    __SERVER_ORIGIN__: JSON.stringify(server.origin),
    'import.meta.url': 'moduleUrl',
  },
});

await bundle({
  ...bundled,
  entryPoints: ['src/preload/index.ts'],
  outdir: 'dist/preload',
});

await buildRenderer({
  root: 'src/renderer',
  base: './',
  plugins: [tailwindcss()],
  resolve: {
    alias: {
      '@openuidev/devtools': resolve(
        '../../packages/ui/src/no-openui-devtools.ts',
      ),
    },
  },
  build: {
    outDir: resolve('dist/renderer'),
    assetsInlineLimit: 0,
    emptyOutDir: true,
    rolldownOptions: {
      onLog(level, log, forward) {
        // The entire renderer runs in Chromium, including components shared with Next.
        if (
          log.code === 'MODULE_LEVEL_DIRECTIVE' &&
          log.message.includes('use client')
        ) {
          return;
        }

        forward(level, log);
      },
    },
  },
});

await copyFile(
  'src/renderer/visualization-frame.html',
  'dist/renderer/visualization-frame.html',
);

await copyFile('../web/public/icon-512.png', 'dist/renderer/assets/icon.png');

for (const font of ['inter', 'geist-mono']) {
  await copyFile(
    `../../packages/ui/node_modules/@fontsource-variable/${font}/LICENSE`,
    `dist/renderer/${font}-license.txt`,
  );
}

if (packaging) {
  const { build, Platform } = await import('electron-builder');
  await build({ targets: Platform.WINDOWS.createTarget(), publish: 'never' });
}
