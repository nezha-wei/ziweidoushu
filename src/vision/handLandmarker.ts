/**
 * 本地手部关键点检测器：模型与 WASM 均从站点自身静态目录按需加载，运行期间不请求远端服务。
 */
import type { HandLandmarker } from '@mediapipe/tasks-vision';
import type { HandednessGuess, LandmarkPoint } from './palmFeatures';

export interface HandSnapshot {
  landmarks: LandmarkPoint[];
  handedness: HandednessGuess | null;
}

export interface HandDetector {
  delegate: 'GPU' | 'CPU';
  detect: (source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap, timestamp: number) => HandSnapshot | null;
  close: () => void;
}

function assetUrl(relativePath: string): string {
  return new URL(relativePath, document.baseURI).href;
}

async function createDetector(delegate: 'GPU' | 'CPU'): Promise<HandLandmarker> {
  const { FilesetResolver, HandLandmarker: HandLandmarkerTask } = await import('@mediapipe/tasks-vision');
  const vision = await FilesetResolver.forVisionTasks(assetUrl('palm/wasm'));
  return HandLandmarkerTask.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: assetUrl('palm/models/hand_landmarker.task'),
      delegate,
    },
    runningMode: 'VIDEO',
    numHands: 1,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.5,
  });
}

let detectorPromise: Promise<HandDetector> | null = null;

async function buildDetector(): Promise<HandDetector> {
  let task: HandLandmarker | null = null;
  let delegate: 'GPU' | 'CPU' = 'GPU';
  try {
    task = await createDetector('GPU');
    const warm = document.createElement('canvas');
    warm.width = 64;
    warm.height = 64;
    task.detectForVideo(warm, 1);
  } catch {
    if (task) {
      try { task.close(); } catch { /* 忽略释放异常 */ }
      task = null;
    }
    delegate = 'CPU';
    task = await createDetector('CPU');
  }

  let lastTimestamp = 0;
  const activeTask = task;
  return {
    delegate,
    detect(source, timestamp) {
      const ts = Math.max(timestamp, lastTimestamp + 1);
      lastTimestamp = ts;
      const result = activeTask.detectForVideo(source as HTMLVideoElement, ts);
      const raw = result.landmarks?.[0];
      if (!raw || !raw.length) return null;
      const handed = result.handednesses?.[0]?.[0];
      return {
        landmarks: raw.map((p) => ({ x: p.x, y: p.y, z: p.z })),
        handedness: handed ? { label: handed.categoryName, score: handed.score } : null,
      };
    },
    close() {
      try { activeTask.close(); } catch { /* 忽略释放异常 */ }
    },
  };
}

export function loadHandDetector(): Promise<HandDetector> {
  if (!detectorPromise) {
    detectorPromise = buildDetector().catch((err) => {
      detectorPromise = null;
      throw err;
    });
  }
  return detectorPromise;
}

/** 仅供测试释放单例；页面运行期间无需调用。 */
export function resetHandDetectorForTests(): void {
  detectorPromise = null;
}
