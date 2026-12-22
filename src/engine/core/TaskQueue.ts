export interface WarmupTask {
  label?: string;
  run: () => Promise<void> | void;
}

/**
 * Frame-sliced GPU warmup & shader precompilation queue.
 * Executes 1 heavy task per animation frame during preloading so the main thread
 * stays responsive and shaders compile before the scene reveals.
 */
export class TaskQueue {
  private readonly queue: WarmupTask[] = [];
  private totalCount = 0;
  private completedCount = 0;
  private running = false;
  /** Milliseconds spent by the tasks with the same label, GPU included when they wait for it. */
  readonly timings = new Map<string, number>();

  add(task: WarmupTask): void {
    this.queue.push(task);
    this.totalCount++;
  }

  get progress(): number {
    if (this.totalCount === 0) return 1;
    return this.completedCount / this.totalCount;
  }

  get isDone(): boolean {
    return this.queue.length === 0 && !this.running;
  }

  /**
   * Call once per frame during the init/preload phase.
   * Returns true once all queued tasks have completed.
   */
  step(): boolean {
    if (this.running) return false;
    const next = this.queue.shift();
    if (!next) return true;

    this.running = true;
    const start = performance.now();
    const result = next.run();
    if (result instanceof Promise) {
      result
        .catch((err) => {
          console.warn(`[TaskQueue] Task "${next.label ?? 'unnamed'}" failed:`, err);
        })
        .finally(() => {
          this.completedCount++;
          this.running = false;
          this.time(next, start);
        });
      return false;
    }

    this.completedCount++;
    this.running = false;
    this.time(next, start);
    return this.queue.length === 0;
  }

  private time({ label = 'unnamed' }: WarmupTask, start: number): void {
    this.timings.set(label, (this.timings.get(label) ?? 0) + performance.now() - start);
  }

  async drainAll(): Promise<void> {
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      await next.run();
      this.completedCount++;
    }
  }

  clear(): void {
    this.queue.length = 0;
    this.totalCount = 0;
    this.completedCount = 0;
    this.running = false;
  }
}
