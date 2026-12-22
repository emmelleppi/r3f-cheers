import type { AssetManager } from '@assets/AssetManager';
import { type AssetManifest, type AssetManifestMesh, isAssetManifest } from '@assets/AssetManifest';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import * as THREE from 'three/webgpu';
import type { ExtractedMaterialMeta, MaterialRegistry } from './MaterialRegistry';

export type * from '@assets/AssetManifest';

export interface LoadedGltfAsset {
  gltf: GLTF;
  scene: THREE.Group;
  manifest: AssetManifest | null;
  /** Lightweight PBR metadata extracted before stripping heavy Three.js materials */
  extractedMaterials: Record<string, ExtractedMaterialMeta>;
  dispose: () => void;
}

export interface QueueGltfOptions {
  weight?: number;
  maxAnisotropy?: number;
  /** Strips heavy Three.js PBR materials immediately after parse (default true) */
  stripMaterials?: boolean;
  /** Optional MaterialRegistry to bind custom `THREE.NodeMaterial`s by material name / `userData.materialId` */
  materialRegistry?: MaterialRegistry;
}

export interface GltfLoaderConfig {
  /** Base path for Draco WASM/JS decoders if your GLBs use KHR_draco_mesh_compression */
  dracoDecoderPath?: string;
  /** Base path for Basis/KTX2 transcoder if your GLBs use KHR_texture_basisu */
  ktx2TranscoderPath?: string;
  /** Enable EXT_meshopt_compression support (enabled by default, zero extra network fetch) */
  useMeshopt?: boolean;
  /** Renderer reference required only when enabling KTX2 support detection */
  renderer?: THREE.WebGPURenderer;
}

export interface CustomAttributeSummary {
  meshName: string;
  attributes: string[];
  extras: Record<string, unknown>;
}

/**
 * Modern GLTF/GLB loader supporting Meshopt, optional Draco & KTX2,
 * Forge `extras.assetManifest` v1 reading, and clean access to custom vertex attributes
 * (e.g. `_AO`, `_DAOP`, `_DAON`, `_PACK0`, `_PART`) and node `userData` / `extras`.
 */
export class GltfAssetLoader {
  private readonly loader = new GLTFLoader();
  private readonly config: GltfLoaderConfig;
  private draco: DRACOLoader | null = null;
  private ktx2: KTX2Loader | null = null;
  private decodersReady: Promise<void> | null = null;

  constructor(config: GltfLoaderConfig = {}) {
    this.config = config;
    if (config.useMeshopt !== false) {
      this.loader.setMeshoptDecoder(MeshoptDecoder);
    }
  }

  private ensureOptionalDecoders(): Promise<void> {
    if (this.decodersReady) return this.decodersReady;
    this.decodersReady = (async () => {
      if (this.config.dracoDecoderPath && !this.draco) {
        const { DRACOLoader: DracoCtor } = await import('three/addons/loaders/DRACOLoader.js');
        this.draco = new DracoCtor();
        this.draco.setDecoderPath(this.config.dracoDecoderPath);
        this.loader.setDRACOLoader(this.draco);
      }
      if (this.config.ktx2TranscoderPath && !this.ktx2) {
        const { KTX2Loader: Ktx2Ctor } = await import('three/addons/loaders/KTX2Loader.js');
        this.ktx2 = new Ktx2Ctor();
        this.ktx2.setTranscoderPath(this.config.ktx2TranscoderPath);
        if (this.config.renderer) {
          this.ktx2.detectSupport(this.config.renderer);
        }
        this.loader.setKTX2Loader(this.ktx2);
      }
    })();
    return this.decodersReady;
  }

  async load(url: string): Promise<GLTF> {
    await this.ensureOptionalDecoders();
    return this.loader.loadAsync(url);
  }

  async parse(data: ArrayBuffer, resourcePath = ''): Promise<GLTF> {
    await this.ensureOptionalDecoders();
    return this.loader.parseAsync(data, resourcePath);
  }

  /**
   * Queues a `.glb` / `.gltf` load into the backend-agnostic `AssetManager` preloader:
   * fetches with AbortSignal support, parses via GLTFLoader (Meshopt/Draco/KTX2),
   * extracts any embedded Forge `extras.assetManifest`, configures texture anisotropy,
   * and attaches a complete `dispose()` helper.
   */
  queueInto(assets: AssetManager, id: string, url: string, options: QueueGltfOptions = {}): void {
    const resourcePath = url.slice(0, url.lastIndexOf('/') + 1);
    assets.queue<LoadedGltfAsset>({
      id,
      weight: options.weight ?? 2,
      load: async (signal) => {
        const res = await fetch(url, { signal });
        if (!res.ok) {
          throw new Error(`[GltfAssetLoader] Failed to load GLTF: ${url} (${res.status})`);
        }
        const buffer = await res.arrayBuffer();
        const gltf = await this.parse(buffer, resourcePath);
        if (options.maxAnisotropy && options.maxAnisotropy > 1) {
          GltfAssetLoader.configureTextures(gltf.scene, options.maxAnisotropy);
        }
        const manifest = GltfAssetLoader.readAssetManifest(gltf.scene);
        const extractedMaterials =
          options.stripMaterials !== false
            ? GltfAssetLoader.stripThreeMaterials(gltf.scene, options.materialRegistry)
            : {};
        return {
          gltf,
          scene: gltf.scene,
          manifest,
          extractedMaterials,
          dispose: () => GltfAssetLoader.disposeHierarchy(gltf.scene),
        };
      },
    });
  }

