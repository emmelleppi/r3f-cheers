import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';
import { outerProfile, profiles } from '../assets/bottle/profile.ts';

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
  it('keeps the matched body and closure above the floor as the bottle tips', async () => {
    const { RigidBody } = await vite.ssrLoadModule('/src/scenes/bottle/physics/body.ts');
    const body = new RigidBody();
    for (const [name, profile] of Object.entries(profiles)) {
      body.setBottle(name);
      const wall = [...outerProfile(name), ...profile.cap];
      for (let deg = 0; deg <= 180; deg += 3) {
        const angle = (deg * Math.PI) / 180;
        const up = Math.cos(angle);
        const height = body.clearance(up);
        for (const [radius, y] of wall)
          assert.ok(height + y * up - radius * Math.sin(angle) > -0.045, `${name} ${deg}`);
      }
    }
  });

  it('fits the same pour inside each bottle on a phone', async () => {
    const { fill } = await vite.ssrLoadModule('/src/scenes/bottle/fluid/fill.ts');
    const { DRINKS, LOOK } = await vite.ssrLoadModule('/src/scenes/sceneConfig.ts');
    let count;
    for (const [name, drink] of Object.entries(DRINKS)) {
      const { seeds, open } = fill({
        name,
        cell: 0.24,
        particlesPerCell: 2,
        head: drink.head,
        level: LOOK.level,
        count,
      });
      count ??= seeds.length / 4;
      assert.equal(seeds.length, 4 * count, name);
      assert.ok(
        open.every((f) => f >= 0 && f <= 1),
        name
      );
      const top = profiles[name].inner.at(-1)[1];
      for (let i = 0; i < seeds.length; i += 4) assert.ok(seeds[i + 1] < top, name);
    }
  });
  it('lets the liquid shift the centre of mass further in the lighter PET bottles', () => {
    const physics = createWorld();
    const center = new THREE.Vector3(1, 6, 0);
    for (const name of ['water', 'wine', 'slurm', 'beer']) {
      physics.setBottle(name);
      physics.setLiquid(250, center);
      const shift = physics.body.localCenter.x;
      assert.equal(shift > 0.8, name === 'water' || name === 'slurm', name);
    }
  });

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
  it('refreshes a changed bottle immediately and resumes the normal schedule', async () => {
    const { ComputeStage } = await vite.ssrLoadModule('/src/scenes/bottle/stages.ts');
    const stage = new ComputeStage('lace', 'Lace', [], null, 4, 1);
    stage.dirty = true;
    assert.equal(stage.isDue(2, 0.01), true);
    assert.equal(stage.isDue(3, 0.01), false);
    assert.equal(stage.isDue(5, 0.01), true);
  });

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
