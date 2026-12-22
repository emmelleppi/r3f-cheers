import * as THREE from 'three/webgpu';

/** Returns null when the browser has no usable WebGPU adapter. */
export async function createRenderer(container: HTMLElement): Promise<THREE.WebGPURenderer | null> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;

  const renderer = new THREE.WebGPURenderer({
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  await renderer.init();
  container.appendChild(renderer.domElement);
  return renderer;
}
