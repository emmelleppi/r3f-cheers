import { createRandom } from '@bottle/random';
import { HEIGHT } from '@profile';
import * as THREE from 'three/webgpu';

/** Unwrapped abrasion mask. Mipmaps keep hairlines from sparkling on a moving bottle. */
export function createWearMap(): THREE.CanvasTexture {
  const random = createRandom(533);
  const canvas = document.createElement('canvas');
  const size = 1024;
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.fillRect(0, 0, size, size);
  c.lineCap = 'round';
  c.strokeStyle = '#fff';
  for (let i = 0; i < 320; i++) {
    // Contact with other bottles leaves short, nearly parallel marks near the
    // heel and shoulder. Isolated scratches elsewhere can run in any direction.
    const belt = i < 160;
    const x = random() * size;
    const y = belt
      ? ((i < 80 ? 1.1 : 10.3) + (random() - random()) * 1.4) * (size / HEIGHT)
      : random() * size;
    const angle = (random() - 0.5) * (belt ? 0.32 : Math.PI);
    const length = 4 + random() ** 3 * (belt ? 28 : 64);
    const count = 1 + Math.floor(random() ** 2 * 5);
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    for (let j = 0; j < count; j++) {
      const start = random() * length * 0.5;
      const h = random() * 8;
      c.globalAlpha = 0.06 + random() ** 2 * 0.39;
      c.lineWidth = 0.4 + random() * 0.95;
      c.beginPath();
      c.moveTo(start, h);
      c.quadraticCurveTo(start + length * 0.4, h + random() * 2, length, h - random());
      c.stroke();
    }
    c.restore();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.flipY = false;
  map.wrapS = THREE.RepeatWrapping;
  return map;
}
