import './post.css';
import type { ThreeWebGPUBackend } from '@backends/three-webgpu/ThreeWebGPUBackend';
import type { PostProfileConfig } from '@core/Types';

/** Small non-modal editor: keep the bottle draggable while adjusting the image. */
export function postPanel(backend: ThreeWebGPUBackend, onClose: () => void) {
  const profile = backend.defaultPostProfile;
  const flags = backend.post.flags;
  const initial = { ...profile };
  const modes = { toneMapMode: flags.toneMapMode, aaMode: flags.aaMode, bloomMode: flags.bloomMode };
  const panel = document.createElement('section');
  panel.className = 'post';
  panel.setAttribute('aria-label', 'Post-processing');
  panel.innerHTML = `<header><h2>Post effects</h2>
    <button class="bypass" aria-pressed="false">Bypass</button>
    <button class="restore">Reset</button>
    <button class="dismiss" aria-label="Close post effects">×</button></header>
    <div class="groups" role="group" aria-label="Effect category"></div>
    <fieldset></fieldset>`;
  const bypass = panel.querySelector<HTMLButtonElement>('.bypass')!;
  const groups = panel.querySelector('.groups')!;
  const fields = panel.querySelector('fieldset')!;
  const refresh: (() => void)[] = [];

  function group(title: string) {
    const button = document.createElement('button');
    const page = document.createElement('div');
    button.textContent = title;
    page.hidden = groups.childElementCount > 0;
    button.setAttribute('aria-pressed', String(!page.hidden));
    button.onclick = () => {
      for (const tab of groups.children) tab.setAttribute('aria-pressed', String(tab === button));
      for (const row of fields.children) (row as HTMLElement).hidden = row !== page;
    };
    groups.append(button);
    fields.append(page);
    return page;
  }

  function slider(
    page: HTMLElement,
    key: keyof PostProfileConfig,
    title: string,
    min: number,
    max: number,
    step = 0.01
  ) {
    const row = document.createElement('label');
    const input = document.createElement('input');
    const value = document.createElement('output');
    Object.assign(input, { type: 'range', name: key, min, max, step });
    const sync = () => {
      input.value = String(profile[key]);
      value.value = profile[key].toFixed(step < 0.01 ? 3 : 2);
      if (key === 'sharpenStrength' || key === 'chromaticAberration')
        input.disabled = flags.aaMode === 'none';
      if (key.startsWith('bloom')) input.disabled = flags.bloomMode === 'none';
    };
    input.oninput = () => {
      profile[key] = input.valueAsNumber;
      sync();
    };
    refresh.push(sync);
    row.append(title, input, value);
    page.append(row);
  }

  function mode<K extends keyof typeof modes>(
    page: HTMLElement,
    key: K,
    title: string,
    choices: Record<string, (typeof modes)[K]>
  ) {
    const row = document.createElement('label');
    const select = document.createElement('select');
    select.name = key;
    for (const [label, value] of Object.entries(choices)) select.add(new Option(label, value));
    select.onchange = () => {
      backend.setPostFlags({ [key]: select.value });
      for (const sync of refresh) sync();
    };
    refresh.push(() => {
      select.value = flags[key];
    });
    row.append(title, select);
    page.append(row);
  }

  const light = group('Bloom');
  mode(light, 'bloomMode', 'Mode', { Pyramid: 'pyramid', FFT: 'fft', Off: 'none' });
  slider(light, 'bloomStrength', 'Strength', 0, 2.5);
  slider(light, 'bloomRadius', 'Radius', 0, 1);
  slider(light, 'bloomThreshold', 'Threshold', 0.01, 3);
  const color = group('Color');
  mode(color, 'toneMapMode', 'Tone map', { Neutral: 'neutral', ACES: 'aces', AgX: 'agx' });
  slider(color, 'exposure', 'Exposure', 0.2, 2.5);
  slider(color, 'saturation', 'Saturation', 0, 2);
  slider(color, 'contrast', 'Contrast', 0.5, 1.6);
  const detail = group('Detail');
  mode(detail, 'aaMode', 'Anti-aliasing', { SMAA: 'smaa', FXAA: 'fxaa', Off: 'none' });
  slider(detail, 'sharpenStrength', 'Sharpen', 0, 1);
  slider(detail, 'chromaticAberration', 'Color fringe', 0, 0.03, 0.001);
  slider(detail, 'ditherStrength', 'Dither', 0, 2);
  const finish = group('Finish');
  slider(finish, 'vignetteStrength', 'Vignette', 0, 1);
  slider(finish, 'vignetteSmoothness', 'Softness', 0.1, 0.95);
  slider(finish, 'filmGrainStrength', 'Film grain', 0, 1);
  slider(finish, 'brightness', 'Brightness', -0.3, 0.3);

  const enable = (on: boolean) => {
    backend.setPostProcessingEnabled(on);
    bypass.setAttribute('aria-pressed', String(!on));
    fields.disabled = !on;
  };
  bypass.onclick = () => enable(fields.disabled);
  panel.querySelector<HTMLButtonElement>('.restore')!.onclick = () => {
    enable(true);
    Object.assign(profile, initial);
    backend.setPostFlags(modes);
    for (const sync of refresh) sync();
  };
  const close = () => {
    enable(true);
    panel.hidden = true;
    onClose();
  };
  panel.querySelector<HTMLButtonElement>('.dismiss')!.onclick = close;
  panel.onkeydown = (event) => {
    if (event.key === 'Escape') close();
  };
  for (const sync of refresh) sync();
  return panel;
}
