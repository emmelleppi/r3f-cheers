import './controls.css';
import type { ThreeWebGPUBackend } from '@backends/three-webgpu/ThreeWebGPUBackend';
import type { Sound } from '@bottle/audio/sound';
import { PhoneMotion } from '@bottle/physics/phone';
import { state } from '@bottle/state';
import { DRINK_NAMES, DRINKS, type DrinkName } from '@scenes/sceneConfig';
import { capArt, drinkDetails } from './caps';
import { createCredits } from './credits';

const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

const ICONS = {
  sound: icon(
    '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path class="on" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/><path class="off" d="m16 9.5 5 5m0-5-5 5"/>'
  ),
  shake: icon(
    '<rect x="8" y="4" width="8" height="16" rx="2"/><path d="M4.5 8.5v7M1.8 10.5v3M19.5 8.5v7M22.2 10.5v3"/>'
  ),
};

/** `change` returns the state that was really reached, including a denied motion permission. */
function toggle(
  label: string,
  name: keyof typeof ICONS,
  pressed: boolean,
  change: (on: boolean) => boolean | Promise<boolean>
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `tool ${name}`;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = `${ICONS[name]}<span>${label}</span>`;
  const show = (on: boolean) => button.setAttribute('aria-pressed', String(on));
  show(pressed);
  button.addEventListener('click', async () =>
    show(await change(button.getAttribute('aria-pressed') !== 'true'))
  );
  return button;
}

export interface ControlTargets {
  setDrink(name: DrinkName): Promise<void>;
  sound: Sound;
  phone: PhoneMotion;
}

/** Reflect the latest tap immediately, then confirm the drink once its model has loaded. */
function drinkPicker(
  choose: (name: DrinkName) => Promise<void>,
  notify: (message: string) => void
): HTMLElement {
  const group = document.createElement('div');
  group.className = 'drinks';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Drink');
  let latest = 0;
  const select = (name: DrinkName) => {
    for (const [i, button] of Array.from(group.children).entries())
      button.setAttribute('aria-pressed', String(DRINK_NAMES[i] === name));
  };
  for (const name of DRINK_NAMES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = DRINKS[name].name;
    button.setAttribute('aria-label', DRINKS[name].name);
    button.setAttribute('aria-description', drinkDetails(name).name);
    button.innerHTML = `${capArt(name)}<span class="tip">${drinkDetails(name).name}</span>`;
    button.addEventListener('click', async () => {
      if (name === state.drink && !group.hasAttribute('aria-busy')) return;
      const request = ++latest;
      select(name);
      group.setAttribute('aria-busy', 'true');
      try {
        await choose(name);
      } catch (error) {
        if (request === latest)
          notify(`Couldn’t load ${drinkDetails(name).name}. Tap its cap to retry.`);
        console.error(`Could not load ${name}`, error);
      }
      if (request !== latest) return;
      group.removeAttribute('aria-busy');
      if (state.drink !== name) select(state.drink);
      const url = new URL(location.href);
      url.searchParams.set('drink', state.drink);
      history.replaceState(null, '', url);
    });
    group.append(button);
  }
  select(state.drink);
  return group;
}

export function createControls(app: ControlTargets, backend: ThreeWebGPUBackend) {
  const { sound, phone } = app;
  const bar = document.createElement('div');
  bar.id = 'controls';
  bar.innerHTML = `<div class="hint" aria-hidden="true"><span>Drag me!</span>
      <svg viewBox="0 0 96 53" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M88 4C83 26 59 29 59 17 59 5 83 11 67 31 53 48 30 48 6 36m7-11L5 36l8 13"/>
      </svg>
    </div>`;
  const tools = document.createElement('div');
  tools.className = 'tools';
  const notice = document.createElement('div');
  notice.className = 'notice';
  notice.setAttribute('role', 'status');
  let clearNotice: number | undefined;
  const notify = (message: string) => {
    window.clearTimeout(clearNotice);
    notice.textContent = message;
    clearNotice = window.setTimeout(() => {
      notice.textContent = '';
    }, 3500);
  };
  const hint = bar.querySelector<HTMLElement>('.hint')!;
  const dismiss = () => {
    hint.hidden = true;
  };
  const canvas = document.getElementById('app-canvas')!;
  canvas.addEventListener('pointerdown', dismiss);
  const picker = drinkPicker((name) => {
    dismiss();
    return app.setDrink(name);
  }, notify);
  const credits = createCredits();
  bar.append(tools, picker, credits.footer, notice);
  if (PhoneMotion.available) {
    tools.append(
      toggle('Shake', 'shake', false, async (on) => {
        dismiss();
        if (on) {
          const started = await phone.start();
          if (!started) notify('Allow motion access in your browser to use Shake.');
          return started;
        }
        phone.stop();
        return false;
      })
    );
  }
  const audio = toggle('Sound', 'sound', !sound.muted, (on) => {
    sound.setMuted(!on);
    return on;
  });
  tools.append(audio);
  document.body.append(bar);
  const showPost = async () => {
    try {
      const { postPanel } = await import('./post');
      if (!bar.isConnected) return;
      const panel = postPanel(backend, () => audio.focus());
      bar.append(panel);
      dismiss();
      panel.querySelector('button')?.focus({ preventScroll: true });
    } catch (error) {
      console.error('Could not open post effects', error);
      notify('Couldn’t load post effects. Please try again.');
    }
  };
  if (new URLSearchParams(location.search).has('post')) void showPost();
  return {
    resize: credits.resize,
    update: credits.update,
    remove() {
      window.clearTimeout(clearNotice);
      canvas.removeEventListener('pointerdown', dismiss);
      credits.dispose();
      bar.remove();
    },
  };
}
