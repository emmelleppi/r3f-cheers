import { App } from './app';
import { createGui } from './core/gui';
import { createRenderer } from './core/renderer';

function showMessage(text: string): void {
  const element = document.querySelector<HTMLElement>('#message')!;
  element.textContent = text;
  element.hidden = false;
}

async function main(): Promise<void> {
  const renderer = await createRenderer(document.querySelector<HTMLElement>('#app')!);
  if (!renderer) {
    showMessage('This demo needs WebGPU. Try a recent version of Chrome, Edge, Safari or Firefox.');
    return;
  }

  const app = await App.create(renderer);
  const resize = () => app.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', resize);
  resize();
  createGui();
  if (import.meta.env.DEV) Object.assign(window, { app });
  await renderer.setAnimationLoop((time) => app.frame(time));
}

main().catch((error: unknown) => {
  console.error(error);
  showMessage('Something went wrong while starting the demo.');
});
