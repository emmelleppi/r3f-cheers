import type { Engine } from '@core/Engine';
import type { AAMode, DebugViewMode } from '@core/Settings';
import type { PostProfileConfig } from '@core/Types';
import type { DebugGui } from '@debug/DebugGui';
import {
  LOOK_PRESET_VERSION,
  type LookPreset,
  PROFILE_RANGES,
  parseLookPreset,
} from '@debug/LookPreset';
import type { FolderApi } from 'tweakpane';
import type { ThreeWebGPUBackend } from './ThreeWebGPUBackend';

/**
 * Default Look-Dev Tweakpane controls mounted automatically whenever `?debug` is active.
 * Dynamically imported so it adds 0 KB to normal production bundles.
 * Scenes only need to append their own scene-specific folder via `engine.debugGui?.addFolder(...)`.
 */
export function mountThreeWebGPUDefaultGui(
  gui: DebugGui,
  engine: Engine,
  backend: ThreeWebGPUBackend
): void {
  const def = backend.defaultPostProfile;

  // Enable OrbitControls by default in debug mode
  backend.cameraRig.enableOrbitControls(engine.canvas);

  const look: LookPreset['post'] = {
    bloomMode: backend.post.flags.bloomMode,
    toneMapMode: backend.post.flags.toneMapMode,
    lensFlare: backend.post.flags.lensFlare,
    bokeh: backend.post.flags.bokeh,
    gtao: backend.post.flags.gtao,
  };
  const readLook = (): LookPreset =>
    structuredClone({
      version: LOOK_PRESET_VERSION,
      post: look,
      profile: { ...def },
      scenes: gui.sceneLooks,
    });
  const dropFloatNoise = (_key: string, value: unknown): unknown =>
    typeof value === 'number' ? Number(value.toFixed(6)) : value;
  let applying = false;
  const applyLook = (preset: LookPreset): void => {
    applying = true;
    Object.assign(look, preset.post);
    def.copyFrom(preset.profile);
    for (const id in preset.scenes) Object.assign(gui.sceneLooks[id]!, preset.scenes[id]);
    gui.instance?.refresh(); // fires `change` on every control that moved
    def.copyFrom(preset.profile); // the sliders round to their step
    applying = false;
    backend.setPostFlags(preset.post);
  };
  // Scenes register their controls and tune the default profile while loading.
  let initialLook = readLook();
  engine.onReady.once(() => {
    initialLook = readLook();
  });

  // ── 01 · Engine & Tools ──────────────────────────────────────────────────────────────────────
  const engineFolder = gui.addFolder('01 · Engine & Tools', false);
  if (engineFolder) {
    const engineState = {
      paused: engine.isPaused,
      renderScale: engine.settings.renderScale,
    };

    engineFolder.addBinding(engineState, 'paused', { label: 'Pause' }).on('change', (ev) => {
      engine.isPaused = ev.value;
    });

    engineFolder
      .addBinding(engineState, 'renderScale', { label: 'Render Scale', min: 0.25, max: 1.0, step: 0.05 })
      .on('change', (ev) => {
        engine.settings.renderScale = ev.value;
        engine.setSize(engine.viewport.cssWidth, engine.viewport.cssHeight);
      });

    engineFolder.addButton({ title: 'Export PNG Screenshot' }).on('click', () => {
      engine.canvas.toBlob((blob) => {
        if (blob) gui.download(`capture-${Date.now()}.png`, blob);
      }, 'image/png');
    });
  }

  // ── 02 · Look Preset ─────────────────────────────────────────────────────────────────────────
  const presetFolder = gui.addFolder('02 · Look Preset', true);
  if (presetFolder) {
    presetFolder.addButton({ title: 'Save' }).on('click', () => {
      const json = `${JSON.stringify(readLook(), dropFloatNoise, 2)}\n`;
      gui.download('look-preset.json', new Blob([json], { type: 'application/json' }));
    });
    const loadButton = presetFolder.addButton({ title: 'Load' });
    loadButton.on('click', () => {
      gui.pickFile('.json', async (file) => {
        try {
          applyLook(parseLookPreset(await file.text(), initialLook));
          loadButton.title = 'Load';
        } catch (err) {
          loadButton.title = 'Load (failed, see console)';
          console.error('[DebugGui] Look preset not loaded:', err);
        }
      });
    });
    presetFolder.addButton({ title: 'Reset' }).on('click', () => applyLook(initialLook));
  }

  // ── 03 · Post-Processing ─────────────────────────────────────────────────────────────────────
  const postFolder = gui.addFolder('03 · Post-Processing', true);
  if (postFolder) {
    const toolState: { postEnabled: boolean; debugView: DebugViewMode; aaMode: AAMode } = {
      postEnabled: true,
      debugView: backend.post.flags.debugView,
      aaMode: backend.post.flags.aaMode,
    };
    const sliders = new Map<keyof PostProfileConfig, { refresh(): void }>();
    const slider = (folder: FolderApi, key: keyof PostProfileConfig, label: string): void => {
      const [min, max, step] = PROFILE_RANGES[key];
      sliders.set(key, folder.addBinding(def, key, { label, min, max, step }));
    };
    const passMode = (
      folder: FolderApi,
      pass: 'lensFlare' | 'bokeh' | 'gtao',
      intensity: 'lensFlareIntensity' | 'bokehAperture' | 'gtaoIntensity',
      visibleValue: number
    ): void => {
      folder
        .addBinding(look, pass, { label: 'Pass', options: { Auto: 'auto', On: 'on', Off: 'off' } })
        .on('change', (ev) => {
          if (applying) return;
          backend.setPostFlags({ [pass]: ev.value });
          if (ev.value === 'on' && def[intensity] === 0) {
            def[intensity] = visibleValue;
            sliders.get(intensity)?.refresh();
          }
        });
    };

    postFolder.addBinding(toolState, 'postEnabled', { label: 'Enabled' }).on('change', (ev) => {
      backend.setPostProcessingEnabled(ev.value);
    });

    postFolder
      .addBinding(toolState, 'debugView', {
        label: 'Debug View',
        options: {
          Final: 'final',
          Depth: 'depth',
          Normal: 'normal',
          Velocity: 'velocity',
          GTAO: 'gtao',
          Bloom: 'bloom',
          'Lens Flare': 'flare',
        },
      })
      .on('change', (ev) => backend.setPostFlags({ debugView: ev.value }));

    // One folder per pass, in the order `PostStack` chains them. Keep both in sync.
    const gtaoFolder = postFolder.addFolder({ title: '1 · GTAO', expanded: false });
    passMode(gtaoFolder, 'gtao', 'gtaoIntensity', 1.0);
    slider(gtaoFolder, 'gtaoIntensity', 'Intensity');
    slider(gtaoFolder, 'gtaoRadius', 'Radius');

    const bokehFolder = postFolder.addFolder({ title: '2 · Bokeh (DoF)', expanded: false });
    passMode(bokehFolder, 'bokeh', 'bokehAperture', 0.65);
    slider(bokehFolder, 'bokehFocusDistance', 'Focus Dist');
    slider(bokehFolder, 'bokehAperture', 'Aperture');
    slider(bokehFolder, 'bokehMaxBlur', 'Max Blur');

    const bloomFolder = postFolder.addFolder({ title: '3 · Bloom', expanded: true });
    bloomFolder
      .addBinding(look, 'bloomMode', {
        label: 'Mode',
        options: { 'Karis Pyramid': 'pyramid', '2D Optical FFT': 'fft', Off: 'none' },
      })
      .on('change', (ev) => backend.setBloomMode(ev.value));
    slider(bloomFolder, 'bloomThreshold', 'Threshold');
    slider(bloomFolder, 'bloomRadius', 'Radius');
    slider(bloomFolder, 'bloomStrength', 'Strength');

    const flareFolder = postFolder.addFolder({ title: '4 · Lens Flare', expanded: false });
    passMode(flareFolder, 'lensFlare', 'lensFlareIntensity', 0.45);
    slider(flareFolder, 'lensFlareThreshold', 'Threshold');
    slider(flareFolder, 'lensFlareGhosts', 'Ghosts');
    slider(flareFolder, 'lensFlareHalo', 'Halo');
    slider(flareFolder, 'lensFlareChromatic', 'Chromatic');
    slider(flareFolder, 'lensFlareIntensity', 'Intensity');

    const gradeFolder = postFolder.addFolder({ title: '5 · Grade & Tone Map', expanded: false });
    slider(gradeFolder, 'exposure', 'Exposure');
    slider(gradeFolder, 'saturation', 'Saturation');
    gradeFolder
      .addBinding(look, 'toneMapMode', {
        label: 'ToneMap',
        options: { AgX: 'agx', ACES: 'aces', Neutral: 'neutral' },
      })
      .on('change', (ev) => backend.setToneMapMode(ev.value));
    slider(gradeFolder, 'contrast', 'Contrast');
    slider(gradeFolder, 'brightness', 'Brightness');
    gradeFolder.addBinding(def, 'tintHex', { label: 'Tint Color', view: 'color' });
    slider(gradeFolder, 'tintStrength', 'Tint Amt');

    const aaFolder = postFolder.addFolder({ title: '6 · Anti-Aliasing', expanded: false });
    aaFolder
      .addBinding(toolState, 'aaMode', {
        label: 'Mode',
        options: { SMAA: 'smaa', TRAA: 'taa', 'FXAA Lottes': 'fxaa', Off: 'none' },
      })
      .on('change', (ev) => backend.setAAMode(ev.value));

    const masteringFolder = postFolder.addFolder({ title: '7 · Mastering', expanded: false });
    slider(masteringFolder, 'sharpenStrength', 'CAS Sharpen');
    slider(masteringFolder, 'chromaticAberration', 'Chromatic CA');
    slider(masteringFolder, 'vignetteStrength', 'Vignette');
    slider(masteringFolder, 'vignetteSmoothness', 'Vig Smooth');
    slider(masteringFolder, 'filmGrainStrength', 'Film Grain');
    slider(masteringFolder, 'ditherStrength', 'TPDF Dither');
  }

  // ── 04 · Camera ──────────────────────────────────────────────────────────────────────────────
  const camFolder = gui.addFolder('04 · Camera', false);
  if (camFolder) {
    const camState = { orbit: true };
    camFolder.addBinding(camState, 'orbit', { label: 'OrbitControls' }).on('change', (ev) => {
      backend.cameraRig.setOrbitEnabled(ev.value);
    });
    camFolder.addBinding(backend.cameraRig, 'baseFov', { label: 'FOV', min: 15, max: 90, step: 0.5 });
    camFolder.addBinding(backend.cameraRig, 'useParallax', { label: 'Mouse Parallax' });
    camFolder.addBinding(backend.cameraRig, 'useBrownian', { label: 'Brownian Shake' });
    camFolder.addBinding(backend.cameraRig, 'useDollyZoomCompensation', { label: 'Dolly Zoom' });

    camFolder.addButton({ title: 'Log Camera Pose' }).on('click', () => {
      const c = backend.cameraRig.camera;
      const t = backend.cameraRig.target;
      const pose = {
        position: {
          x: +c.position.x.toFixed(3),
          y: +c.position.y.toFixed(3),
          z: +c.position.z.toFixed(3),
        },
        target: { x: +t.x.toFixed(3), y: +t.y.toFixed(3), z: +t.z.toFixed(3) },
        fov: +c.fov.toFixed(2),
      };
      console.info('[DebugGui] Camera Pose:\n', JSON.stringify(pose, null, 2));
    });
  }
}
