import type { BloomMode, PassMode, ToneMapMode } from '@core/Settings';
import type { PostProfileConfig } from '@core/Types';

/**
 * Raise it when a key is renamed, removed or changes meaning, and convert older files in `parseLookPreset`.
 * New keys need no new version: files without them get the default.
 */
export const LOOK_PRESET_VERSION = 1;

export type LookValues = Record<string, number | string | boolean>;

/** The look only: anti-aliasing, resolution and debug views belong to performance and stay out. */
export interface LookPreset {
  version: typeof LOOK_PRESET_VERSION;
  post: {
    bloomMode: BloomMode;
    toneMapMode: ToneMapMode;
    lensFlare: PassMode;
    bokeh: PassMode;
    gtao: PassMode;
  };
  profile: PostProfileConfig;
  /** Controls registered by the scenes in `DebugGui.sceneLooks`. Loading rounds them to their slider step. */
  scenes: Record<string, LookValues>;
}

const POST_CHOICES: Record<keyof LookPreset['post'], readonly string[]> = {
  bloomMode: ['pyramid', 'fft', 'none'],
  toneMapMode: ['agx', 'aces', 'neutral'],
  lensFlare: ['auto', 'on', 'off'],
  bokeh: ['auto', 'on', 'off'],
  gtao: ['auto', 'on', 'off'],
};

/** `[min, max, step]`, shared by the sliders and by preset validation. */
export const PROFILE_RANGES: Record<keyof PostProfileConfig, readonly [number, number, number]> = {
  exposure: [0.2, 2.5, 0.01],
  bloomStrength: [0, 2.5, 0.01],
  bloomRadius: [0, 1, 0.01],
  bloomThreshold: [0, 3, 0.01],
  lensFlareIntensity: [0, 2, 0.01],
  lensFlareThreshold: [0, 3, 0.01],
  lensFlareGhosts: [0, 2, 0.01],
  lensFlareHalo: [0, 2, 0.01],
  lensFlareChromatic: [0, 0.05, 0.001],
  bokehFocusDistance: [0.5, 40, 0.1],
  bokehAperture: [0, 2.5, 0.01],
  bokehMaxBlur: [0, 2, 0.01],
  gtaoIntensity: [0, 2, 0.01],
  gtaoRadius: [0.05, 3, 0.05],
  sharpenStrength: [0, 1, 0.01],
  chromaticAberration: [0, 0.03, 0.001],
  filmGrainStrength: [0, 1, 0.01],
  vignetteStrength: [0, 1, 0.01],
  vignetteSmoothness: [0.1, 1, 0.01],
  saturation: [0, 2, 0.01],
  contrast: [0.5, 1.6, 0.01],
  brightness: [-0.3, 0.3, 0.005],
  tintHex: [0, 0xffffff, 1],
  tintStrength: [0, 0.5, 0.01],
  ditherStrength: [0, 2, 0.05],
};

/** Reads a preset file. Missing keys take `defaults`; anything unknown or out of range throws. */
export function parseLookPreset(text: string, defaults: LookPreset): LookPreset {
  const file: unknown = JSON.parse(text);
  if (!isRecord(file)) throw new Error('A look preset must be a JSON object');
  const { version, post = {}, profile = {}, scenes = {}, ...unknown } = file;
  if (version !== LOOK_PRESET_VERSION) throw new Error(`Unsupported look preset version: ${version}`);
  if (Object.keys(unknown).length > 0) {
    throw new Error(`Unknown look preset keys: ${Object.keys(unknown).join(', ')}`);
  }
  if (!isRecord(scenes)) throw new Error('Invalid look preset section: scenes');

  const result: LookPreset = {
    version,
    post: merge('post', post, defaults.post, (key, value) =>
      POST_CHOICES[key].includes(value as string)
    ),
    profile: merge('profile', profile, defaults.profile, (key, value) => {
      const [min, max] = PROFILE_RANGES[key];
      return typeof value === 'number' && value >= min && value <= max;
    }),
    scenes: structuredClone(defaults.scenes),
  };
  for (const [id, values] of Object.entries(scenes)) {
    const current = Object.hasOwn(defaults.scenes, id) ? defaults.scenes[id] : undefined;
    if (!current) throw new Error(`The look preset needs scene "${id}", which is not loaded`);
    result.scenes[id] = merge(
      `scenes.${id}`,
      values,
      current,
      (key, value) => typeof value === typeof current[key]
    );
  }
  return result;
}

function merge<T extends object>(
  section: string,
  values: unknown,
  defaults: T,
  isValid: (key: keyof T, value: unknown) => boolean
): T {
  if (!isRecord(values)) throw new Error(`Invalid look preset section: ${section}`);
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(defaults, key) || !isValid(key as keyof T, value)) {
      throw new Error(`Invalid look preset value: ${section}.${key} = ${JSON.stringify(value)}`);
    }
  }
  return { ...defaults, ...values };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
