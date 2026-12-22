import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

/**
 * Zero-dependency unit tests for backend-agnostic core modules using Node's native `node:test`
 * and Vite's `ssrLoadModule` to resolve TypeScript & path aliases.
 */

let vite;

before(async () => {
  vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });
});

after(async () => {
  await vite?.close();
});

describe('math & ease', () => {
  it('computes fit, cUnMix, powerTwo, and deterministic sfc32 PRNG', async () => {
    const m = await vite.ssrLoadModule('/src/engine/math/math.ts');
    assert.equal(m.clamp(5, 0, 1), 1);
    assert.equal(m.cUnMix(10, 20, 15), 0.5);
    assert.equal(m.fit(15, 10, 20, 100, 200), 150);
    assert.equal(m.powerTwoCeiling(300), 512);
    assert.equal(m.powerTwoFloor(300), 256);

    const rngA = m.getSeedRandomFn('seed-42');
    const rngB = m.getSeedRandomFn('seed-42');
    for (let i = 0; i < 10; i++) {
      assert.equal(rngA(), rngB());
    }
  });

  it('evaluates EASES registry and cubicBezier endpoints accurately', async () => {
    const e = await vite.ssrLoadModule('/src/engine/math/ease.ts');
    for (const [name, fn] of Object.entries(e.EASES)) {
      assert.ok(Math.abs(fn(0)) < 1e-6, `${name}(0) should be 0`);
      assert.ok(Math.abs(fn(1) - 1) < 1e-6, `${name}(1) should be 1`);
    }
    const bez = e.resolveEase([0.3, 0, 0, 1]);
    assert.ok(bez(0.5) > 0.7 && bez(0.5) < 0.95);
  });
});

describe('Signal & TaskQueue', () => {
  it('supports AbortSignal auto-unsubscribe and once()', async () => {
    const { Signal } = await vite.ssrLoadModule('/src/engine/core/Signal.ts');
    const sig = new Signal();
    const ac = new AbortController();
    let count = 0;

    sig.add(
      (v) => {
        count += v;
      },
      { signal: ac.signal }
    );
    sig.once((v) => {
      count += v * 10;
    });

    sig.dispatch(1);
    assert.equal(count, 11);

    sig.dispatch(1);
    assert.equal(count, 12);

    ac.abort();
    sig.dispatch(5);
    assert.equal(count, 12);
    assert.equal(sig.size, 0);
  });

  it('drains TaskQueue step by step with accurate progress', async () => {
    const { TaskQueue } = await vite.ssrLoadModule('/src/engine/core/TaskQueue.ts');
    const q = new TaskQueue();
    const ran = [];

    q.add({
      label: 'a',
      run: () => {
        ran.push('a');
      },
    });
    q.add({
      label: 'b',
      run: () => {
        ran.push('b');
      },
    });

    assert.equal(q.progress, 0);
    assert.equal(q.step(), false);
    assert.equal(q.progress, 0.5);
    assert.equal(q.step(), true);
    assert.equal(q.progress, 1);
    assert.deepEqual(ran, ['a', 'b']);
  });
});

describe('SecondOrderDynamics & Motion', () => {
  it('converges stably under variable framerates (15Hz to 240Hz)', async () => {
    const { SecondOrderDynamicsScalar } = await vite.ssrLoadModule(
      '/src/engine/motion/SecondOrderDynamics.ts'
    );
    const spring = new SecondOrderDynamicsScalar(2.0, 0.9, 0.0, 0);

    for (let i = 0; i < 60; i++) {
      const dt = i % 3 === 0 ? 1 / 15 : 1 / 120;
      spring.update(dt, 1.0);
      assert.ok(Number.isFinite(spring.value), 'Spring value must remain finite');
    }
    assert.ok(Math.abs(spring.value - 1.0) < 0.02);
  });

  it('handles interruptible Motion playback, reversal, and deterministic seek()', async () => {
    const { MotionScheduler } = await vite.ssrLoadModule('/src/engine/motion/Motion.ts');
    const { Timeline } = await vite.ssrLoadModule('/src/engine/motion/Timeline.ts');

    const scheduler = new MotionScheduler();
    let latest = 0;
    const m = scheduler.create({
      duration: 1.0,
      ease: 'linear',
      onUpdate: (_p, eased) => {
        latest = eased;
      },
    });

    m.seek(0.25);
    assert.equal(latest, 0.25);

    void m.play();
    scheduler.update(0.5);
    assert.ok(Math.abs(latest - 0.5) < 1e-6);

    // Timeline seek
    let tlVal = 0;
    const tl = new Timeline(scheduler).add(
      {
        duration: 1.0,
        ease: 'linear',
        onUpdate: (_p, e) => {
          tlVal = e;
        },
      },
      0.5
    );
    tl.seek(0);
    assert.equal(tlVal, 0);
    tl.seek(1);
    assert.equal(tlVal, 1);

    tl.dispose();
    scheduler.dispose();
  });
});

