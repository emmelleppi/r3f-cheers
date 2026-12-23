import type { Sound } from '@bottle/audio/sound';
import { PhoneMotion } from '@bottle/physics/phone';
import type { BottlePointer } from '@bottle/physics/pointer';
import { state } from '@bottle/state';
import { DRINK_NAMES, DRINKS, type DrinkName } from '@scenes/sceneConfig';

const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

const ICONS = {
  draw: icon(
    '<path d="M9 11.5V5.2a1.7 1.7 0 0 1 3.4 0v5.3M12.4 10.5a1.6 1.6 0 0 1 3.2 0v1M15.6 11.3a1.6 1.6 0 0 1 3.2 0V15a6 6 0 0 1-6 6h-.8a6 6 0 0 1-4.7-2.3L4.3 15a1.7 1.7 0 0 1 2.5-2.2L9 14.7v-3.2"/>'
  ),
  sound: icon(
    '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path class="on" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/><path class="off" d="m16 9.5 5 5m0-5-5 5"/>'
  ),
  shake: icon(
    '<rect x="8" y="4" width="8" height="16" rx="2"/><path d="M4.5 8.5v7M1.8 10.5v3M19.5 8.5v7M22.2 10.5v3"/>'
  ),
};

/** A round button that stays pressed. `change` returns the state that was really reached. */
export function toggle(
  label: string,
  name: keyof typeof ICONS,
  pressed: boolean,
  change: (on: boolean) => boolean | Promise<boolean>
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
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
  pointer: BottlePointer;
  sound: Sound;
  phone: PhoneMotion;
}

/** One coloured dot per drink. The choice goes in the address, so it can be shared. */
function drinkPicker(choose: (name: DrinkName) => Promise<void>): HTMLElement {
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
    button.setAttribute('aria-pressed', String(name === state.drink));
    button.style.setProperty('--liquid', DRINKS[name].liquidColor);
    button.addEventListener('click', async () => {
      const request = ++latest;
      select(name);
      group.setAttribute('aria-busy', 'true');
      try {
        await choose(name);
      } catch (error) {
        console.error(`Could not load ${name}`, error);
      }
      if (request !== latest) return;
      group.removeAttribute('aria-busy');
      select(state.drink);
      const url = new URL(location.href);
      url.searchParams.set('drink', state.drink);
      history.replaceState(null, '', url);
    });
    group.append(button);
  }
  return group;
}

/** The bar at the bottom. Returns it, removing it is up to the caller. */
export function createControls(app: ControlTargets) {
  const { pointer, sound, phone } = app;
  const bar = document.createElement('div');
  bar.id = 'controls';
  const tools = document.createElement('div');
  tools.className = 'tools';
  bar.append(
    drinkPicker((name) => app.setDrink(name)),
    tools
  );
  const draw = toggle('Draw', 'draw', false, (on) => (pointer.drawing = on));
  tools.append(draw);
  const updateDraw = () => {
    draw.hidden = DRINKS[state.drink].chill === 0;
    if (draw.hidden) {
      pointer.drawing = false;
      draw.setAttribute('aria-pressed', 'false');
    }
  };
  updateDraw();
  tools.append(
    toggle('Sound', 'sound', !sound.muted, (on) => {
      sound.setMuted(!on);
      return on;
    })
  );
  if (PhoneMotion.available) {
    tools.append(
      toggle('Shake', 'shake', false, async (on) => {
        if (on) return phone.start();
        phone.stop();
        return false;
      })
    );
  }
  document.body.append(bar);
  return { updateDraw, remove: () => bar.remove() };
}
