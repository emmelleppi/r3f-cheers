import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let vite;
let Rest;
let MotionAverage;

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  ({ Rest } = await vite.ssrLoadModule('/src/scenes/bottle/fluid/rest.ts'));
  ({ MotionAverage } = await vite.ssrLoadModule('/src/scenes/bottle/physics/world.ts'));
});
after(() => vite?.close());

function still() {
  const motion = new MotionAverage();
  motion.gravity.set(0, -250, 0);
  return motion;
}
function run(rest, motion, seconds, settled = true) {
  for (let i = 0; i < seconds * 60; i++) rest.update(1 / 60, motion, settled);
}

describe('Rest', () => {
  it('calms the liquid down, then lets it sleep', () => {
    const rest = new Rest();
    const motion = still();
    run(rest, motion, 1);
    assert.equal(rest.calm, 0);
    run(rest, motion, 5);
    assert.equal(rest.calm, 1);
    assert.equal(rest.asleep, false);
    run(rest, motion, 2);
    assert.equal(rest.asleep, true);
  });

  it('stays awake while the foam is still changing', () => {
    const rest = new Rest();
    run(rest, still(), 20, false);
    assert.equal(rest.asleep, false);
  });

  it('wakes up at once when the bottle turns or is pushed, also very slowly', () => {
    for (const disturb of [
      (m) => m.angularVelocity.set(0, 0, 0.1),
      (m) => m.gravity.set(20, -249, 0),
      (m) => m.angularAcceleration.set(0, 5, 0),
    ]) {
      const rest = new Rest();
      const motion = still();
      run(rest, motion, 10);
      disturb(motion);
      rest.update(1 / 60, motion, true);
      assert.equal(rest.asleep, false);
      assert.equal(rest.calm, 0);
    }
    const rest = new Rest();
    const motion = still();
    run(rest, motion, 10);
    let woke = false;
    for (let i = 0; i < 600; i++) {
      motion.gravity.x += 0.02;
      rest.update(1 / 60, motion, true);
      woke ||= !rest.asleep;
    }
    assert.ok(woke);
  });
});
