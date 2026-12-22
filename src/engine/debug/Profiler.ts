import type { RenderBackend } from '@backends/RenderBackend';
import type { ProfileStage, SceneController, ViewportMetrics } from '@core/Types';

/** The parts of the engine the profiler needs. */
export interface ProfilerHost {
  readonly backend: RenderBackend;
  readonly viewport: ViewportMetrics;
  readonly scenes: { readonly current: SceneController | null };
  readonly warmup: { readonly timings: ReadonlyMap<string, number> };
  isRenderSuspended: boolean;
}

export interface FrameSummary {
  fps: number;
  p50: number;
  p95: number;
  cpu: number;
  frames: number;
}

export interface StageResult extends StageCost {
  label: string;
  /** `once` spread over the frames it runs in. */
  perFrame: number;
}

/** Fixed-size history of frame times, so recording never allocates. */
export class FrameHistory {
  private readonly intervals: Float32Array;
  private readonly cpu: Float32Array;
  private cursor = 0;
  private count = 0;

  constructor(readonly capacity = 240) {
    this.intervals = new Float32Array(capacity);
    this.cpu = new Float32Array(capacity);
  }

  add(intervalMs: number, cpuMs: number): void {
    this.intervals[this.cursor] = intervalMs;
    this.cpu[this.cursor] = cpuMs;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.count = Math.min(this.count + 1, this.capacity);
  }

  clear(): void {
    this.cursor = 0;
    this.count = 0;
  }

