import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let vite;
let AssetManager;

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  ({ AssetManager } = await vite.ssrLoadModule('/src/engine/assets/AssetManager.ts'));
});

after(async () => {
  await vite?.close();
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Behaves like `fetch`: pending until its signal aborts. */
const pending = (signal) =>
  new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });

function disposable() {
  return {
    released: 0,
    dispose() {
      this.released++;
    },
  };
}

describe('AssetManager cancellation & release', () => {
  it('loads and releases assets exposing dispose()', async () => {
    const assets = new AssetManager();
    const value = disposable();
    assets.queue({ id: 'a', load: async () => value });
    assets.queue({ id: 'b', load: async () => null });
    await assets.loadAll();
    assert.equal(assets.get('a'), value);
    assert.equal(assets.progress, 1);
    assets.dispose();
    assert.equal(value.released, 1);
    assert.equal(assets.has('a'), false);
  });

  it('dispose() rejects a running load and starts no further task', async () => {
    const assets = new AssetManager();
    let started = false;
    assets.queue({ id: 'slow', load: pending });
    assets.queue({
      id: 'next',
      load: async () => {
        started = true;
      },
    });
    const loading = assets.loadAll(undefined, 1);
    assets.dispose();
    await assert.rejects(loading, { name: 'AbortError' });
    assert.equal(started, false);
  });

  it('forwards an external signal and its reason', async () => {
    const assets = new AssetManager();
    const abort = new AbortController();
    assets.queue({ id: 'slow', load: pending });
    const loading = assets.loadAll(abort.signal);
    abort.abort(new Error('route changed'));
    await assert.rejects(loading, /route changed/);
    await assert.rejects(assets.loadAll(abort.signal), /route changed/);
  });

  it('releases late results of loaders that ignore the signal', async () => {
    const assets = new AssetManager();
    const value = disposable();
    let finish;
    assets.queue({
      id: 'stubborn',
      load: () =>
        new Promise((resolve) => {
          finish = () => resolve(value);
        }),
    });
    const loading = assets.loadAll();
    assets.dispose();
    finish();
    await assert.rejects(loading, { name: 'AbortError' });
    assert.equal(value.released, 1);
    assert.equal(assets.has('stubborn'), false);
  });

  it('can still cancel the remaining tasks after one of them failed', async () => {
    const assets = new AssetManager();
    let reason;
    assets.queue({
      id: 'broken',
      load: async () => {
        throw new Error('404');
      },
    });
    assets.queue({
      id: 'slow',
      load: (signal) =>
        pending(signal).catch((err) => {
          reason = err;
          throw err;
        }),
    });
    await assert.rejects(assets.loadAll(), /404/);
    assets.dispose();
    await settle();
    assert.equal(reason?.name, 'AbortError');
  });
});
