import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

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
    for (const { shape } of Object.values(LABELS)) {
      assert.ok(shape.halfWidth <= 2.5 && shape.halfHeight <= 2.9);
      // Between the two steps in the glass, from 2.2 to 8.6 cm.
      assert.ok(5.45 - shape.halfHeight > 2.2 && 5.45 + shape.halfHeight < 8.6);
      const largest = Math.min(shape.halfWidth, shape.halfHeight);
      assert.ok(shape.top <= largest && shape.bottom <= largest);
    }
  });
});
