import { color } from 'three/tsl';
import * as THREE from 'three/webgpu';

/**
 * Lightweight material descriptor for material-stripped GLBs + external KTX2 textures (`materials.json`).
 * Avoids heavy Three.js PBR materials (`MeshStandardMaterial` / `MeshPhysicalMaterial`) completely:
 * every entry maps to a custom, lean `THREE.NodeMaterial` factory.
 */
export interface MaterialSpec {
  /** Custom shader/factory key registered in `MaterialRegistry` (e.g. 'studioPbr', 'foliage', 'glass') */
  shader: string;
  colorHex?: number;
  roughness?: number;
  metalness?: number;
  emissiveHex?: number;
  emissiveIntensity?: number;
  textures?: Record<string, string>;
  params?: Record<string, number | boolean | number[]>;
}

export interface MaterialManifest {
  version: 1;
  materials: Record<string, MaterialSpec>;
}

export interface ExtractedMaterialMeta {
  name: string;
  colorHex: number;
  roughness: number;
  metalness: number;
  emissiveHex: number;
}

export type NodeMaterialFactory = (
  spec: MaterialSpec,
  meta?: ExtractedMaterialMeta
) => THREE.NodeMaterial;

/**
 * Maps stripped GLB material IDs or `materials.json` entries to custom `THREE.NodeMaterial`s.
 * Ensures zero Three.js built-in PBR uber-shaders ever enter the scene or get compiled.
 */
export class MaterialRegistry {
  private readonly factories = new Map<string, NodeMaterialFactory>();
  private readonly specs = new Map<string, MaterialSpec>();
  private readonly cache = new Map<string, THREE.NodeMaterial>();
  private fallbackMat: THREE.NodeMaterial | null = null;

  registerShader(shaderKey: string, factory: NodeMaterialFactory): this {
    this.factories.set(shaderKey, factory);
    return this;
  }

  loadManifest(manifest: MaterialManifest): this {
    for (const [id, spec] of Object.entries(manifest.materials)) {
      this.specs.set(id, spec);
    }
    return this;
  }

  registerMaterial(materialId: string, spec: MaterialSpec): this {
    this.specs.set(materialId, spec);
    return this;
  }

  resolve(materialId: string, extracted?: ExtractedMaterialMeta): THREE.NodeMaterial {
    const cached = this.cache.get(materialId);
    if (cached) return cached;

    const spec = this.specs.get(materialId);
    if (spec) {
      const factory = this.factories.get(spec.shader);
      if (factory) {
        const mat = factory(spec, extracted);
        this.cache.set(materialId, mat);
        return mat;
      }
    }

    const defaultFactory = this.factories.get('default');
    if (defaultFactory) {
      const mat = defaultFactory(
        spec ?? {
          shader: 'default',
          colorHex: extracted?.colorHex ?? 0x8b95a5,
          roughness: extracted?.roughness ?? 0.5,
          metalness: extracted?.metalness ?? 0.0,
        },
        extracted
      );
      this.cache.set(materialId, mat);
      return mat;
    }

    return this.getFallbackMaterial();
  }

  getFallbackMaterial(): THREE.NodeMaterial {
    if (!this.fallbackMat) {
      const m = new THREE.MeshBasicNodeMaterial();
      m.colorNode = color(0x8b95a5);
      this.fallbackMat = m;
    }
    return this.fallbackMat;
  }

  dispose(): void {
    for (const mat of this.cache.values()) {
      mat.dispose();
    }
    this.cache.clear();
    this.fallbackMat?.dispose();
    this.fallbackMat = null;
    this.specs.clear();
    this.factories.clear();
  }
}
