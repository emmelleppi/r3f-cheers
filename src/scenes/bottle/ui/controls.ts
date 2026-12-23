import './controls.css';
import type { ThreeWebGPUBackend } from '@backends/three-webgpu/ThreeWebGPUBackend';
import type { Sound } from '@bottle/audio/sound';
import { PhoneMotion } from '@bottle/physics/phone';
import type { BottlePointer } from '@bottle/physics/pointer';
import { state } from '@bottle/state';
import { DRINK_NAMES, DRINKS, type DrinkName } from '@scenes/sceneConfig';
import { capArt, drinkDetails } from './caps';

const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

const ICONS = {
  grab: icon(
    '<path d="M9 11.5V5.2a1.7 1.7 0 0 1 3.4 0v5.3M12.4 10.5a1.6 1.6 0 0 1 3.2 0v1M15.6 11.3a1.6 1.6 0 0 1 3.2 0V15a6 6 0 0 1-6 6h-.8a6 6 0 0 1-4.7-2.3L4.3 15a1.7 1.7 0 0 1 2.5-2.2L9 14.7v-3.2"/>'
  ),
  draw: icon(
    '<path d="m4 15 11.6-11.6a2.3 2.3 0 0 1 3.3 0l1 1a2.3 2.3 0 0 1 0 3.3L8.3 19.3 3 21l1-6Zm9-8.8 4.2 4.2M4 15l4.3 4.3M13 21h8"/>'
  ),
  help: icon(
    '<path stroke-width="3" d="M7.3 8a4.8 4.8 0 0 1 9.5.5c0 3.4-4.8 3.1-4.8 6.3"/><circle cx="12" cy="19.3" r="1.6" fill="currentColor" stroke="none"/>'
  ),
  close: icon('<path d="m6 6 12 12M6 18 18 6"/>'),
  reset: icon('<path d="M4 11a8 8 0 1 1 1.7 6M4 4.5V11h6.5"/>'),
  sound: icon(
    '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path class="on" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/><path class="off" d="m16 9.5 5 5m0-5-5 5"/>'
  ),
  shake: icon(
    '<rect x="8" y="4" width="8" height="16" rx="2"/><path d="M4.5 8.5v7M1.8 10.5v3M19.5 8.5v7M22.2 10.5v3"/>'
  ),
};

function tool(label: string, name: keyof typeof ICONS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `tool ${name}`;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = `${ICONS[name]}<span>${label}</span>`;
  return button;
}

/** `change` returns the state that was really reached, including a denied motion permission. */
function toggle(
  label: string,
  name: keyof typeof ICONS,
  pressed: boolean,
  change: (on: boolean) => boolean | Promise<boolean>
): HTMLButtonElement {
  const button = tool(label, name);
  const show = (on: boolean) => button.setAttribute('aria-pressed', String(on));
  show(pressed);
  button.addEventListener('click', async () =>
    show(await change(button.getAttribute('aria-pressed') !== 'true'))
  );
  return button;
}

export interface ControlTargets {
  setDrink(name: DrinkName): Promise<void>;
  pointer: BottlePointer;
  sound: Sound;
  phone: PhoneMotion;
  physics: { standUp(): void };
}