  summary(): FrameSummary {
    const { count } = this;
    if (count === 0) return { fps: 0, p50: 0, p95: 0, cpu: 0, frames: 0 };
    const sorted = this.intervals.slice(0, count).sort();
    const mean = (values: Float32Array) => values.reduce((sum, v) => sum + v, 0) / count;
    return {
      fps: 1000 / Math.max(mean(sorted), 1e-3),
      p50: sorted[Math.ceil(count * 0.5) - 1]!,
      p95: sorted[Math.ceil(count * 0.95) - 1]!,
      cpu: mean(this.cpu.subarray(0, count)),
      frames: count,
    };
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const median = (values: number[]) =>
  values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Work submitted for one sample. Long enough to hide the resolution of the clock. */
const SAMPLE_MS = 50;
const MAX_REPEATS = 64;
const ROUNDS = 3;

export interface StageCost {
  /** Milliseconds of one run, from the submit to the end of the work on the GPU. */
  once: number;
  /** Milliseconds of JavaScript to submit it. When close to `once`, the GPU is not the limit. */
  js: number;
}

/**
 * Cost of one run of a stage: it is submitted many times in a row and the queue is awaited.
 * It works on every phone, and unlike timestamp queries it does not count twice the vertex and
 * fragment work that a tiled GPU overlaps.
 */
export async function measureStage(stage: ProfileStage, idle: () => Promise<void>): Promise<StageCost> {
  let js = 0;
  const sample = async (repeats: number): Promise<number> => {
    await idle();
    const start = performance.now();
    for (let i = 0; i < repeats; i++) stage.submit();
    js = (performance.now() - start) / repeats;
    await idle();
    return performance.now() - start;
  };
  await sample(2);
  let repeats = 2;
  while (repeats < MAX_REPEATS && (await sample(repeats)) < SAMPLE_MS) repeats *= 2;
  const rounds: StageCost[] = [];
  for (let i = 0; i < ROUNDS; i++) {
    // What is left after removing a single run has no fixed cost of waking up and waiting.
    const one = await sample(1);
    const many = await sample(repeats);
    rounds.push({ once: Math.max(0, (many - one) / (repeats - 1)), js });
  }
  return { once: median(rounds.map((r) => r.once)), js: median(rounds.map((r) => r.js)) };
}

/**
 * Performance panel for real devices, in production too (`?profile`).
 * Shows live frame times, switches single stages off, and runs a test that measures every
 * stage and writes a report that can be copied or shared. Nothing is ever sent anywhere.
 */
export class Profiler {
  private readonly history = new FrameHistory();
  private readonly errors: string[] = [];
  private root: HTMLElement | null = null;
  private live: HTMLElement | null = null;
  private output: HTMLElement | null = null;
  private runButton: HTMLButtonElement | null = null;
  private timer = 0;
  /** From the start of the page to the first frame. */
  private readyMs = 0;
  private running = false;
  private disposed = false;

  constructor(private readonly host: ProfilerHost) {
    window.addEventListener('error', this.handleError);
    window.addEventListener('unhandledrejection', this.handleRejection);
  }

  record(intervalMs: number, cpuMs: number): void {
    this.history.add(intervalMs, cpuMs);
  }

  /** Call when the scene is ready. */
  mount(): void {
    if (this.root || this.disposed) return;
    this.readyMs = performance.now();
    const root = document.createElement('section');
    root.className = 'profiler';
    root.setAttribute('aria-label', 'Performance');

    this.live = document.createElement('pre');
    this.live.className = 'profiler__live';
    root.append(this.live);

    const switches = document.createElement('div');
    switches.className = 'profiler__switches';
    switches.hidden = true;
    for (const stage of this.stages) switches.append(this.createSwitch(stage));

    this.output = document.createElement('pre');
    this.output.className = 'profiler__report';
    this.output.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'profiler__actions';
    this.runButton = this.createButton('Run test', () => void this.run());
    const copy = this.createButton('Copy', async () => {
      await navigator.clipboard.writeText(this.report);
      copy.textContent = 'Copied';
      await wait(1500);
      copy.textContent = 'Copy';
    });
    actions.append(this.runButton, copy);
    if ('share' in navigator) {
      actions.append(this.createButton('Share', () => navigator.share({ text: this.report })));
    }
    const toggle = this.createButton('Parts', () => {
      switches.hidden = !switches.hidden;
      toggle.setAttribute('aria-expanded', String(!switches.hidden));
    });
    toggle.setAttribute('aria-expanded', 'false');
    actions.append(toggle);
    root.append(actions, switches, this.output);
    document.body.append(root);
    this.root = root;
    this.timer = window.setInterval(() => this.refresh(), 500);
  }

  /** Measures the scene as it is, then in its worst case, then every stage on its own. */
  async run(): Promise<void> {
    if (this.running || this.disposed) return;
    this.running = true;
    this.runButton!.disabled = true;
    try {
      this.show('Measuring: at rest…');
      const rest = await this.watch(4000);
      this.show('Measuring: shaken…');
      const stress = window.setInterval(() => this.scene?.stress(), 400);
      const shaken = await this.watch(4000);
      window.clearInterval(stress);
      this.report = this.write(rest, shaken, await this.measureStages());
      this.show(this.report);
    } catch (error) {
      this.show(`The test failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.host.isRenderSuspended = document.hidden;
      this.history.clear();
      this.running = false;
      this.runButton!.disabled = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    window.clearInterval(this.timer);
    window.removeEventListener('error', this.handleError);
    window.removeEventListener('unhandledrejection', this.handleRejection);
    this.root?.remove();
    this.root = null;
  }

  private report = 'Run the test first.';

  private get scene() {
    return this.host.scenes.current?.profile;
  }

  private get stages(): readonly ProfileStage[] {
    return this.scene?.stages ?? [];
  }

  private async watch(ms: number): Promise<FrameSummary> {
    await wait(500);
    this.history.clear();
    await wait(ms);
    return this.history.summary();
  }

  private async measureStages(): Promise<StageResult[]> {
    const { backend } = this.host;
    const idle = () => backend.gpuIdle?.() ?? Promise.resolve();
    const results: StageResult[] = [];
    this.host.isRenderSuspended = true;
    for (const stage of this.stages) {
      this.show(`Measuring: ${stage.label}…`);
      await wait(30);
      const cost = await measureStage(stage, idle);
      results.push({ label: stage.label, ...cost, perFrame: cost.once * stage.perFrame });
    }
    return results.sort((a, b) => b.perFrame - a.perFrame);
  }

  private write(rest: FrameSummary, shaken: FrameSummary, stages: StageResult[]): string {
    const { viewport, backend } = this.host;
    const total = stages.reduce((sum, stage) => sum + stage.perFrame, 0);
    const frame = (name: string, s: FrameSummary) =>
      `${name.padEnd(8)}${s.fps.toFixed(0).padStart(4)} fps  p50 ${s.p50.toFixed(1)}  p95 ${s.p95.toFixed(1)}  js ${s.cpu.toFixed(1)} ms`;
    const pairs = (values: Readonly<Record<string, string | number>>) =>
      Object.entries(values).map(([key, value]) => `${key}=${value}`);
    const off = this.stages.filter((stage) => !stage.enabled).map((stage) => stage.id);
    const loading = Array.from(this.host.warmup.timings, ([label, ms]) => `${label} ${ms.toFixed(0)}`);
    return [
      `build ${__BUILD_ID__} · ${new Date().toISOString().slice(0, 16)}`,
      `${viewport.renderWidth}x${viewport.renderHeight} of ${viewport.cssWidth}x${viewport.cssHeight} @${window.devicePixelRatio}`,
      frame('rest', rest),
      frame('shaken', shaken),
      `ready in ${this.readyMs.toFixed(0)} ms: ${loading.join(', ')}`,
      '',
      'ms                frame    once      js',
      ...stages.map(
        (s) =>
          `${s.label.padEnd(16)}${s.perFrame.toFixed(2).padStart(7)}${s.once.toFixed(2).padStart(8)}${s.js.toFixed(2).padStart(8)}`
      ),
      `${'total'.padEnd(16)}${total.toFixed(2).padStart(7)}`,
      '',
      ...pairs(this.scene?.info ?? {}),
      ...pairs(backend.describeDevice?.() ?? {}),
      `cores=${navigator.hardwareConcurrency}`,
      navigator.userAgent,
      ...(off.length > 0 ? [`switched off: ${off.join(', ')}`] : []),
      ...(this.errors.length > 0 ? ['', 'errors:', ...this.errors] : []),
    ].join('\n');
  }

  private refresh(): void {
    if (!this.live || this.running) return;
    const { fps, p50, p95, cpu } = this.history.summary();
    const { gpuTimeMs } = this.host.backend.getStats();
    const { renderWidth, renderHeight } = this.host.viewport;
    this.live.textContent = [
      `${fps.toFixed(0)} fps · ${renderWidth}x${renderHeight}`,
      `frame ${p50.toFixed(1)} / ${p95.toFixed(1)} ms`,
      `js ${cpu.toFixed(1)} ms · gpu ${gpuTimeMs === null ? 'n/a' : `${gpuTimeMs.toFixed(1)} ms`}`,
    ].join('\n');
  }

  private show(text: string): void {
    if (!this.output) return;
    this.output.hidden = false;
    this.output.textContent = text;
  }

  private createButton(label: string, action: () => unknown): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', async () => {
      try {
        await action();
      } catch {
        // Closing the share sheet rejects, and so does copying without permission.
      }
    });
    return button;
  }

  private createSwitch(stage: ProfileStage): HTMLLabelElement {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = stage.enabled;
    input.addEventListener('change', () => {
      stage.enabled = input.checked;
      this.history.clear();
    });
    label.append(input, stage.label);
    return label;
  }

  private note(message: string): void {
    if (this.errors.length < 8) this.errors.push(message.slice(0, 300));
  }

  private readonly handleError = (event: ErrorEvent): void => this.note(event.message);
  private readonly handleRejection = (event: PromiseRejectionEvent): void =>
    this.note(String(event.reason));
}
