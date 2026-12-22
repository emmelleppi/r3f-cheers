import { Signal } from '@core/Signal';

export interface RafVideoOptions {
  src?: string;
  loop?: boolean;
  muted?: boolean;
  playsInline?: boolean;
  crossOrigin?: 'anonymous' | 'use-credentials' | '';
  preload?: 'none' | 'metadata' | 'auto';
}

/**
 * Race-condition-safe HTMLVideoElement state machine for RAF / scroll loops:
 * - Prevents `AbortError: The play() request was interrupted by a call to pause()`
 * - Uses `requestVideoFrameCallback` so GPU video textures / light atlases only update
 *   when a new video frame actually decodes (24/30 fps instead of 60/120 Hz).
 */
export class RafVideo {
  readonly element: HTMLVideoElement;
  readonly onVideoFrame = new Signal<[mediaTime: number]>();

  private wantPlay = false;
  private playPromise: Promise<void> | null = null;
  private rvfcHandle: number | null = null;
  private frameDirty = false;
  private disposed = false;

  constructor(elementOrOptions: HTMLVideoElement | RafVideoOptions = {}) {
    if (typeof HTMLVideoElement !== 'undefined' && elementOrOptions instanceof HTMLVideoElement) {
      this.element = elementOrOptions;
    } else {
      const opts = elementOrOptions as RafVideoOptions;
      const v = document.createElement('video');
      v.loop = opts.loop ?? true;
      v.muted = opts.muted ?? true;
      v.playsInline = opts.playsInline ?? true;
      v.preload = opts.preload ?? 'auto';
      if (opts.crossOrigin !== undefined) v.crossOrigin = opts.crossOrigin;
      if (opts.src) v.src = opts.src;
      this.element = v;
    }

    this.scheduleNextFrameCallback();
  }

  get isReady(): boolean {
    return this.element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
  }

  get isPlaying(): boolean {
    return !this.element.paused && !this.element.ended && this.isReady;
  }

  /**
   * Returns true once per newly decoded video frame (clears the dirty flag).
   * Falls back to `isPlaying` on browsers without `requestVideoFrameCallback`.
   */
  consumeFrameDirty(): boolean {
    if (typeof this.element.requestVideoFrameCallback !== 'function') {
      return this.isPlaying;
    }
    if (!this.frameDirty) return false;
    this.frameDirty = false;
    return true;
  }

  /**
   * Call safely every frame (e.g. `rafVideo.setPlaying(sectionRange.isActive)`).
   */
  setPlaying(shouldPlay: boolean): void {
    if (this.disposed) return;
    this.wantPlay = shouldPlay;

    if (shouldPlay) {
      if (this.element.paused && !this.playPromise) {
        this.startPlay();
      }
    } else if (!this.element.paused && !this.playPromise) {
      this.element.pause();
    }
  }

  seekTo(timeSec: number): void {
    if (!this.isReady) return;
    this.element.currentTime = Math.max(0, timeSec);
    this.frameDirty = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.wantPlay = false;

    if (this.rvfcHandle !== null && typeof this.element.cancelVideoFrameCallback === 'function') {
      this.element.cancelVideoFrameCallback(this.rvfcHandle);
      this.rvfcHandle = null;
    }

    this.element.pause();
    this.element.removeAttribute('src');
    this.element.load();
    this.onVideoFrame.clear();
  }

  private startPlay(): void {
    const promise = this.element.play();
    if (!promise) return;
    this.playPromise = promise;
    promise
      .then(() => {
        this.playPromise = null;
        if (!this.wantPlay || this.disposed) {
          this.element.pause();
        }
      })
      .catch(() => {
        this.playPromise = null;
      });
  }

  private scheduleNextFrameCallback(): void {
    if (typeof this.element.requestVideoFrameCallback !== 'function') return;
    this.rvfcHandle = this.element.requestVideoFrameCallback((_now, meta) => {
      if (this.disposed) return;
      this.frameDirty = true;
      this.onVideoFrame.dispatch(meta.mediaTime ?? this.element.currentTime);
      this.scheduleNextFrameCallback();
    });
  }
}
