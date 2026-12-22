import type { AssetManager } from '@assets/AssetManager';
import type { BackendInitOptions, RenderBackend } from '@backends/RenderBackend';
import type { Engine } from '@core/Engine';
import type { AAMode, BloomMode, ToneMapMode } from '@core/Settings';
import type { BackendStats, PostProfileConfig, ViewportMetrics } from '@core/Types';
import type { DebugGui } from '@debug/DebugGui';
import { uniform } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { CameraRig } from './CameraRig';
import { installDeferDestroy } from './deferDestroy';
import { EnvironmentHelper } from './EnvironmentHelper';
import type { GltfAssetLoader, GltfLoaderConfig, LoadedGltfAsset, QueueGltfOptions } from './GltfLoader';
import { MaterialRegistry } from './MaterialRegistry';
import { PointerPicker } from './PointerPicker';
import { DEFAULT_POST_PROFILE, PostProfile } from './PostProfile';
import { PostStack, type PostStackFlags } from './post/PostStack';

const TIMESTAMP_POLL_INTERVAL = 12;

/**
 * Three.js WebGPU + TSL backend implementing the agnostic RenderBackend contract:
 * - Hardware MSAA OFF by default (`antialias: false`); AA handled by SMAA / Custom TRAA / Custom FXAA Lottes.
 * - Built for custom `THREE.NodeMaterial` shading (zero Three.js PBR materials or Light objects).
 * - 100% custom modular `PostStack` (Jimenez Karis Bloom, 512^2 SRAM 2D FFT Bloom, Lens Flare,
 *   2-Pass CoC-Gated Bokeh, 0-Mat4 R8Unorm GTAO, Zero-Copy Ping-Pong TRAA, FXAA Lottes, Mastering).
 * - iOS WebKit GPU-process crash guard (`deferDestroy`), single batched compute submit (`enqueueCompute`),
 *   and non-stalling WebGPU hardware timestamp queries.
 */
export class ThreeWebGPUBackend implements RenderBackend {
  readonly kind = 'three-webgpu' as const;

  readonly scene = new THREE.Scene();
  readonly cameraRig = new CameraRig(45, 0.1, 150);
  readonly picker = new PointerPicker(this.cameraRig.camera);
  readonly materials = new MaterialRegistry();
  readonly defaultPostProfile = new PostProfile(DEFAULT_POST_PROFILE);
  readonly activePostProfile = new PostProfile(DEFAULT_POST_PROFILE);

  /** Offscreen renders the scene depends on. They run every frame, after compute and before the scene pass. */
  readonly prePasses: Array<() => void> = [];

  renderer!: THREE.WebGPURenderer;
  post!: PostStack;
  environment!: EnvironmentHelper;
  blueNoiseTexture: THREE.Texture | null = null;

  /** Deterministic engine clock uniform (`ctx.elapsed`, respects `?fixTime`) */
  readonly uTime = uniform(0.0);
  /** `uTime` of the previous frame, for the motion vectors of shader-animated vertices */
  readonly uPreviousTime = uniform(0.0);

  private gltfLoader: GltfAssetLoader | null = null;
  private readonly computeQueue: THREE.ComputeNode[] = [];
  private webgpuActive = false;
  private trackTimestamp = false;
  private gpuTimer: THREE.GPUTimer | null = null;
  private timestampPollPending = false;
  private lastGpuTimeMs: number | null = null;
  private usePostProcessing = true;
  private tickCount = 0;
  private ditherSeed = 0;

  get isWebGPU(): boolean {
    return this.webgpuActive;
  }

  get currentAAMode(): AAMode {
    return this.post?.flags.aaMode ?? 'smaa';
  }

  setPostProcessingEnabled(enabled: boolean): void {
    this.usePostProcessing = enabled;
  }

  setAAMode(mode: AAMode): void {
    this.post?.setFlags({ aaMode: mode });
  }

  setBloomMode(mode: BloomMode): void {
    this.post?.setFlags({ bloomMode: mode });
  }

  setToneMapMode(mode: ToneMapMode): void {
    this.post?.setFlags({ toneMapMode: mode });
  }

  setPostFlags(flags: Partial<PostStackFlags>): void {
    this.post?.setFlags(flags);
  }

  /**
   * Queues a compute node for the single batched per-frame GPU compute submission
   * (reduces WebGPU command-encoder and barrier overhead).
   */
  enqueueCompute(node: THREE.ComputeNode): void {
    this.computeQueue.push(node);
  }

