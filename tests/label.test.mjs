import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';
import { outerProfile, profiles, wallRadius } from '../assets/bottle/profile.ts';

let vite;
let LABELS;
let DRINKS;

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  ({ LABELS } = await vite.ssrLoadModule('/src/scenes/bottle/label/designs.ts'));
  ({ DRINKS } = await vite.ssrLoadModule('/src/scenes/sceneConfig.ts'));
});
after(() => vite?.close());

describe('labels', () => {
  it('gives every drink its own', () => {
    const names = Object.values(DRINKS).map((drink) => drink.label);
    assert.equal(new Set(names).size, names.length);
    for (const name of names) assert.ok(LABELS[name]);
  });

  it('fit in the drawing and on the straight part of the bottle', () => {
    for (const [name, drink] of Object.entries(DRINKS)) {
      const { shape } = LABELS[drink.label];
      assert.ok(shape.halfWidth <= 2.5 && shape.halfHeight <= 2.9);
      const wall = outerProfile(name);
      const center = profiles[name].label;
      const radius = wallRadius(wall, center);
      for (const [r, y] of wall) {
        if (Math.abs(y - center) <= shape.halfHeight) assert.ok(Math.abs(r - radius) < 0.035, name);
      }
      const largest = Math.min(shape.halfWidth, shape.halfHeight);
      assert.ok(shape.top <= largest && shape.bottom <= largest);
    }
  });
});