/** Reflect the latest tap immediately, then confirm the drink once its model has loaded. */
function drinkPicker(
  choose: (name: DrinkName) => Promise<void>,
  caption: HTMLElement,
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
    const drink = drinkDetails(name);
    const number = DRINK_NAMES.indexOf(name) + 1;
    caption.innerHTML = `<span class="kind"><b>0${number} / 0${DRINK_NAMES.length}</b>${drink.kind}</span><strong>${drink.name}</strong>`;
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

function instructions(motion: boolean) {
  const dialog = document.createElement('dialog');
  dialog.className = 'guide';
  dialog.setAttribute('aria-labelledby', 'how-to');
  dialog.innerHTML = `<h2 id="how-to">How to play</h2>
    <ul>
      <li>${ICONS.grab}<span><b>Grab the bottle</b>Drag it around and let go to toss it.</span></li>
      <li>${ICONS.reset}<span><b>Stand it up</b>Double-tap the scene with Draw off.</span></li>
      <li>${capArt('beer')}<span><b>Pick a drink</b>Tap a bottle cap to switch drinks.</span></li>
      <li>${ICONS.draw}<span><b>Draw in the mist</b>Turn on Draw with beer, cola or water. Turn it off to grab again.</span></li>
      ${motion ? `<li>${ICONS.shake}<span><b>Shake your phone</b>Enable Shake to tilt the bottle with your phone.</span></li>` : ''}
    </ul>
    <button class="tool effects" type="button">Post effects</button>`;
  const close = tool('Close', 'close');
  close.addEventListener('click', () => dialog.close());
  dialog.append(close);
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    )
      dialog.close();
  });
  return dialog;
}

/** The scene remains interactive between controls. Only the help dialog traps focus. */
export function createControls(app: ControlTargets, backend: ThreeWebGPUBackend) {
  const { pointer, sound, phone, physics } = app;
  const bar = document.createElement('div');
  bar.id = 'controls';
  bar.innerHTML = `<div class="brand" role="img" aria-label="Cheers!"><div class="wordmark" data-text="Cheers!">Cheers!</div></div>
    <div class="hint" aria-hidden="true"><span>Drag me!</span>
      <svg viewBox="0 0 96 53" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M88 4C83 26 59 29 59 17 59 5 83 11 67 31 53 48 30 48 6 36m7-11L5 36l8 13"/>
      </svg>
    </div>`;
  const caption = document.createElement('div');
  caption.className = 'caption';
  caption.setAttribute('aria-live', 'polite');
  caption.setAttribute('aria-atomic', 'true');
  const tools = document.createElement('div');
  tools.className = 'tools';
  const motion = PhoneMotion.available;
  const dialog = instructions(motion);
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
  const picker = drinkPicker(
    (name) => {
      dismiss();
      return app.setDrink(name);
    },
    caption,
    notify
  );
  bar.append(tools, caption, picker, notice, dialog);
  const draw = toggle('Draw', 'draw', false, (on) => {
    hint.querySelector('span')!.textContent = on ? 'Draw here!' : 'Drag me!';
    hint.hidden = false;
    pointer.drawing = on;
    return on;
  });
  tools.append(draw);
  const updateDraw = () => {
    draw.hidden = DRINKS[state.drink].chill === 0;
    if (draw.hidden) {
      pointer.drawing = false;
      draw.setAttribute('aria-pressed', 'false');
    }
  };
  updateDraw();
  const reset = tool('Stand up', 'reset');
  reset.addEventListener('click', () => {
    dismiss();
    physics.standUp();
  });
  tools.append(reset);
  if (motion) {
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
  const help = tool('How to play', 'help');
  help.setAttribute('aria-haspopup', 'dialog');
  help.addEventListener('click', () => dialog.showModal());
  tools.append(
    toggle('Sound', 'sound', !sound.muted, (on) => {
      sound.setMuted(!on);
      return on;
    }),
    help
  );
  document.body.append(bar);
  let panel: HTMLElement | undefined;
  const showPost = async () => {
    dialog.close();
    try {
      const { postPanel } = await import('./post');
      if (!bar.isConnected) return;
      if (!panel) {
        panel = postPanel(backend, () => help.focus());
        bar.append(panel);
      }
      dismiss();
      panel.hidden = false;
      panel.querySelector('button')?.focus({ preventScroll: true });
    } catch (error) {
      console.error('Could not open post effects', error);
      notify('Couldn’t load post effects. Please try again.');
    }
  };
  dialog.querySelector('.effects')!.addEventListener('click', showPost);
  if (new URLSearchParams(location.search).has('post')) void showPost();
  return {
    updateDraw,
    remove() {
      window.clearTimeout(clearNotice);
      canvas.removeEventListener('pointerdown', dismiss);
      dialog.close();
      bar.remove();
    },
  };
}