  async init(options: BackendInitOptions): Promise<void> {
    this.trackTimestamp = Boolean(options.trackTimestamp);

    // Hardware MSAA is OFF by default (`antialias: false`)
    this.renderer = new THREE.WebGPURenderer({
      canvas: options.canvas,
      antialias: options.antialias ?? false,
      alpha: options.alpha ?? false,
      forceWebGL: options.forceWebGL,
      powerPreference: 'high-performance',
    });

    // Tone mapping & sRGB transfer are owned entirely by our custom `PostStack`
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    // Scenes set their background through `scene.background`: SMAANode resets the renderer clear color to black.
    this.renderer.setClearColor(0x000000, options.alpha ? 0 : 1);

    await this.renderer.init();

    const backendObj = this.renderer.backend as { isWebGPUBackend?: boolean; device?: GPUDevice };
    this.webgpuActive = Boolean(backendObj?.isWebGPUBackend);
    if (this.webgpuActive) {
      installDeferDestroy(backendObj.device);
      if (this.trackTimestamp && this.renderer.hasFeature('timestamp-query')) {
        this.gpuTimer = new THREE.GPUTimer(this.renderer);
      }
    }

    this.renderer.onDeviceLost = (info) => {
      console.error(`[ThreeWebGPUBackend] GPU device lost (${info.api}):`, info.message);
      options.onDeviceLost?.({
        api: info.api,
        message: info.message,
        reason: info.reason,
      });
    };

    if (options.lensFlare && this.defaultPostProfile.lensFlareIntensity === 0) {
      this.defaultPostProfile.lensFlareIntensity = 0.45;
    }
    if (options.bokeh && this.defaultPostProfile.bokehAperture === 0) {
      this.defaultPostProfile.bokehAperture = 0.65;
    }
    if (options.gtao && this.defaultPostProfile.gtaoIntensity === 0) {
      this.defaultPostProfile.gtaoIntensity = 1.0;
    }

    this.post = new PostStack(this.renderer, this.scene, this.cameraRig.camera, this.webgpuActive, {
      aaMode: options.aaMode ?? 'smaa',
      bloomMode: options.bloomMode ?? 'pyramid',
      toneMapMode: options.toneMapMode ?? 'agx',
      lensFlare: options.lensFlare ? 'on' : 'auto',
      bokeh: options.bokeh ? 'on' : 'auto',
      gtao: options.gtao ? 'on' : 'auto',
      debugView: options.debugView ?? 'final',
    });
    this.environment = new EnvironmentHelper(this.renderer, this.scene);
  }

  async getGltfLoader(config?: Omit<GltfLoaderConfig, 'renderer'>): Promise<GltfAssetLoader> {
    if (!this.gltfLoader) {
      const { GltfAssetLoader: LoaderCtor } = await import('./GltfLoader');
      this.gltfLoader = new LoaderCtor({
        ...config,
        renderer: this.renderer,
      });
    }
    return this.gltfLoader;
  }

  queueGltf(
    assets: AssetManager,
    id: string,
    url: string,
    options: QueueGltfOptions & Omit<GltfLoaderConfig, 'renderer'> = {}
  ): void {
    const resourcePath = url.slice(0, url.lastIndexOf('/') + 1);
    const maxAnisotropy =
      options.maxAnisotropy ??
      (this.renderer.backend as { getMaxAnisotropy?: () => number }).getMaxAnisotropy?.() ??
      8;
    const stripMaterials = options.stripMaterials !== false;
    const registry = options.materialRegistry ?? this.materials;

    assets.queue<LoadedGltfAsset>({
      id,
      weight: options.weight ?? 2,
      load: async (signal) => {
        const [{ GltfAssetLoader: LoaderCtor }, res] = await Promise.all([
          import('./GltfLoader'),
          fetch(url, { signal }),
        ]);
        if (!res.ok) {
          throw new Error(`[ThreeWebGPUBackend] Failed to load GLTF: ${url} (${res.status})`);
        }
        const loader = await this.getGltfLoader(options);
        const gltf = await loader.parse(await res.arrayBuffer(), resourcePath);
        if (maxAnisotropy > 1) {
          LoaderCtor.configureTextures(gltf.scene, maxAnisotropy);
        }
        const manifest = LoaderCtor.readAssetManifest(gltf.scene);
        const extractedMaterials = stripMaterials
          ? LoaderCtor.stripThreeMaterials(gltf.scene, registry)
          : {};
        return {
          gltf,
          scene: gltf.scene,
          manifest,
          extractedMaterials,
          dispose: () => LoaderCtor.disposeHierarchy(gltf.scene),
        };
      },
    });
  }

  setBlueNoiseBitmap(bitmap: ImageBitmap): void {
    const tex = new THREE.Texture(bitmap);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    this.blueNoiseTexture?.dispose();
    this.blueNoiseTexture = tex;
  }

  resize(viewport: ViewportMetrics): void {
    this.cameraRig.resize(viewport);
    this.renderer.setPixelRatio(viewport.renderWidth / viewport.cssWidth);
    this.renderer.setSize(viewport.cssWidth, viewport.cssHeight, false);
    this.post?.resize(viewport);
  }

