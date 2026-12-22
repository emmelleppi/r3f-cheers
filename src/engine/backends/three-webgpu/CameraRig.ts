import type { Vec3Like, ViewportMetrics } from '@core/Types';
import type { InputManager } from '@input/InputManager';
import { type EaseInput, resolveEase } from '@math/ease';
import { clamp, DEG2RAD, type EaseFn, mix } from '@math/math';
import { BrownianMotion } from '@motion/BrownianMotion';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as THREE from 'three/webgpu';

const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _e0 = new THREE.Euler(0, 0, 0, 'YXZ');
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();
const _qBaseInv = new THREE.Quaternion();
const _qIdentity = new THREE.Quaternion();
const _qScreenAdjust = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X
const _zee = new THREE.Vector3(0, 0, 1);

export interface CameraTransitionOptions {
  position?: Vec3Like;
  target?: Vec3Like;
  fov?: number;
  duration?: number;
  ease?: EaseInput;
}

interface ActiveCameraTransition {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromFov: number;
  toFov: number;
  duration: number;
  elapsed: number;
  easeFn: EaseFn;
  resolve: () => void;
}

interface DeviceOrientationEventWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

/**
 * Composable cinematic CameraRig:
 * - Base pose & target with smooth interruptible `transitionTo()` preset choreography
 * - Horizontal-FOV preservation on portrait mobile viewports
 * - Compensated Dolly Zoom when FOV changes dynamically
 * - Zero-alloc desktop mouse parallax orbiting around target
 * - Mobile high-pass relative-quaternion gyroscope (auto-recentering + iOS 13+ permission)
 * - Optional BrownianMotion handheld shake
 * - Optional OrbitControls override in debug mode (?debug)
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly basePosition = new THREE.Vector3(0, 0.35, 6.2);
  readonly target = new THREE.Vector3(0, 0, 0);
  readonly brownian = new BrownianMotion('camera-rig');

  baseFov = 45;
  /** Preserves horizontal framing on portrait mobile viewports */
  preserveHorizontalFov = true;
  minPortraitFov = 36;
  maxPortraitFov = 72;

  parallaxYaw = 0.22;
  parallaxPitch = 0.14;
  useParallax = true;
  useBrownian = true;
  useDollyZoomCompensation = false;
  dollyRefFov = 45;

  /** Mobile relative-quaternion gyro parallax settings */
  useGyro = false;
  gyroStrength = 0.35;
  gyroFollowRate = 8.0;
  gyroRecenterRate = 2.2;

  private orbit: OrbitControls | null = null;
  private orbitEnabled = false;
  private currentAspect = 1;

  // Transition state (pre-allocated scratch vectors for zero GC)
  private transition: ActiveCameraTransition | null = null;
  private readonly trFromPos = new THREE.Vector3();
  private readonly trToPos = new THREE.Vector3();
  private readonly trFromTarget = new THREE.Vector3();
  private readonly trToTarget = new THREE.Vector3();

  // Gyroscope high-pass filter state
  private gyroAttached = false;
  private gyroHasSample = false;
  private gyroPermissionBound = false;
  private readonly gyroRaw = new THREE.Quaternion();
  private readonly gyroTarget = new THREE.Quaternion();
  private readonly gyroBase = new THREE.Quaternion();
  private readonly gyroDelta = new THREE.Quaternion();

  constructor(fov = 45, near = 0.1, far = 150) {
    this.baseFov = fov;
    this.dollyRefFov = fov;
    this.camera = new THREE.PerspectiveCamera(fov, 1, near, far);
    this.camera.position.copy(this.basePosition);
    this.camera.lookAt(this.target);

    this.brownian.positionAmplitude = 0.04;
    this.brownian.rotationAmplitude = 0.008;
    this.brownian.frequency = 0.35;
  }

  enableOrbitControls(domElement: HTMLElement): OrbitControls {
    if (!this.orbit) {
      this.orbit = new OrbitControls(this.camera, domElement);
      this.orbit.enableDamping = true;
      this.orbit.dampingFactor = 0.07;
      this.orbit.target.copy(this.target);
    }
    this.orbitEnabled = true;
    this.orbit.enabled = true;
    return this.orbit;
  }

  setOrbitEnabled(enabled: boolean): void {
    this.orbitEnabled = enabled && this.orbit !== null;
    if (this.orbit) {
      this.orbit.enabled = this.orbitEnabled;
    }
  }

  /**
   * Enables mobile relative-quaternion gyroscope parallax.
   * On iOS 13+, automatically requests `DeviceOrientationEvent.requestPermission()` on the first tap.
   */
  enableGyro(): void {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
    this.useGyro = true;

    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission;
    if (typeof ctor.requestPermission === 'function') {
      if (!this.gyroPermissionBound) {
        this.gyroPermissionBound = true;
        window.addEventListener('pointerdown', this.handleGyroPermissionGesture, {
          once: true,
          passive: true,
        });
      }
      return;
    }

    this.attachGyroListener();
  }

  disableGyro(): void {
    this.useGyro = false;
    this.detachGyroListener();
  }

  /**
   * Smoothly transitions `basePosition`, `target`, and optional `baseFov` to a new preset.
   * Calling again mid-flight seamlessly interrupts and starts from the live interpolated pose.
   */
  transitionTo(options: CameraTransitionOptions): Promise<void> {
    this.cancelTransition();

    const duration = Math.max(0, options.duration ?? 1.2);
    this.trFromPos.copy(this.basePosition);
    this.trToPos.set(
      options.position?.x ?? this.basePosition.x,
      options.position?.y ?? this.basePosition.y,
      options.position?.z ?? this.basePosition.z
    );
    this.trFromTarget.copy(this.target);
    this.trToTarget.set(
      options.target?.x ?? this.target.x,
      options.target?.y ?? this.target.y,
      options.target?.z ?? this.target.z
    );
    const fromFov = this.baseFov;
    const toFov = options.fov ?? this.baseFov;

    if (duration === 0) {
      this.basePosition.copy(this.trToPos);
      this.target.copy(this.trToTarget);
      this.baseFov = toFov;
      if (this.orbit) {
        this.camera.position.copy(this.basePosition);
        this.orbit.target.copy(this.target);
      }
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.transition = {
        fromPos: this.trFromPos,
        toPos: this.trToPos,
        fromTarget: this.trFromTarget,
        toTarget: this.trToTarget,
        fromFov,
        toFov,
        duration,
        elapsed: 0,
        easeFn: resolveEase(options.ease ?? 'io4'),
        resolve,
      };
    });
  }

  cancelTransition(): void {
    if (!this.transition) return;
    const done = this.transition.resolve;
    this.transition = null;
    done();
  }

  resize(viewport: ViewportMetrics): void {
    this.currentAspect = viewport.aspect;
    this.camera.aspect = viewport.aspect;
    this.camera.fov = this.computeEffectiveFov();
    this.camera.updateProjectionMatrix();
  }

  private computeEffectiveFov(): number {
    if (!this.preserveHorizontalFov || this.currentAspect >= 1) {
      return this.baseFov;
    }
    const baseRad = this.baseFov * DEG2RAD;
    const adjusted =
      (2 * Math.atan(Math.tan(baseRad * 0.5) / Math.max(0.35, this.currentAspect))) / DEG2RAD;
    return Math.min(this.maxPortraitFov, Math.max(this.minPortraitFov, adjusted));
  }

  update(dt: number, input: InputManager): void {
    // Advance active camera preset transition (even when OrbitControls is enabled)
    if (this.transition) {
      const tr = this.transition;
      tr.elapsed = Math.min(tr.duration, tr.elapsed + Math.max(dt, 0));
      const t = tr.duration > 0 ? clamp(tr.elapsed / tr.duration, 0, 1) : 1;
      const e = tr.easeFn(t);

      this.basePosition.lerpVectors(tr.fromPos, tr.toPos, e);
      this.target.lerpVectors(tr.fromTarget, tr.toTarget, e);
      this.baseFov = mix(tr.fromFov, tr.toFov, e);

      if (this.orbitEnabled && this.orbit) {
        this.camera.position.copy(this.basePosition);
        this.orbit.target.copy(this.target);
      }

      if (t >= 1) {
        const done = tr.resolve;
        this.transition = null;
        done();
      }
    }

    if (this.orbitEnabled && this.orbit) {
      this.orbit.update();
      return;
    }

    const effectiveFov = this.computeEffectiveFov();
    if (Math.abs(this.camera.fov - effectiveFov) > 1e-4) {
      this.camera.fov = effectiveFov;
      this.camera.updateProjectionMatrix();
    }

    // Offset from target to base camera position
    _v0.subVectors(this.basePosition, this.target);

    // Optional Dolly Zoom compensation (keeps subject screen size constant as FOV changes)
    if (this.useDollyZoomCompensation) {
      const refTan = Math.tan(this.dollyRefFov * 0.5 * DEG2RAD);
      const curTan = Math.tan(this.camera.fov * 0.5 * DEG2RAD);
      if (curTan > 1e-4) {
        _v0.multiplyScalar(refTan / curTan);
      }
    }

    // Smooth desktop mouse parallax orbit around target
    if (this.useParallax) {
      const yaw = -input.smooth.x.value * this.parallaxYaw;
      const pitch = input.smooth.y.value * this.parallaxPitch;
      _e0.set(pitch, yaw, 0, 'YXZ');
      _q0.setFromEuler(_e0);
      _v0.applyQuaternion(_q0);
    }

    // Mobile high-pass relative-quaternion gyro parallax (naturally re-centers)
    if (this.useGyro && this.gyroHasSample && dt > 0) {
      const followT = 1 - Math.exp(-this.gyroFollowRate * dt);
      const recenterT = 1 - Math.exp(-this.gyroRecenterRate * dt);
      this.gyroTarget.slerp(this.gyroRaw, followT);
      this.gyroBase.slerp(this.gyroTarget, recenterT);

      _qBaseInv.copy(this.gyroBase).invert();
      this.gyroDelta.copy(_qBaseInv).multiply(this.gyroTarget);
      _q0.copy(_qIdentity).slerp(this.gyroDelta, clamp(this.gyroStrength, 0, 1));
      _v0.applyQuaternion(_q0);
    }

    this.camera.position.copy(this.target).add(_v0);
    this.camera.lookAt(this.target);

    // Handheld organic Brownian motion in camera-local space
    if (this.useBrownian) {
      this.brownian.update(dt);
      _v1.set(this.brownian.position.x, this.brownian.position.y, this.brownian.position.z);
      _v1.applyQuaternion(this.camera.quaternion);
      this.camera.position.add(_v1);

      _e0.set(this.brownian.rotation.x, this.brownian.rotation.y, this.brownian.rotation.z, 'YXZ');
      _q0.setFromEuler(_e0);
      this.camera.quaternion.multiply(_q0);
    }
  }

  dispose(): void {
    this.cancelTransition();
    this.disableGyro();
    if (this.gyroPermissionBound && typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.handleGyroPermissionGesture);
      this.gyroPermissionBound = false;
    }
    this.orbit?.dispose();
    this.orbit = null;
  }

  private attachGyroListener(): void {
    if (this.gyroAttached || typeof window === 'undefined') return;
    this.gyroAttached = true;
    this.gyroHasSample = false;
    window.addEventListener('deviceorientation', this.handleDeviceOrientation, { passive: true });
  }

  private detachGyroListener(): void {
    if (!this.gyroAttached || typeof window === 'undefined') return;
    this.gyroAttached = false;
    this.gyroHasSample = false;
    window.removeEventListener('deviceorientation', this.handleDeviceOrientation);
  }

  private readonly handleGyroPermissionGesture = (): void => {
    this.gyroPermissionBound = false;
    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission;
    ctor
      .requestPermission?.()
      .then((res) => {
        if (res === 'granted' && this.useGyro) {
          this.attachGyroListener();
        }
      })
      .catch(() => {
        // Permission denied or non-HTTPS context
      });
  };

  private readonly handleDeviceOrientation = (e: DeviceOrientationEvent): void => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const alpha = e.alpha * DEG2RAD;
    const beta = e.beta * DEG2RAD;
    const gamma = e.gamma * DEG2RAD;
    const orient = ((window.screen?.orientation?.angle ?? 0) as number) * DEG2RAD;

    _e0.set(beta, alpha, -gamma, 'YXZ');
    this.gyroRaw.setFromEuler(_e0);
    this.gyroRaw.multiply(_qScreenAdjust);
    _q1.setFromAxisAngle(_zee, -orient);
    this.gyroRaw.multiply(_q1);

    if (!this.gyroHasSample) {
      this.gyroTarget.copy(this.gyroRaw);
      this.gyroBase.copy(this.gyroRaw);
      this.gyroHasSample = true;
    }
  };
}
