import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const useHttps = process.env.HTTPS === '1' || process.env.HTTPS === 'true';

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
  plugins: useHttps ? [basicSsl()] : [],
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