  /**
   * Strips heavy Three.js PBR materials (`MeshStandardMaterial` / `MeshPhysicalMaterial`)
   * immediately on load, extracts lightweight scalar metadata, disposes the Three.js materials,
   * and binds custom `THREE.NodeMaterial`s via `MaterialRegistry` (or a minimal placeholder).
   */
  static stripThreeMaterials(
    root: THREE.Object3D,
    registry?: MaterialRegistry
  ): Record<string, ExtractedMaterialMeta> {
    const extracted: Record<string, ExtractedMaterialMeta> = {};
    const toDispose = new Set<THREE.Material>();
    let fallback: THREE.NodeMaterial | null = null;

    const getFallback = (): THREE.NodeMaterial => {
      if (!fallback) fallback = new THREE.NodeMaterial();
      return fallback;
    };

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const orig = obj.material;
      const first = Array.isArray(orig) ? orig[0] : orig;
      const matId =
        (obj.userData as { materialId?: string } | undefined)?.materialId ||
        first?.name ||
        obj.name ||
        'default';

      if (first && !extracted[matId]) {
        const std = first as THREE.MeshStandardMaterial;
        extracted[matId] = {
          name: matId,
          colorHex: std.color instanceof THREE.Color ? std.color.getHex() : 0x8b95a5,
          roughness: typeof std.roughness === 'number' ? std.roughness : 0.5,
          metalness: typeof std.metalness === 'number' ? std.metalness : 0.0,
          emissiveHex: std.emissive instanceof THREE.Color ? std.emissive.getHex() : 0x000000,
        };
      }

      if (Array.isArray(orig)) {
        for (const m of orig) {
          if (m && !(m instanceof THREE.NodeMaterial)) toDispose.add(m);
        }
      } else if (orig && !(orig instanceof THREE.NodeMaterial)) {
        toDispose.add(orig);
      }

      obj.material = registry ? registry.resolve(matId, extracted[matId]) : getFallback();
    });

    for (const m of toDispose) m.dispose();
    return extracted;
  }

  /**
   * Disposes every geometry, material, and texture inside a loaded GLTF scene graph.
   */
  static disposeHierarchy(root: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.geometry) geometries.add(obj.geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        materials.add(mat);
        for (const val of Object.values(mat)) {
          if (val instanceof THREE.Texture) textures.add(val);
        }
      }
    });

    for (const tex of textures) tex.dispose();
    for (const mat of materials) mat.dispose();
    for (const geom of geometries) geom.dispose();
  }

  /**
   * Finds and returns the embedded Forge `extras.assetManifest` v1 on any node in a loaded GLTF scene.
   */
  static readAssetManifest(root: THREE.Object3D): AssetManifest | null {
    let found: AssetManifest | null = null;
    root.traverse((obj) => {
      if (found) return;
      const candidate = (obj.userData as { assetManifest?: unknown } | undefined)?.assetManifest;
      if (isAssetManifest(candidate)) found = candidate;
    });
    return found;
  }

  /**
   * Finds the manifest entry of a loaded mesh. GLTFLoader sanitizes `object.name` ("part one.L" -> "part_oneL")
   * but keeps the glTF name in `userData.name`; multi-primitive meshes inherit it from their parent group.
   */
  static findManifestMesh(manifest: AssetManifest, mesh: THREE.Object3D): AssetManifestMesh | null {
    for (let node: THREE.Object3D | null = mesh; node; node = node.parent) {
      const name = (node.userData as { name?: string }).name ?? node.name;
      const entry = manifest.meshes.find((m) => m.node === name);
      if (entry) return entry;
    }
    return null;
  }

  /**
   * Lists all custom glTF vertex attributes (prefixed with `_` per glTF 2.0 spec,
   * automatically lowercased by Three.js GLTFLoader, e.g. `_PACK0` -> `_pack0`)
   * and node `userData` across a loaded scene.
   */
  static inspectCustomAttributes(root: THREE.Object3D): CustomAttributeSummary[] {
    const result: CustomAttributeSummary[] = [];
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const customAttrs = Object.keys(obj.geometry.attributes).filter((name) => name.startsWith('_'));
        if (customAttrs.length > 0 || Object.keys(obj.userData).length > 0) {
          result.push({
            meshName: obj.name || '(unnamed)',
            attributes: customAttrs,
            extras: obj.userData as Record<string, unknown>,
          });
        }
      }
    });
    return result;
  }

  /**
   * Reads a custom glTF attribute regardless of whether the caller passes `_AO` or `_ao`.
   */
  static getCustomAttribute(
    geometry: THREE.BufferGeometry,
    name: string
  ): THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined {
    const normalized = name.startsWith('_') ? name : `_${name}`;
    return geometry.getAttribute(normalized) ?? geometry.getAttribute(normalized.toLowerCase());
  }

  /**
   * Applies maximum supported anisotropy to all mipmapped textures in a GLTF hierarchy.
   */
  static configureTextures(root: THREE.Object3D, maxAnisotropy: number): void {
    const visited = new Set<THREE.Texture>();
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of materials) {
        if (!mat || typeof mat !== 'object') continue;
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture && !visited.has(value)) {
            visited.add(value);
            if (value.generateMipmaps) {
              value.anisotropy = Math.min(maxAnisotropy, 8);
            }
          }
        }
      }
    });
  }

  dispose(): void {
    this.draco?.dispose();
    this.ktx2?.dispose();
    this.draco = null;
    this.ktx2 = null;
  }
}
