import * as THREE from 'three/webgpu';
import { pass, screenUV, smoothstep, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';

export function createPipeline(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
): THREE.RenderPipeline {
  const beauty = pass(scene, camera).getTextureNode();
  const smooth = smaa(beauty) as unknown as THREE.Node<'vec4'>;
  const glow = bloom(beauty, 0.18, 0.4, 1.4);
  const vignette = smoothstep(0.45, 1.05, screenUV.sub(0.5).length().mul(1.35)).mul(0.28).oneMinus();
  return new THREE.RenderPipeline(renderer, vec4(smooth.rgb.add(glow.rgb).mul(vignette), 1));
}
