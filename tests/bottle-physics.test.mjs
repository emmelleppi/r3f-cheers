import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let vite;
let THREE;
let world;

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  THREE = await vite.ssrLoadModule('three/webgpu');
  world = await vite.ssrLoadModule('/src/scenes/bottle/physics/world.ts');
});
after(() => vite?.close());

function createWorld() {
  const physics = new world.PhysicsWorld();
  physics.setView(12, 26);
  return physics;
}

function run(physics, seconds, each) {
  const pose = new THREE.Object3D();
  for (let i = 0; i < seconds / world.STEP; i++) {
    each?.(i);
    physics.step();
    physics.pose(pose, 1);
    assert.ok(Number.isFinite(pose.position.length()), 'the bottle has a position');
    assert.ok(Math.abs(pose.position.x) < 40 && pose.position.y < 80, 'the bottle stays in view');
  }
  return pose;
}

describe('PhysicsWorld', () => {
  it('stands still, and the liquid feels plain gravity', () => {
    const physics = createWorld();
    const pose = run(physics, 2);
    assert.ok(Math.abs(pose.position.y) < 0.05);
    assert.ok(physics.up > 0.999);
    assert.ok(Math.abs(physics.motion.gravity.y + world.GRAVITY) < 2);
  });

  it('knocks on the walls when thrown, and stands up again on its own', () => {
    const physics = createWorld();
    let knocks = 0;
    physics.onKnock = () => knocks++;
    run(physics, 0.5);
    physics.kick(new THREE.Vector3(150, 60, 0), new THREE.Vector3(0, 0, -9));
    run(physics, 12);
    assert.ok(knocks > 0);
    assert.ok(physics.up > 0.99, `upright, up=${physics.up}`);
  });

  it('averages the motion over the steps of a frame', () => {
    const average = new world.MotionAverage();
    const motion = (y) => ({
      gravity: new THREE.Vector3(0, y, 0),
      angularVelocity: new THREE.Vector3(),
      angularAcceleration: new THREE.Vector3(),
    });
    for (const start of [100, 0]) {
      average.reset();
      for (const y of [1, 2, 6]) average.add(motion(start + y));
      assert.ok(Math.abs(average.gravity.y - start - 3) < 1e-9);
    }
  });
});

describe('ComputeStage', () => {
  it('spreads its runs over the frames and accumulates the time in between', async () => {
    const { ComputeStage } = await vite.ssrLoadModule('/src/scenes/bottle/stages.ts');
    const stage = new ComputeStage('lace', 'Lace', [], null, 4, 1);
    const runs = [];
    for (let tick = 0; tick < 12; tick++) {
      if (!stage.isDue(tick, 0.01)) continue;
      runs.push([tick, +stage.elapsed.toFixed(2)]);
      stage.elapsed = 0;
    }
    assert.deepEqual(runs, [
      [1, 0.02],
      [5, 0.04],
      [9, 0.04],
    ]);
    stage.enabled = false;
    assert.equal(stage.isDue(13, 0.01), false);
  });
});
