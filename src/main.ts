import * as THREE from 'three/webgpu';
import { positionWorld, screenUV, smoothstep } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGui } from './core/gui';
import { params } from './core/params';
import { createRenderer } from './core/renderer';
import { Backdrop } from './scene/backdrop';
import { createStudioEnvironment } from './scene/studio';

function showMessage(text: string): void {
  const element = document.querySelector<HTMLElement>('#message')!;
  element.textContent = text;
  element.hidden = false;
}

async function main(): Promise<void> {
  const renderer = await createRenderer(document.querySelector<HTMLElement>('#app')!);
  if (!renderer) {
    showMessage('This demo needs WebGPU. Try a recent version of Chrome, Edge, Safari or Firefox.');
    return;
  }

  const [image, gltf] = await Promise.all([
    new THREE.TextureLoader().loadAsync('./bg.jpg'),
    new GLTFLoader().loadAsync('./bottle.glb'),
  ]);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 10, 200);
  camera.position.set(0, 12, 60);

  const backdrop = new Backdrop(image);
  scene.backgroundNode = backdrop.color(screenUV);
  scene.environment = createStudioEnvironment(renderer);

  const floorMaterial = new THREE.MeshBasicNodeMaterial();
  floorMaterial.colorNode = backdrop
    .color(screenUV)
    .mul(smoothstep(1, 6, positionWorld.xz.length()).mul(0.3).add(0.7));
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), floorMaterial);
  scene.add(floor);

  const bottle = gltf.scene;
  bottle.scale.setScalar(1);
  const glass = new THREE.MeshPhysicalNodeMaterial({
    color: params.glassColor,
    roughness: 0.05,
    transmission: 1,
    thickness: 1,
  });
  const cap = new THREE.MeshStandardNodeMaterial({ color: params.capColor, metalness: 1, roughness: 0.3 });
  bottle.traverse((object) => {
    if (object instanceof THREE.Mesh) object.material = object.name.includes('Cap') ? cap : glass;
  });
  bottle.children[0]!.scale.setScalar(1);
  bottle.position.y = 10.4;
  scene.add(bottle);

  const resize = () => {
    const { innerWidth: width, innerHeight: height } = window;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    backdrop.resize(camera.aspect);
  };
  window.addEventListener('resize', resize);
  resize();

  createGui();
  await renderer.setAnimationLoop(() => {
    glass.color.set(params.glassColor);
    cap.color.set(params.capColor);
    renderer.render(scene, camera);
  });
}

main().catch((error: unknown) => {
  console.error(error);
  showMessage('Something went wrong while starting the demo.');
});
