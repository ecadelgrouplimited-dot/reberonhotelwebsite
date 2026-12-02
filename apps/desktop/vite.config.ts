import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const pkg = JSON.parse(await import('node:fs').then((fs) => fs.readFileSync(r('./package.json'), 'utf8')));

/** Same list next.config.ts builds for the House: every signed-in screen (for "Save for offline"). */
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000000';
function appRoutes() {
  const root = r('../admin/app/(house)');
  const out = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === 'page.tsx') {
        const parts = relative(root, dir).split(sep).filter(Boolean).filter((x) => !/^\(.*\)$/.test(x));
        if (parts.some((x) => x.startsWith('[[...'))) out.add('/' + parts.filter((x) => !x.startsWith('[[...')).join('/'));
        out.add('/' + parts.map((x) => (x.startsWith('[') ? TEMPLATE_ID : x)).join('/'));
      }
    }
  };
  walk(root);
  return [...out].map((x) => (x === '/' ? '/' : x.replace(/\/$/, ''))).sort();
}

const release = !process.env.TAURI_ENV_DEBUG && process.env.NODE_ENV === 'production';
const WEB_URL = process.env.WEB_URL ?? (release ? 'https://reberonhotel.com' : 'http://localhost:3000');

// The webview loads http://localhost:1430 in dev and dist/ in a release.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1430,
    strictPort: true,
    host: process.env.TAURI_DEV_HOST || false,
    watch: { ignored: ['**/src-tauri/**'] },
    // The House's own screens live in ../admin.
    fs: { allow: [r('../..')] },
  },
  define: {
    // next.config.ts injects these into the House; here they are fixed at build time,
    // except the media host, which follows the server chosen in the app (bridge.ts).
    'process.env.NEXT_PUBLIC_APP_VERSION': JSON.stringify(`desktop-${pkg.version}`),
    'process.env.NEXT_PUBLIC_APP_ROUTES': JSON.stringify(JSON.stringify(appRoutes())),
    'process.env.NEXT_PUBLIC_WEB_URL': JSON.stringify(WEB_URL),
    'process.env.NEXT_PUBLIC_MEDIA_URL': 'globalThis.__RB_MEDIA_URL__',
    'process.env.NEXT_PUBLIC_DESKTOP': JSON.stringify('1'),
  },
  build: {
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari15',
    minify: process.env.TAURI_ENV_DEBUG ? false : 'esbuild',
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    chunkSizeWarningLimit: 4000,
  },
  resolve: {
    // One React for the desktop and the House pages it hosts, or hooks break.
    dedupe: ['react', 'react-dom', '@tanstack/react-query', 'sonner'],
    // Anchored regexes, most specific first: Vite matches string keys as prefixes.
    alias: [
      { find: /^@\/lib\/fonts$/, replacement: r('./src/replace/fonts.ts') },
      { find: /^@\/lib\/documents$/, replacement: r('./src/replace/documents.ts') },
      { find: /^@\/lib\/offline\/outbox$/, replacement: r('./src/replace/outbox.ts') },
      { find: /^@\/components\/pwa\/pwa-provider$/, replacement: r('./src/replace/pwa-provider.tsx') },
      { find: /^\.\/offline\/outbox$/, replacement: r('./src/replace/outbox.ts') },
      { find: /^\.\/pwa-provider$/, replacement: r('./src/replace/pwa-provider.tsx') },
      { find: /^@\//, replacement: r('../admin') + '/' },
      { find: /^next\/link$/, replacement: r('./src/shims/link.tsx') },
      { find: /^next\/navigation$/, replacement: r('./src/shims/navigation.ts') },
    ],
  },
  optimizeDeps: {
    // The House pages are discovered through import.meta.glob; let Vite crawl them once.
    entries: ['index.html'],
  },
});
