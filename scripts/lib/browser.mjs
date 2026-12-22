/**
 * Headless Chrome over CDP for the browser checks: no npm dependencies, one page, WebGPU enabled.
 * Uses CHROME_PATH, an installed Chrome/Chromium or a Playwright download, in this order.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const isMac = process.platform === 'darwin';

export function findChrome(explicit) {
  const candidates = [explicit, process.env.CHROME_PATH];
  if (isMac) {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary'
    );
    const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
    const builds = existsSync(cache) ? readdirSync(cache).filter((n) => n.startsWith('chromium-')) : [];
    for (const build of builds.sort().reverse()) {
      for (const arch of ['chrome-mac-arm64', 'chrome-mac']) {
        for (const app of ['Google Chrome for Testing', 'Chromium']) {
          candidates.push(join(cache, build, arch, `${app}.app`, 'Contents', 'MacOS', app));
        }
      }
    }
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }
  const found = candidates.find((path) => path && existsSync(path));
  if (!found) throw new Error('Chrome/Chromium not found. Pass --chrome <path> or set CHROME_PATH.');
  return found;
}

/** Base URL of a Vite dev or preview server that is already listening. */
export function serverUrl(server) {
  return `http://127.0.0.1:${server.httpServer.address().port}/`;
}

/**
 * Launches Chrome with a single page at device pixel ratio 1.
 * `errors` collects console errors and uncaught exceptions since the last `open()`.
 */
export async function launchBrowser({ chrome, width = 1280, height = 720, args = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'template-chrome-'));
  const child = spawn(
    findChrome(chrome),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      '--enable-unsafe-webgpu',
      ...(isMac ? ['--use-gl=angle', '--use-angle=metal'] : []),
      '--ignore-gpu-blocklist',
      '--no-first-run',
      '--no-default-browser-check',
      ...args,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  const exited = new Promise((resolve) => child.once('exit', resolve));
  let socket;

  const close = async () => {
    process.off('SIGINT', interrupt);
    process.off('exit', killChild);
    socket?.close();
    child.kill();
    await exited;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  };
  // Do not leave Chrome behind when the script crashes.
  const killChild = () => child.kill();
  process.on('exit', killChild);
  const interrupt = () => void close().finally(() => process.exit(130));
  process.on('SIGINT', interrupt);

  try {
    const endpoint = await devtoolsEndpoint(child);
    const targets = await (await fetch(`http://127.0.0.1:${new URL(endpoint).port}/json/list`)).json();
    socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    return { ...(await createPage(socket, width, height)), close };
  } catch (err) {
    await close();
    throw err;
  }
}

function devtoolsEndpoint(child) {
  return new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error('Timed out waiting for Chrome DevTools.')), 12000);
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Chrome exited early with code ${code}: ${log}`)));
    child.stderr.on('data', (chunk) => {
      log += chunk;
      const match = log.match(/DevTools listening on (ws:\S+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve(match[1]);
    });
  });
}

async function createPage(socket, width, height) {
  const errors = [];
  const pending = new Map();
  let lastId = 0;
  let onLoad;

  socket.addEventListener('message', ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (id) {
      const { resolve, reject } = pending.get(id);
      pending.delete(id);
      if (error) reject(new Error(error.message));
      else resolve(result);
    } else if (method === 'Page.loadEventFired') {
      onLoad?.();
    } else if (method === 'Runtime.exceptionThrown') {
      const { exception, text } = params.exceptionDetails;
      errors.push(exception?.description ?? text);
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      errors.push(params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++lastId, { resolve, reject });
      socket.send(JSON.stringify({ id: lastId, method, params }));
    });

  /** Runs a self-contained function in the page and returns its JSON-serializable result. */
  const evaluate = async (fn, ...args) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });

  return {
    errors,
    evaluate,

    /** Navigates and waits for `load`. */
    async open(url) {
      const loaded = new Promise((resolve) => {
        onLoad = resolve;
      });
      errors.length = 0;
      const { errorText } = await send('Page.navigate', { url });
      if (errorText) throw new Error(`${errorText}: ${url}`);
      await loaded;
    },

    /** Runs a function before the scripts of every following page; returns the function that removes it. */
    async addInitScript(fn, ...args) {
      const source = `(${fn})(...${JSON.stringify(args)})`;
      const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source });
      return () => send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    },

    /** Waits until the preloader is done, then for `frames` more animation frames. */
    waitReady: (frames = 5, timeoutMs = 15000) =>
      evaluate(
        async (frames, timeoutMs) => {
          const deadline = performance.now() + timeoutMs;
          const preloader = document.getElementById('preloader');
          while (preloader && preloader.dataset.state !== 'ready') {
            if (performance.now() > deadline) throw new Error('Timed out waiting for the ready state');
            await new Promise((resolve) => setTimeout(resolve, 40));
          }
          for (let i = 0; i < frames; i++) await new Promise(requestAnimationFrame);
        },
        frames,
        timeoutMs
      ),

    /** API that owns the canvas: asking for the other context type returns null. */
    graphicsApi: () =>
      evaluate(() => {
        const canvas = document.querySelector('canvas');
        if (canvas?.getContext('webgpu')) return 'webgpu';
        return canvas?.getContext('webgl2') ? 'webgl2' : 'none';
      }),

    async screenshot() {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      return Buffer.from(data, 'base64');
    },
  };
}
