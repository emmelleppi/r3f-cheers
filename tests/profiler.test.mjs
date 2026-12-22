import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let vite;
let profiler;

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  profiler = await vite.ssrLoadModule('/src/engine/debug/Profiler.ts');
});
after(() => vite?.close());

describe('FrameHistory', () => {
  it('summarises only the latest frames', () => {
    const history = new profiler.FrameHistory(10);
    assert.equal(history.summary().fps, 0);
    for (let i = 0; i < 30; i++) history.add(100, 9);
    for (let i = 0; i < 9; i++) history.add(10, 2);
    history.add(40, 2);
    const { frames, p50, p95, cpu, fps } = history.summary();
    assert.deepEqual([frames, p50, p95, cpu], [10, 10, 40, 2]);
    assert.ok(Math.abs(fps - 1000 / 13) < 0.01);
    history.clear();
    assert.equal(history.summary().frames, 0);
  });
});

describe('measureStage', () => {
  it('finds the cost of one run without the fixed cost of waiting', async (t) => {
    // A pretend GPU: every submit takes 5 ms of its time, and every wait wastes 3 ms more.
    let clock = 0;
    let queued = 0;
    t.mock.method(performance, 'now', () => clock);
    const stage = {
      submit: () => {
        clock += 0.5;
        queued += 5;
      },
    };
    const idle = async () => {
      clock += queued + 3;
      queued = 0;
    };
    const { once, js } = await profiler.measureStage(stage, idle);
    assert.ok(Math.abs(once - 5.5) < 1e-6, `once=${once}`);
    assert.ok(Math.abs(js - 0.5) < 1e-6, `js=${js}`);
  });
});
