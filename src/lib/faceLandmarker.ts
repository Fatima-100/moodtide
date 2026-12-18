import { blendshapeListToMap, type BlendshapeMap } from './faceMood';

/**
 * FM05: Self-hosted MediaPipe Face Landmarker loader.
 * Zero third-party CDN requests: both WASM runtime and model weights load strictly from /models/.
 */
const SELF_HOSTED_WASM_ROOT = '/models/wasm';
const SELF_HOSTED_MODEL_URL = '/models/face_landmarker.task';

export interface FaceLandmarkerHandle {
  detectVideoFrame: (video: HTMLVideoElement, timestampMs: number) => BlendshapeMap | null;
  delegate: 'GPU' | 'CPU';
  close: () => void;
}

let cachedHandle: FaceLandmarkerHandle | null = null;
let loadingPromise: Promise<FaceLandmarkerHandle> | null = null;

export function hasWebGLSupport(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

export async function loadFaceLandmarker(): Promise<FaceLandmarkerHandle> {
  if (cachedHandle) return cachedHandle;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const vision = await import('@mediapipe/tasks-vision');
    const { FilesetResolver, FaceLandmarker } = vision;
    const fileset = await FilesetResolver.forVisionTasks(SELF_HOSTED_WASM_ROOT);

    const preferGpu = hasWebGLSupport();
    const createWithDelegate = async (delegate: 'GPU' | 'CPU') => {
      const instance = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: SELF_HOSTED_MODEL_URL,
          delegate,
        },
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: false,
        runningMode: 'VIDEO',
        numFaces: 1,
      });

      const handle: FaceLandmarkerHandle = {
        delegate,
        detectVideoFrame: (video, timestampMs) => {
          if (!video || video.readyState < 2 || video.videoWidth === 0) return null;
          const res = instance.detectForVideo(video, timestampMs);
          const cats = res?.faceBlendshapes?.[0]?.categories;
          return blendshapeListToMap(cats);
        },
        close: () => {
          try {
            instance.close();
          } catch {
            // ignore
          }
          if (cachedHandle === handle) cachedHandle = null;
        },
      };
      return handle;
    };

    try {
      cachedHandle = await createWithDelegate(preferGpu ? 'GPU' : 'CPU');
      return cachedHandle;
    } catch (gpuErr) {
      if (preferGpu) {
        cachedHandle = await createWithDelegate('CPU');
        return cachedHandle;
      }
      throw gpuErr;
    }
  })().catch((err) => {
    loadingPromise = null;
    throw err;
  });

  return loadingPromise;
}

export function resetFaceLandmarker(): void {
  cachedHandle?.close();
  cachedHandle = null;
  loadingPromise = null;
}
