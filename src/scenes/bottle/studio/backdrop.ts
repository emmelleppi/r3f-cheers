import { Fn, mix, texture, uniform, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';

/**
 * The printed wall behind the bottle. It is fixed to the screen and fades to white
 * at the bottom, so the floor can reuse it and stay seamless.
 */
export class Backdrop {
  private readonly scale = uniform(new THREE.Vector2(1, 1));
  private readonly image: THREE.Texture;

  constructor(image: THREE.Texture) {
    image.colorSpace = THREE.SRGBColorSpace;
    this.image = image;
  }

  /** Colour at a screen position, with uv.y growing downwards as in `screenUV`. */
  readonly color = Fn(([uv]: [THREE.Node<'vec2'>]) => {
    const y = uv.y.oneMinus().clamp(0, 1);
    const p = uv.sub(0.5).mul(this.scale).add(0.5);
    const picture = texture(this.image, p.flipY()).rgb;
    return mix(vec3(0.94), picture, y.mul(y).mul(0.92));
  });

  resize(aspect: number): void {
    const image = this.image.image as { width: number; height: number };
    const ratio = aspect / (image.width / image.height);
    this.scale.value.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
  }
}
