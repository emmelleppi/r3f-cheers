import type { EngineSettings } from './Settings';
import type { ViewportMetrics } from './Types';

export interface DeviceCapabilities {
  hasWebGPU: boolean;
  isMobile: boolean;
  isTouch: boolean;
  isSafari: boolean;
  isSafari154: boolean;
  devicePixelRatio: number;
}

export async function probeCapabilities(): Promise<DeviceCapabilities> {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const uaLower = ua.toLowerCase();

  const isSafari = /safari/.test(uaLower) && !/chrome|crios|android/.test(uaLower);
  const isSafari154 = isSafari && uaLower.includes('version/15.4 ');
  const isTouch =
    typeof window !== 'undefined' &&
    ('ontouchstart' in window || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0));
  const isMobile =
    /iphone|ipad|ipod|android|mobile/.test(uaLower) || (isTouch && window.innerWidth < 1024);

  let hasWebGPU = false;
  if (typeof navigator !== 'undefined' && 'gpu' in navigator && navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      hasWebGPU = adapter !== null;
    } catch {
      hasWebGPU = false;
    }
  }

  return {
    hasWebGPU,
    isMobile,
    isTouch,
    isSafari,
    isSafari154,
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
  };
}

/**
 * Computes static capped DPR, aspect-preserving pixel budget ceiling,
 * and static internal render resolution (NEVER dynamic/adaptive scaling).
 */
export function computeViewportMetrics(
  cssWidth: number,
  cssHeight: number,
  settings: EngineSettings,
  capabilities: DeviceCapabilities,
  out: ViewportMetrics
): ViewportMetrics {
  const safeW = Math.max(1, Math.floor(cssWidth));
  const safeH = Math.max(1, Math.floor(cssHeight));
  const rawDpr = Math.max(
    0.5,
    settings.dpr > 0 ? settings.dpr : Math.min(settings.maxDpr, capabilities.devicePixelRatio)
  );

  let dprWidth = Math.max(1, Math.round(safeW * rawDpr));
  let dprHeight = Math.max(1, Math.round(safeH * rawDpr));
  const aspect = safeW / safeH;

  const pixelCap = capabilities.isMobile ? settings.mobileMaxPixels : settings.maxPixels;
  if (settings.usePixelBudget && dprWidth * dprHeight > pixelCap) {
    dprHeight = Math.max(1, Math.floor(Math.sqrt(pixelCap / aspect)));
    dprWidth = Math.max(1, Math.floor(dprHeight * aspect));
  }

  const scale = Math.min(1, Math.max(0.25, settings.renderScale));
  const renderWidth = Math.max(1, Math.ceil(dprWidth * scale));
  const renderHeight = Math.max(1, Math.ceil(dprHeight * scale));

  out.cssWidth = safeW;
  out.cssHeight = safeH;
  out.dpr = dprWidth / safeW;
  out.dprWidth = dprWidth;
  out.dprHeight = dprHeight;
  out.renderWidth = renderWidth;
  out.renderHeight = renderHeight;
  out.aspect = aspect;
  out.isMobileLayout = safeW < settings.mobileBreakpoint;

  return out;
}
