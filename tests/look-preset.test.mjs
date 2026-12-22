import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let vite;
let parseLookPreset;
let PROFILE_RANGES;
let defaults;

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  ({ parseLookPreset, PROFILE_RANGES } = await vite.ssrLoadModule('/src/engine/debug/LookPreset.ts'));
  const { DEFAULT_POST_PROFILE } = await vite.ssrLoadModule(
    '/src/engine/backends/three-webgpu/PostProfile.ts'
  );
  defaults = {
    version: 1,
    post: { bloomMode: 'pyramid', toneMapMode: 'agx', lensFlare: 'auto', bokeh: 'auto', gtao: 'auto' },
    profile: { ...DEFAULT_POST_PROFILE },
    scenes: { demo: { timeScale: 1, accent: 0x38bdf8 } },
  };
});

after(() => vite?.close());

const parse = (file) => parseLookPreset(JSON.stringify(file), defaults);

describe('parseLookPreset', () => {
  it('returns the saved look, and defaults for the keys it does not know yet', () => {
    const saved = structuredClone(defaults);
    saved.post.bokeh = 'off';
    saved.profile.bokehAperture = 0.65;
    saved.scenes.demo.timeScale = 2;
    assert.deepEqual(parse(saved), saved);

    const older = { version: 1, profile: { exposure: 1.5 } };
    const expected = { ...defaults, profile: { ...defaults.profile, exposure: 1.5 } };
    assert.deepEqual(parse(older), expected);
  });

  it('does not share state with the defaults', () => {
    const preset = parse({ version: 1 });
    preset.profile.exposure = 2;
    preset.scenes.demo.timeScale = 3;
    assert.equal(defaults.profile.exposure, 1);
    assert.equal(defaults.scenes.demo.timeScale, 1);
  });

  it('rejects other versions and anything it cannot apply', () => {
    const invalid = [
      [{}, /version: undefined/],
      [{ version: 2 }, /version: 2/],
      [{ version: 1, aaMode: 'taa' }, /aaMode/],
      [{ version: 1, post: { bokeh: true } }, /post\.bokeh/],
      [{ version: 1, post: { toneMapMode: 'filmic' } }, /post\.toneMapMode/],
      [{ version: 1, profile: { exposure: 99 } }, /profile\.exposure/],
      [{ version: 1, profile: { exposure: null } }, /profile\.exposure/],
      [{ version: 1, profile: { bloom: 1 } }, /profile\.bloom/],
      [{ version: 1, profile: [] }, /profile/],
      [{ version: 1, scenes: { demo: { timeScale: '1' } } }, /scenes\.demo\.timeScale/],
      [{ version: 1, scenes: { other: {} } }, /"other", which is not loaded/],
      [{ version: 1, scenes: null }, /scenes/],
      [null, /JSON object/],
    ];
    for (const [file, message] of invalid) assert.throws(() => parse(file), message);
    assert.throws(
      () => parseLookPreset('{"version":1,"profile":{"__proto__":{}}}', defaults),
      /__proto__/
    );
    assert.throws(() => parseLookPreset('not json', defaults), SyntaxError);
  });

  it('has ranges that contain every default', () => {
    assert.deepEqual(Object.keys(PROFILE_RANGES).sort(), Object.keys(defaults.profile).sort());
    for (const [key, [min, max]] of Object.entries(PROFILE_RANGES)) {
      assert.ok(defaults.profile[key] >= min && defaults.profile[key] <= max, key);
    }
  });
});
