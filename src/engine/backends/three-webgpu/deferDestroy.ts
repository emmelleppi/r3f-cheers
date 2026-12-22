import type * as THREE from 'three/webgpu';

let installed = false;

/**
 * iOS Safari / WebKit WebGPU crash mitigation:
 * Defers GPUTexture.destroy() and GPUBuffer.destroy() until the GPU queue finishes
 * currently submitted work, preventing WebKit GPU-process page faults when render
 * targets or buffers are resized/recreated mid-flight.
 */
export function installDeferDestroy(device: GPUDevice | null | undefined): void {
  if (installed || !device || typeof GPUTexture === 'undefined' || typeof GPUBuffer === 'undefined') {
    return;
  }
  installed = true;

  const origTexDestroy = GPUTexture.prototype.destroy;
  const origBufDestroy = GPUBuffer.prototype.destroy;

  GPUTexture.prototype.destroy = function deferredTextureDestroy(this: GPUTexture): undefined {
    device.queue
      .onSubmittedWorkDone()
      .then(() => {
        origTexDestroy.call(this);
      })
      .catch(() => {
        origTexDestroy.call(this);
      });
    return undefined;
  };

  GPUBuffer.prototype.destroy = function deferredBufferDestroy(this: GPUBuffer): undefined {
    device.queue
      .onSubmittedWorkDone()
      .then(() => {
        origBufDestroy.call(this);
      })
      .catch(() => {
        origBufDestroy.call(this);
      });
    return undefined;
  };
}

/**
 * Reclaims JS heap memory immediately after a DataTexture / CompressedTexture uploads to GPU
 * (critical on iOS Safari where tab JS heap caps are tight).
 */
export function releaseAfterUpload(texture: THREE.DataTexture | THREE.Data3DTexture): void {
  const prevOnUpdate = texture.onUpdate;
  texture.onUpdate = (tex) => {
    prevOnUpdate?.(tex);
    const img = texture.image as { data?: unknown } | undefined;
    if (img?.data) {
      img.data = null;
    }
    texture.onUpdate = null;
  };
}
