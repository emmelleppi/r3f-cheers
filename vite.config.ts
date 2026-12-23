import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';
import { HEIGHT, profiles } from './assets/bottle/profile.ts';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const useHttps = process.env.HTTPS === '1' || process.env.HTTPS === 'true';

/** Inline the alternate loading silhouettes so they need no request or runtime geometry. */
const outlines = Object.entries(profiles)
  .map(([name, { outer, label }]) => {
    if (name === 'beer') return '';
    const wall = outer.slice(outer.findIndex(([, y]) => y === 0));
    const edge = (side: number) =>
      wall.map(
        ([r, y]) => `${(50 + (side * r * 100) / 6.6).toFixed(2)}% ${(100 - (y * 100) / HEIGHT).toFixed(2)}%`
      );
    const points = [...edge(1), ...edge(-1).reverse()];
    const root = `#preloader[data-drink='${name}']`;
    return `${root} .pour__bottle { inset-inline: calc(-.2 * var(--cm)); mask: none; clip-path: polygon(${points.join(',')}); }
    ${root} .pour__label { transform: translateY(calc(${(profiles.beer.label - label).toFixed(2)} * var(--cm))); }`;
  })
  .join('\n');

/** Shown in the profiler's report, to know which version was measured. */
function buildId(): string {
  if (process.env.COMMIT_REF) return process.env.COMMIT_REF.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD', { cwd: rootDir }).toString().trim();
  } catch {
    return 'unknown';
  }
}

export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(buildId()) },
  plugins: [
    useHttps && basicSsl(),
    {
      name: 'bottle-outlines',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) => html.replace('/* bottle-outlines */', outlines),
      },
    },
  ],
  resolve: {
    alias: {
      '@engine': resolve(rootDir, 'src/engine'),
      '@core': resolve(rootDir, 'src/engine/core'),
      '@math': resolve(rootDir, 'src/engine/math'),
      '@motion': resolve(rootDir, 'src/engine/motion'),
      '@input': resolve(rootDir, 'src/engine/input'),
      '@assets': resolve(rootDir, 'src/engine/assets'),
      '@audio': resolve(rootDir, 'src/engine/audio'),
      '@backends': resolve(rootDir, 'src/engine/backends'),
      '@debug': resolve(rootDir, 'src/engine/debug'),
      '@scenes': resolve(rootDir, 'src/scenes'),
      '@bottle': resolve(rootDir, 'src/scenes/bottle'),
      '@profile': resolve(rootDir, 'assets/bottle/profile.ts'),
    },
  },
  server: {
    port: 3000,
  },
  build: {
    target: 'esnext',
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/build/')) return 'three';
        },
      },
    },
  },
});
