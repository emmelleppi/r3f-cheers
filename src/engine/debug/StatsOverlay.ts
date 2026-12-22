import type { BackendStats } from '@core/Types';

/**
 * Minimal zero-dependency rolling FPS & GPU/CPU telemetry HUD (?stats).
 * Refreshes twice per second; the backend is queried only then, so other frames allocate nothing.
 */
export class StatsOverlay {
  private el: HTMLDivElement | null = null;
  private frames = 0;
  private accumTime = 0;
  private accumCpuMs = 0;
  private fps = 0;
  private avgCpuMs = 0;

  mount(parent: HTMLElement = document.body): void {
    if (this.el) return;
    this.el = document.createElement('div');
    this.el.className = 'stats-hud';
    parent.appendChild(this.el);
  }

  /** `dt` is the real frame interval in seconds, not the clamped or paused simulation step. */
  record(
    dt: number,
    cpuMs: number,
    source: { getStats(): BackendStats },
    renderW: number,
    renderH: number
  ): void {
    if (!this.el) return;
    this.frames++;
    this.accumTime += dt;
    this.accumCpuMs += cpuMs;

    if (this.accumTime >= 0.5) {
      this.fps = Math.round(this.frames / this.accumTime);
      this.avgCpuMs = this.accumCpuMs / this.frames;
      this.frames = 0;
      this.accumTime = 0;
      this.accumCpuMs = 0;

      const stats = source.getStats();
      const gpuStr = stats.gpuTimeMs !== null ? `${stats.gpuTimeMs.toFixed(2)}ms` : 'n/a';
      this.el.textContent = [
        `${stats.backendLabel} | ${renderW}x${renderH}`,
        `FPS: ${this.fps}  CPU: ${this.avgCpuMs.toFixed(2)}ms  GPU: ${gpuStr}`,
        `DC: ${stats.drawCalls}  TRI: ${stats.triangles.toLocaleString()}`,
      ].join('\n');
    }
  }

  dispose(): void {
    this.el?.remove();
    this.el = null;
  }
}
