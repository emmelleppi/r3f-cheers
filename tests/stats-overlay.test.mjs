import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let vite;
let StatsOverlay;

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  ({ StatsOverlay } = await vite.ssrLoadModule('/src/engine/debug/StatsOverlay.ts'));
  globalThis.document = { createElement: () => ({ textContent: '', remove() {} }) };
});

after(async () => {
  delete globalThis.document;
  await vite?.close();
});

describe('StatsOverlay', () => {
  for (const fps of [10, 60, 240]) {
    it(`reports ${fps} FPS and queries the backend only on refresh`, () => {
      const overlay = new StatsOverlay();
      let hud;
      overlay.mount({
        appendChild: (el) => {
          hud = el;
        },
      });
      let queries = 0;
      const backend = {
        getStats: () => {
          queries++;
          return { backendLabel: 'Fake', gpuTimeMs: null, drawCalls: 1, triangles: 2 };
        },
      };
      for (let i = 0; i < fps * 2; i++) overlay.record(1 / fps, 1, backend, 100, 50);
      assert.match(hud.textContent, new RegExp(`FPS: ${fps} `));
      assert.ok(queries >= 3 && queries <= 4, `${queries} queries in 2 s`);
      overlay.dispose();
    });
  }
});
