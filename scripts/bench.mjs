#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
/**
 * Frame benchmark of the served production build. Run it with `pnpm bench`, which builds first.
 *
 *   pnpm bench                                        the page as published
 *   pnpm bench --query "" --query "scale=0.5"         compare public query flags
 *   node scripts/bench.mjs --dev --query "aa=smaa" --query "aa=taa"   compare development flags
 *
 * Every round visits all cases in turn, so slow drifts of the machine affect them equally. Two controls come
 * first: `empty` (animation loop only) and `clear` (one GPU clear) show the floor of this environment.
 * Timings depend on the machine and never fail the run; errors, resizes and GPU resources created after the
 * warm-up do. Close other GPU work first, and compare only cases of the same run.
 */
import { parseArgs } from 'node:util';
import { createServer, preview } from 'vite';
import { launchBrowser, serverUrl } from './lib/browser.mjs';

const { values: options } = parseArgs({
  options: {
    query: { type: 'string', multiple: true, default: [''] },
    frames: { type: 'string', default: '300' },
    warmup: { type: 'string', default: '120' },
    rounds: { type: 'string', default: '3' },
    width: { type: 'string', default: '1920' },
    height: { type: 'string', default: '1080' },
    dev: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
  },
});
const count = (name) => {
  const value = Number(options[name]);
  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} must be a positive integer`);
  return value;
};
const [frames, warmup, rounds, width, height] = ['frames', 'warmup', 'rounds', 'width', 'height'].map(
  count
);

const cases = [
  {
    id: 'empty',
    control: true,
    start: () =>
      requestAnimationFrame(function loop() {
        requestAnimationFrame(loop);
      }),
  },
  { id: 'clear', control: true, start: startClearLoop },
  ...options.query.map((query) => ({ id: `?${query.replace(/^\?/, '')}`, runs: [] })),
];
for (const c of cases) c.runs = [];

const root = fileURLToPath(new URL('..', import.meta.url));
const address = { host: '127.0.0.1', port: 0 };
const server = options.dev
  ? await createServer({ root, server: address, logLevel: 'silent' })
  : await preview({ root, preview: address, logLevel: 'silent' });
let browser;
let failed = false;
try {
  if (options.dev) await server.listen();
  const base = serverUrl(server);
  // Without this flag Chrome rounds GPU timestamps to 0.1 ms.
  browser = await launchBrowser({ width, height, args: ['--enable-webgpu-developer-features'] });
  await browser.addInitScript(instrumentPage);

  for (let round = 0; round < rounds; round++) {
    for (const c of cases) {
      await browser.open(c.control ? `${base}robots.txt` : base + c.id);
      if (c.control) await browser.evaluate(c.start);
      else await browser.waitReady();
      const run = await browser.evaluate(measure, warmup, frames);
      c.runs.push(run);
      for (const problem of [...browser.errors, ...run.problems]) {
        failed = true;
        console.error(`[bench] ${c.id}: ${problem}`);
      }
    }
  }
  print();
} catch (err) {
  failed = true;
  console.error('[bench] ERROR:', err);
} finally {
  await browser?.close();
  await server.close();
}
process.exit(failed ? 1 : 0);

function print() {
  if (options.json) {
    const results = cases.map(({ id, runs }) => ({ id, runs }));
    console.log(
      JSON.stringify({ width, height, frames, warmup, rounds, dev: options.dev, results }, null, 2)
    );
    return;
  }
  console.log(
    `[bench] ${options.dev ? 'development server' : 'production build'} · ${width}x${height} · ` +
      `${rounds} rounds of ${frames} frames after ${warmup} · ms, median [min-max] of the rounds`
  );
  const spread = (runs, pick) => {
    const values = runs.map(pick).filter((v) => v !== null);
    if (values.length === 0) return 'n/a';
    values.sort((a, b) => a - b);
    const median = values[Math.floor(values.length / 2)];
    return `${median.toFixed(2)} [${values[0].toFixed(2)}-${values.at(-1).toFixed(2)}]`;
  };
  console.table(
    Object.fromEntries(
      cases.map(({ id, runs }) => [
        id,
        {
          canvas: runs[0].canvas ?? '-',
          'frame p95': spread(runs, (r) => r.interval.p95),
          'late frames': runs.reduce((sum, r) => sum + r.lateFrames, 0),
          'CPU p50': spread(runs, (r) => r.cpu.p50),
          'CPU p95': spread(runs, (r) => r.cpu.p95),
          'GPU p50': spread(runs, (r) => r.gpu.p50),
          'GPU p95': spread(runs, (r) => r.gpu.p95),
          'GPU MiB': runs[0].liveMiB.toFixed(1),
          'peak MiB': Math.max(...runs.map((r) => r.peakMiB)).toFixed(1),
        },
      ])
    )
  );
  const unknown = new Set(cases.flatMap((c) => c.runs.flatMap((r) => r.unknownFormats)));
  if (unknown.size > 0) console.log(`Not counted in MiB: ${[...unknown].join(', ')}`);
}

/** Control case, runs in the page: a canvas cleared once per frame. */
async function startClearLoop() {
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  document.body.style.margin = '0';
  const canvas = document.body.appendChild(document.createElement('canvas'));
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const context = canvas.getContext('webgpu');
  context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat() });
  requestAnimationFrame(function loop() {
    const encoder = device.createCommandEncoder();
    const view = context.getCurrentTexture().createView();
    encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] }).end();
    device.queue.submit([encoder.finish()]);
    requestAnimationFrame(loop);
  });
}

/** Runs before the app: records frame timings and explicit WebGPU allocations. */
function instrumentPage() {
  const probe = {
    recording: false,
    intervals: [],
    cpu: [],
    gpu: [],
    created: [],
    live: 0,
    peak: 0,
    unknownFormats: new Set(),
    onFrame: null,
  };
  window.benchProbe = probe;

  // Frame clock. All callbacks of one frame share the same timestamp.
  const raf = window.requestAnimationFrame.bind(window);
  let timestamp = null;
  let cpuMs = 0;
  const closeFrame = (next) => {
    if (timestamp !== null) {
      endGpuFrame();
      if (probe.recording) {
        probe.intervals.push(next - timestamp);
        probe.cpu.push(cpuMs);
      }
      probe.onFrame?.();
    }
    timestamp = next;
    cpuMs = 0;
  };
  window.requestAnimationFrame = (callback) =>
    raf((now) => {
      if (now !== timestamp) closeFrame(now);
      const start = performance.now();
      callback(now);
      cpuMs += performance.now() - start;
    });

  let endGpuFrame = () => {};
  if (typeof GPUDevice === 'undefined') return;

  // Explicit allocations: canvas images, staging and driver overhead are not visible here.
  const sizes = new WeakMap();
  const track = (resource, bytes, name) => {
    sizes.set(resource, bytes);
    probe.live += bytes;
    probe.peak = Math.max(probe.peak, probe.live);
    if (probe.recording) probe.created.push(name);
  };
  for (const { prototype } of [GPUBuffer, GPUTexture]) {
    const { destroy } = prototype;
    prototype.destroy = function () {
      probe.live -= sizes.get(this) ?? 0;
      sizes.delete(this);
      return destroy.call(this);
    };
  }
  const { createBuffer, createTexture } = GPUDevice.prototype;
  GPUDevice.prototype.createBuffer = function (descriptor) {
    const buffer = createBuffer.call(this, descriptor);
    track(buffer, buffer.size, `buffer "${buffer.label}" (${buffer.size} B)`);
    return buffer;
  };
  GPUDevice.prototype.createTexture = function (descriptor) {
    const texture = createTexture.call(this, descriptor);
    track(
      texture,
      textureBytes(texture),
      `texture "${texture.label}" ${texture.width}x${texture.height}`
    );
    return texture;
  };
  function textureBytes(texture) {
    const channels = { r: 1, rg: 2, rgba: 4, bgra: 4 };
    const plain = texture.format.match(/^(rgba|bgra|rg|r)(8|16|32)/);
    const packed = /^(rgb10a2|rg11b10|rgb9e5|depth24plus$|depth32float$)/.test(texture.format);
    const bytes = packed
      ? 4
      : plain
        ? (channels[plain[1]] * plain[2]) / 8
        : { depth16unorm: 2 }[texture.format];
    if (!bytes) {
      probe.unknownFormats.add(texture.format);
      return 0;
    }
    let texels = 0;
    for (let mip = 0; mip < texture.mipLevelCount; mip++) {
      const depth = texture.depthOrArrayLayers;
      texels +=
        Math.max(1, texture.width >> mip) *
        Math.max(1, texture.height >> mip) *
        (texture.dimension === '3d' ? Math.max(1, depth >> mip) : depth);
    }
    return texels * bytes * texture.sampleCount;
  }

  // GPU time of a frame: from the first pass to the end of the last one. Passes may overlap, so their
  // durations are never added up.
  const { requestDevice } = GPUAdapter.prototype;
  GPUAdapter.prototype.requestDevice = async function (descriptor = {}) {
    if (!this.features.has('timestamp-query')) return requestDevice.call(this, descriptor);
    const requiredFeatures = [...new Set([...(descriptor.requiredFeatures ?? []), 'timestamp-query'])];
    const device = await requestDevice.call(this, { ...descriptor, requiredFeatures });
    timeFrames(device);
    return device;
  };

  function timeFrames(device) {
    const QUERIES = 256;
    const create = (usage) => createBuffer.call(device, { size: QUERIES * 8, usage });
    const slots = Array.from({ length: 8 }, () => ({
      busy: false,
      used: 0,
      set: device.createQuerySet({ type: 'timestamp', count: QUERIES }),
      resolved: create(GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC),
      readable: create(GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST),
    }));
    let slot = null;

    const { createCommandEncoder } = device;
    device.createCommandEncoder = (descriptor) => {
      const encoder = createCommandEncoder.call(device, descriptor);
      for (const method of ['beginRenderPass', 'beginComputePass']) {
        const begin = encoder[method];
        encoder[method] = (pass = {}) => {
          if (!probe.recording || pass.timestampWrites) return begin.call(encoder, pass);
          slot ??= slots.find((s) => !s.busy) ?? null;
          if (!slot || slot.used + 2 > QUERIES) return begin.call(encoder, pass);
          const timestampWrites = {
            querySet: slot.set,
            beginningOfPassWriteIndex: slot.used++,
            endOfPassWriteIndex: slot.used++,
          };
          return begin.call(encoder, { ...pass, timestampWrites });
        };
      }
      return encoder;
    };

    endGpuFrame = () => {
      if (!slot) return;
      const frame = slot;
      const { used } = frame;
      slot = null;
      frame.busy = true;
      const encoder = createCommandEncoder.call(device);
      encoder.resolveQuerySet(frame.set, 0, used, frame.resolved, 0);
      encoder.copyBufferToBuffer(frame.resolved, 0, frame.readable, 0, used * 8);
      device.queue.submit([encoder.finish()]);
      void frame.readable.mapAsync(GPUMapMode.READ, 0, used * 8).then(() => {
        const times = new BigUint64Array(frame.readable.getMappedRange(0, used * 8));
        let first = times[0];
        let last = times[1];
        for (let i = 0; i < used; i += 2) {
          if (times[i] < first) first = times[i];
          if (times[i + 1] > last) last = times[i + 1];
        }
        if (first > 0n && last > first) probe.gpu.push(Number(last - first) / 1e6);
        frame.readable.unmap();
        frame.used = 0;
        frame.busy = false;
      });
    };
  }
}

/** Runs in the page. */
async function measure(warmup, frames) {
  const probe = window.benchProbe;
  const canvas = document.querySelector('canvas');
  const canvasSize = () => (canvas ? `${canvas.width}x${canvas.height}` : null);
  const advance = (total) =>
    new Promise((resolve) => {
      let done = 0;
      probe.onFrame = () => {
        if (++done >= total) resolve();
      };
    });

  await advance(warmup);
  const size = canvasSize();
  probe.recording = true;
  await advance(frames);
  probe.recording = false;
  await new Promise((resolve) => setTimeout(resolve, 200)); // pending GPU readbacks

  const summary = (values) => {
    if (values.length === 0) return { p50: null, p95: null, samples: 0 };
    const sorted = values.slice().sort((a, b) => a - b);
    const at = (q) => sorted[Math.ceil(q * sorted.length) - 1];
    return { p50: at(0.5), p95: at(0.95), samples: sorted.length };
  };
  const interval = summary(probe.intervals);
  const problems = [];
  if (canvasSize() !== size) problems.push(`Canvas resized from ${size} to ${canvasSize()}`);
  if (document.querySelector('.engine-fallback')) problems.push('The fallback screen is visible');
  if (probe.created.length > 0) {
    const names = [...new Set(probe.created)].slice(0, 5).join(', ');
    problems.push(`${probe.created.length} GPU resources created after the warm-up: ${names}`);
  }
  return {
    canvas: size,
    interval,
    lateFrames: probe.intervals.filter((ms) => ms > interval.p50 * 1.5).length,
    cpu: summary(probe.cpu),
    gpu: summary(probe.gpu),
    liveMiB: probe.live / 2 ** 20,
    peakMiB: probe.peak / 2 ** 20,
    unknownFormats: [...probe.unknownFormats],
    problems,
  };
}
