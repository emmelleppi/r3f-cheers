import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let vite;
let FoamHead;
let DRINKS;

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  ({ FoamHead } = await vite.ssrLoadModule('/src/scenes/bottle/fluid/head.ts'));
  ({ DRINKS } = await vite.ssrLoadModule('/src/scenes/sceneConfig.ts'));
});
after(() => vite?.close());

/** Follows the head for some seconds, with foam that obeys at once. */
function run(head, drink, seconds, fizz, foam) {
  for (let i = 0; i < seconds * 60; i++) head.update(1 / 60, foam ?? head.target, fizz, drink);
}

describe('FoamHead', () => {
  it('shrinks to a thin film, cola sooner than beer', () => {
    const after15s = (drink) => {
      const head = new FoamHead();
      head.pour(drink);
      const poured = head.target;
      run(head, drink, 15, 0);
      return head.target / poured;
    };
    assert.ok(after15s(DRINKS.beer) < 0.35);
    assert.ok(after15s(DRINKS.beer) > 0.15);
    assert.ok(after15s(DRINKS.cola) < 0.12);
  });

  it('grows while shaken, up to the limit of the drink', () => {
    const head = new FoamHead();
    const { beer } = DRINKS;
    run(head, beer, 1, 1, 0.1);
    assert.equal(head.target, 0.1);
    assert.ok(head.room > 0);
    assert.equal(head.collapse, 0);
    run(head, beer, 1, 1, beer.foamLimit);
    assert.equal(head.room, 0);
  });

  it('eats away what is too much and feeds what is missing', () => {
    const head = new FoamHead();
    const { beer } = DRINKS;
    head.pour(beer);
    head.update(1 / 60, head.target * 2, 0, beer);
    assert.ok(head.collapse > 0 && head.feed === 0 && head.room === 0);
    head.update(1 / 60, 0, 0, beer);
    assert.ok(head.feed > 0 && head.collapse === 0);
  });
});
