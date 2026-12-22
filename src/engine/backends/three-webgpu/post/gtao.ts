import {
  clamp,
  cos,
  dot,
  exp,
  Fn,
  float,
  floor,
  If,
  max,
  normalize,
  perspectiveDepthToViewZ,
  rtt,
  sin,
  sqrt,
  sub,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
  viewportCoordinate,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { type FloatNode, ignNode, type Vec3Node, type Vec4Node } from '../tsl/commonNodes';

export interface GtaoUniforms {
  invRes: THREE.Node<'vec2'>;
  tanHalfFovX: FloatNode;
  tanHalfFovY: FloatNode;
  camNear: FloatNode;
  camFar: FloatNode;
  radius: FloatNode;
  intensity: FloatNode;
  ditherSeed: FloatNode;
}

export interface GtaoPassResult {
  aoNode: Vec4Node;
  disposables: Array<{ dispose(): void }>;
}

/**
 * 100% Custom 0-Mat4 / 0-Acos Half-Res `R8Unorm` GTAO + 4-Tap Vogel Joint-Bilateral Denoise:
 * - Reconstructs view-space positions with 3 scalar FMAs (tanHalfFovX/Y), 0 mat4 multiplies, 0 acos()
 * - Early-outs sky (depth >= 0.9999) and masked emissive surfaces (normal.a <= 0.01)
 * - Writes into 1 byte/pixel `R8Unorm` render targets (8x smaller than RGBA16F)
 */
export function buildCustomGtaoPass(
  sceneDepthNode: THREE.TextureNode,
  sceneDepthTexObj: THREE.Texture,
  sceneNormalNode: THREE.TextureNode,
  useTemporal: boolean,
  u: GtaoUniforms
): GtaoPassResult {
  const numSlices = useTemporal ? 2 : 3;
  const stepsPerSide = 3;

  // Depth is read without interpolation, so its position is the texel center: half a pixel of error is enough
  // to occlude a surface seen at a grazing angle.
  const texelCenter = (sampleUv: THREE.Node<'vec2'>): THREE.Node<'vec2'> =>
    floor(clamp(sampleUv, 0.0, 0.9999).div(u.invRes))
      .add(0.5)
      .mul(u.invRes);

  const viewPosAt = (sampleUv: THREE.Node<'vec2'>, depth: FloatNode): Vec3Node => {
    const viewZ = perspectiveDepthToViewZ(depth, u.camNear, u.camFar);
    const ndc = sampleUv.mul(2.0).sub(1.0);
    return vec3(
      ndc.x.mul(u.tanHalfFovX).mul(viewZ.negate()),
      // Texture V points down, view Y points up. The wrong sign makes flat surfaces occlude themselves.
      ndc.y.negate().mul(u.tanHalfFovY).mul(viewZ.negate()),
      viewZ
    );
  };

  const gtaoRawNode = Fn(() => {
    const uv0 = texelCenter(uv()).toVar();
    const normSample = sceneNormalNode.sample(uv0);
    const depth0 = sceneDepthNode.sample(uv0).r;
    const aoMask = clamp(normSample.a, 0.0, 1.0);
    const aoOut = float(1.0).toVar();

    If(aoMask.greaterThan(0.01).and(depth0.lessThan(0.9999)).and(u.intensity.greaterThan(0.001)), () => {
      const N = normalize(vec3(normSample.xy.mul(2.0).sub(1.0), normSample.z)).toVar();
      const P = viewPosAt(uv0, depth0).toVar();
      const negZ = max(P.z.negate(), float(0.05));
      const screenRadius = clamp(
        u.radius.div(negZ.mul(u.tanHalfFovY)),
        float(0.004),
        float(0.085)
      ).toVar();
      const aspectRatio = u.tanHalfFovY.div(max(u.tanHalfFovX, float(1e-4)));

      const noiseA = ignNode(viewportCoordinate.xy, u.ditherSeed);
      const noiseS = ignNode(viewportCoordinate.xy.add(vec2(19.0, 41.0)), u.ditherSeed);
      const occSum = float(0.0).toVar();

      for (let s = 0; s < numSlices; s++) {
        const phi = noiseA.add(float(s)).mul(Math.PI / numSlices);
        const dir = vec2(cos(phi).mul(aspectRatio), sin(phi)).toVar();
        const maxCosPos = float(-1.0).toVar();
        const maxCosNeg = float(-1.0).toVar();

        for (let k = 1; k <= stepsPerSide; k++) {
          const frac = float(k).sub(noiseS.mul(0.5)).div(float(stepsPerSide));
          const stepOff = dir.mul(screenRadius.mul(frac.mul(frac)));

          const uvP = texelCenter(uv0.add(stepOff)).toVar();
          const dP = texture(sceneDepthTexObj, uvP, float(0.0)).r;
          const vP = viewPosAt(uvP, dP).sub(P);
          const lenP = max(sqrt(dot(vP, vP)), float(1e-4));
          const falloffP = clamp(sub(1.0, lenP.div(max(u.radius, float(0.05)))), 0.0, 1.0);
          const cosP = dot(vP, N).div(lenP).mul(falloffP);
          maxCosPos.assign(max(maxCosPos, cosP));

          const uvN = texelCenter(uv0.sub(stepOff)).toVar();
          const dN = texture(sceneDepthTexObj, uvN, float(0.0)).r;
          const vN = viewPosAt(uvN, dN).sub(P);
          const lenN = max(sqrt(dot(vN, vN)), float(1e-4));
          const falloffN = clamp(sub(1.0, lenN.div(max(u.radius, float(0.05)))), 0.0, 1.0);
          const cosN = dot(vN, N).div(lenN).mul(falloffN);
          maxCosNeg.assign(max(maxCosNeg, cosN));
        }

        const sliceOcc = max(maxCosPos, float(0.0))
          .add(max(maxCosNeg, float(0.0)))
          .mul(0.5);
        occSum.addAssign(sliceOcc);
      }

      const vis = clamp(sub(1.0, occSum.div(float(numSlices)).mul(u.intensity)), 0.0, 1.0);
      aoOut.assign(sub(1.0, sub(1.0, vis).mul(aoMask)));
    });

    return vec4(aoOut, aoOut, aoOut, 1.0);
  })();

  const r8Opts = {
    depthBuffer: false,
    format: THREE.RedFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  };

  const rawRtt = rtt(gtaoRawNode, null, null, r8Opts);
  rawRtt.setResolutionScale(0.5);
  rawRtt.renderTarget!.texture.name = 'Post.GTAORaw';

  // 4-tap depth-aware Vogel bilateral denoise
  const rawTex = rawRtt.renderTarget!.texture;
  const denoiseNode = Fn(() => {
    const uv0 = uv();
    const dep = (rawRtt as unknown as Vec4Node).r.mul(0.0);
    const centerAo = texture(rawTex, uv0, float(0.0)).r;
    const centerD = texture(sceneDepthTexObj, uv0, float(0.0)).r;
    const centerZ = perspectiveDepthToViewZ(centerD, u.camNear, u.camFar);

    const accum = centerAo.toVar();
    const wSum = float(1.0).toVar();
    const rot = ignNode(viewportCoordinate.xy, u.ditherSeed).mul(Math.PI * 2);
    const cR = cos(rot);
    const sR = sin(rot);
    const taps: Array<[number, number]> = [
      [0.004, 0.002],
      [-0.003, 0.004],
      [-0.004, -0.002],
      [0.003, -0.004],
    ];

    for (let i = 0; i < taps.length; i++) {
      const [ox, oy] = taps[i]!;
      const off = vec2(
        float(ox).mul(cR).sub(float(oy).mul(sR)),
        float(ox).mul(sR).add(float(oy).mul(cR))
      );
      const sUv = clamp(uv0.add(off), 0.0, 1.0);
      const sAo = texture(rawTex, sUv, float(0.0)).r;
      const sD = texture(sceneDepthTexObj, sUv, float(0.0)).r;
      const sZ = perspectiveDepthToViewZ(sD, u.camNear, u.camFar);
      const w = exp(sZ.sub(centerZ).abs().negate().mul(14.0));
      accum.addAssign(sAo.mul(w));
      wSum.addAssign(w);
    }

    const finalAo = accum.div(max(wSum, float(1e-4))).add(dep);
    return vec4(finalAo, finalAo, finalAo, 1.0);
  })();

  const denoiseRtt = rtt(denoiseNode, null, null, r8Opts);
  denoiseRtt.setResolutionScale(0.5);
  denoiseRtt.renderTarget!.texture.name = 'Post.GTAO';

  return {
    aoNode: denoiseRtt as unknown as Vec4Node,
    disposables: [rawRtt, denoiseRtt],
  };
}