  preUpdate(dt: number, elapsed: number): void {
    this.activePostProfile.copyFrom(this.defaultPostProfile);
    this.computeQueue.length = 0;
    this.uPreviousTime.value = this.uTime.value;
    this.uTime.value = elapsed;
    if (dt > 0) {
      this.tickCount++;
      this.ditherSeed = (this.tickCount % 256) * 0.61803398875;
    } else {
      this.ditherSeed = 0.0;
    }
  }

  blendPostProfile(profile: Partial<PostProfileConfig>, weight: number): void {
    this.activePostProfile.blend(profile, weight);
  }

  getPostProfile(): PostProfileConfig {
    return this.activePostProfile;
  }

  render(_dt: number): void {
    // One frame out of a few is timed, from its first pass to the end of the last one.
    const timer =
      !this.timestampPollPending && this.tickCount % TIMESTAMP_POLL_INTERVAL === 0
        ? this.gpuTimer
        : null;
    timer?.begin();

    if (this.computeQueue.length > 0) {
      this.renderer.compute(this.computeQueue);
      this.computeQueue.length = 0;
    }

    for (let i = 0; i < this.prePasses.length; i++) this.prePasses[i]!();

    if (this.usePostProcessing && this.post) {
      this.post.syncProfile(this.activePostProfile, this.ditherSeed);
      this.post.render();
    } else {
      this.renderer.render(this.scene, this.cameraRig.camera);
    }

    if (timer) {
      this.timestampPollPending = true;
      void timer
        .end()
        .then((time) => {
          if (!time || time.delta <= 0) return;
          this.lastGpuTimeMs =
            this.lastGpuTimeMs === null ? time.delta : this.lastGpuTimeMs * 0.8 + time.delta * 0.2;
        })
        .finally(() => {
          this.timestampPollPending = false;
        });
    }
  }

  resetTemporalHistory(): void {
    this.tickCount = 0;
    this.ditherSeed = 0;
    this.computeQueue.length = 0;
    this.post?.resetTemporalHistory();
  }

  async mountDebugGui(gui: DebugGui, engine: Engine): Promise<void> {
    if (!import.meta.env.DEV) return;
    const { mountThreeWebGPUDefaultGui } = await import('./setupDefaultGui');
    mountThreeWebGPUDefaultGui(gui, engine, this);
  }

  async compile(target?: unknown): Promise<void> {
    const obj = (target instanceof THREE.Object3D ? target : this.scene) as THREE.Object3D;
    const hiddenNodes: THREE.Object3D[] = [];
    obj.traverse((child) => {
      if (!child.visible) {
        child.visible = true;
        hiddenNodes.push(child);
      }
    });

    try {
      await this.renderer.compileAsync(obj, this.cameraRig.camera);
    } finally {
      for (let i = 0; i < hiddenNodes.length; i++) {
        hiddenNodes[i]!.visible = false;
      }
    }
  }

  getStats(): BackendStats {
    const info = this.renderer.info;
    return {
      backendLabel: this.webgpuActive ? 'Three WebGPU' : 'Three WebGL2 Fallback',
      isWebGPU: this.webgpuActive,
      drawCalls: info.render.drawCalls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      gpuTimeMs: this.lastGpuTimeMs,
    };
  }

  /**
   * Draws the scene and the post stack again, for measurements. Three.js renders a `pass()` once per
   * animation frame, so without a new node frame only the last quad would be drawn.
   */
  renderAgain(): void {
    const { _nodes: nodes } = this.renderer as unknown as {
      _nodes?: { nodeFrame?: { update(): void } };
    };
    nodes?.nodeFrame?.update();
    this.post.render();
  }

  private get device(): GPUDevice | undefined {
    return (this.renderer?.backend as { device?: GPUDevice } | undefined)?.device;
  }

  async gpuIdle(): Promise<void> {
    await this.device?.queue.onSubmittedWorkDone();
  }

  describeDevice(): Record<string, string | number> {
    const { device } = this;
    if (!device) return { backend: 'webgl2' };
    const { vendor, architecture, description } = device.adapterInfo ?? {};
    return {
      gpu: [vendor, architecture, description].filter(Boolean).join(' ') || 'unknown',
      timestamps: device.features.has('timestamp-query') ? 'yes' : 'no',
      f16: device.features.has('shader-f16') ? 'yes' : 'no',
      rg11b10: device.features.has('rg11b10ufloat-renderable') ? 'yes' : 'no',
      storageBuffers: device.limits.maxStorageBuffersPerShaderStage,
      workgroup: device.limits.maxComputeInvocationsPerWorkgroup,
    };
  }

  dispose(): void {
    this.computeQueue.length = 0;
    this.prePasses.length = 0;
    this.materials.dispose();
    this.gltfLoader?.dispose();
    this.gltfLoader = null;
    this.environment?.dispose();
    this.cameraRig.dispose();
    this.blueNoiseTexture?.dispose();
    this.blueNoiseTexture = null;
    this.post?.dispose();
    this.renderer?.dispose();
  }
}