describe('Capabilities pixel budget & SceneManager', () => {
  it('enforces desktop and mobile pixel ceilings while preserving aspect ratio', async () => {
    const { computeViewportMetrics } = await vite.ssrLoadModule('/src/engine/core/Capabilities.ts');
    const { createSettings } = await vite.ssrLoadModule('/src/engine/core/Settings.ts');

    const settings = createSettings();
    const out = {};

    // 4K desktop at DPR 2 -> capped to MAX_DPR 1.5 and 2560x1440 budget
    computeViewportMetrics(3840, 2160, settings, { isMobile: false, devicePixelRatio: 2 }, out);
    assert.ok(out.dprWidth * out.dprHeight <= settings.maxPixels + 4096);
    assert.ok(Math.abs(out.dprWidth / out.dprHeight - 16 / 9) < 0.01);

    // Mobile portrait -> capped to 1.0 MP thermal budget
    computeViewportMetrics(430, 932, settings, { isMobile: true, devicePixelRatio: 3 }, out);
    assert.ok(out.dprWidth * out.dprHeight <= settings.mobileMaxPixels + 2048);
  });

  it('switches scenes cleanly, disposes previous scene, and resets temporal history', async () => {
    const { SceneManager } = await vite.ssrLoadModule('/src/engine/core/SceneManager.ts');
    const sm = new SceneManager();
    const events = [];

    sm.register('a', () => ({
      init: () => {
        events.push('a:init');
      },
      start: () => {
        events.push('a:start');
      },
      update: () => {},
      dispose: () => {
        events.push('a:dispose');
      },
    }));
    sm.register('b', () => ({
      init: () => {
        events.push('b:init');
      },
      start: () => {
        events.push('b:start');
      },
      update: () => {},
      dispose: () => {
        events.push('b:dispose');
      },
    }));

    const hooks = {
      loadAssets: async () => {},
      resizeScene: () => {},
      compileScene: async () => {
        events.push('compile');
      },
      resetTemporalHistory: () => {
        events.push('reset-temporal');
      },
      syncScroll: () => {},
      setSuspended: () => {},
    };

    await sm.switchTo('a', hooks);
    await sm.switchTo('b', hooks);

    assert.equal(sm.activeId, 'b');
    assert.deepEqual(events, [
      'a:init',
      'compile',
      'reset-temporal',
      'a:start',
      'a:dispose',
      'b:init',
      'compile',
      'reset-temporal',
      'b:start',
    ]);
    sm.dispose();
  });
});

describe('BmFontLayout (UI-in-3D)', () => {
  it('lays out wrapped lines, kerning, alignment, and per-glyph ratios accurately', async () => {
    const { layoutBmFontText } = await vite.ssrLoadModule('/src/engine/ui/BmFontLayout.ts');
    const mockFont = {
      common: { lineHeight: 64, base: 52, scaleW: 512, scaleH: 512 },
      info: { size: 64 },
      chars: [
        { id: 32, x: 0, y: 0, width: 0, height: 0, xoffset: 0, yoffset: 0, xadvance: 20 },
        { id: 65, x: 0, y: 0, width: 40, height: 50, xoffset: 0, yoffset: 4, xadvance: 44 }, // A
        { id: 86, x: 44, y: 0, width: 40, height: 50, xoffset: 0, yoffset: 4, xadvance: 44 }, // V
      ],
      kernings: [{ first: 65, second: 86, amount: -8 }],
    };

    const res = layoutBmFontText(mockFont, 'AV AA', {
      fontSize: 1,
      maxWidth: 1.5,
      align: 'center',
    });

    assert.equal(res.lineCount, 2);
    assert.equal(res.glyphCount, 4);
    assert.equal(res.positions.length, 4 * 4 * 3);
    assert.equal(res.indices.length, 4 * 6);
    assert.equal(res.glyphRatios[0], 0);
    assert.equal(res.glyphRatios[3 * 4], 1);
  });
});
