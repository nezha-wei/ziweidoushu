/**
 * 掌纹视觉：手掌几何归一化 + 光照校正 + 掌纹带通增强。
 * 纯计算模块，不依赖 DOM / 网络；所有结果只存在于调用内存中。
 */

export interface LandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

export interface HandednessGuess {
  label: string;
  score: number;
}

export interface PixelFrame {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface FramePoint {
  x: number;
  y: number;
  z: number;
}

export interface PalmGeometry {
  points: FramePoint[];
  wrist: FramePoint;
  indexMcp: FramePoint;
  middleMcp: FramePoint;
  ringMcp: FramePoint;
  pinkyMcp: FramePoint;
  axis: { x: number; y: number };
  side: { x: number; y: number };
  length: number;
  width: number;
  lateralCenter: number;
  shapeRatio: number;
  orientation: number;
  handednessLabel: string;
  handednessScore: number;
  isPalmFacing: boolean;
  keyInFrame: boolean;
  tooSmall: boolean;
  tooClose: boolean;
}

export interface PalmMetrics {
  shapeRatio: number;
  clarity: number;
  density: number;
  brightness: number;
  contrast: number;
  sharpness: number;
}

export type PalmShape = 'slender' | 'broad';
export type PalmClarity = 'soft' | 'clear';
export type PalmDensity = 'sparse' | 'dense';

export interface PalmFeatures {
  shape: PalmShape;
  clarity: PalmClarity;
  density: PalmDensity;
}

export type PalmRejectCode =
  | 'NO_HAND'
  | 'PALM_BACK'
  | 'PALM_INCOMPLETE'
  | 'PALM_TOO_SMALL'
  | 'PALM_TOO_CLOSE'
  | 'TOO_DARK'
  | 'TOO_BRIGHT'
  | 'LOW_CONTRAST'
  | 'TOO_BLURRY';

export interface PalmReject {
  ok: false;
  code: PalmRejectCode;
  message: string;
}

export interface PalmVisualArtifacts {
  size: number;
  roi: ImageDataLike;
  enhanced: ImageDataLike;
}

export interface ImageDataLike {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface PalmAnalysisSuccess extends PalmVisualArtifacts {
  ok: true;
  geometry: PalmGeometry;
  metrics: PalmMetrics;
  features: PalmFeatures;
}

export type PalmAnalysisResult = PalmAnalysisSuccess | PalmReject;

export const PALM_ROI_SIZE = 224;
export const PALM_SHAPE_THRESHOLD = 0.66;
export const PALM_CLARITY_THRESHOLD = 0.024;
export const PALM_DENSITY_THRESHOLD = 0.06;
export const PALM_MIN_WIDTH_RATIO = 0.12;

const MIN_PALM_ORIENTATION = 0.12;
const MIN_HANDEDNESS_SCORE = 0.6;
const FRAME_MARGIN = 0.025;
const ROI_CROP_MARGIN = 20;
const MIN_BRIGHTNESS = 45;
const MAX_BRIGHTNESS = 232;
const MIN_CONTRAST = 14;
const MIN_SHARPNESS = 3.5;
const MIN_CREASE_SIGNAL = 0.008;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function distance(a: FramePoint, b: FramePoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function toFramePoint(p: LandmarkPoint, width: number, height: number): FramePoint {
  return { x: p.x * width, y: p.y * height, z: p.z ?? 0 };
}

export function buildPalmGeometry(
  rawLandmarks: LandmarkPoint[],
  handedness: HandednessGuess | null | undefined,
  frameWidth: number,
  frameHeight: number,
): PalmGeometry | null {
  if (rawLandmarks.length < 21 || frameWidth <= 0 || frameHeight <= 0) return null;
  const points = rawLandmarks.map((p) => toFramePoint(p, frameWidth, frameHeight));
  const wrist = points[0];
  const indexMcp = points[5];
  const middleMcp = points[9];
  const ringMcp = points[13];
  const pinkyMcp = points[17];

  const dx = middleMcp.x - wrist.x;
  const dy = middleMcp.y - wrist.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-3) return null;
  const axis = { x: dx / length, y: dy / length };
  let side = { x: -axis.y, y: axis.x };
  const acrossIndex = (indexMcp.x - wrist.x) * side.x + (indexMcp.y - wrist.y) * side.y;
  const acrossPinky = (pinkyMcp.x - wrist.x) * side.x + (pinkyMcp.y - wrist.y) * side.y;
  if (acrossPinky < acrossIndex) side = { x: -side.x, y: -side.y };

  const width = Math.abs(
    (pinkyMcp.x - indexMcp.x) * side.x + (pinkyMcp.y - indexMcp.y) * side.y,
  );
  const lateralCenter =
    (((indexMcp.x + pinkyMcp.x) / 2 - wrist.x) * side.x) +
    (((indexMcp.y + pinkyMcp.y) / 2 - wrist.y) * side.y);

  const ax = indexMcp.x - wrist.x;
  const ay = indexMcp.y - wrist.y;
  const bx = pinkyMcp.x - wrist.x;
  const by = pinkyMcp.y - wrist.y;
  const cross = ax * by - ay * bx;
  const orientation = cross / (Math.hypot(ax, ay) * Math.hypot(bx, by) + 1e-6);

  const label = handedness?.label ?? '';
  const score = handedness?.score ?? 0;
  const handedOk = label === 'Left' || label === 'Right';
  const sign = label === 'Left' ? 1 : -1;
  const isPalmFacing =
    handedOk &&
    score >= MIN_HANDEDNESS_SCORE &&
    Math.abs(orientation) >= MIN_PALM_ORIENTATION &&
    orientation * sign > 0;

  const keyIndices = [0, 5, 9, 13, 17];
  const keyInFrame = keyIndices.every((i) => {
    const x = rawLandmarks[i].x;
    const y = rawLandmarks[i].y;
    return x >= FRAME_MARGIN && x <= 1 - FRAME_MARGIN && y >= FRAME_MARGIN && y <= 1 - FRAME_MARGIN;
  });
  const shortSide = Math.min(frameWidth, frameHeight);
  const widthRatio = width / shortSide;
  const tooSmall = widthRatio < PALM_MIN_WIDTH_RATIO;
  const tooClose = widthRatio > 0.94 || !Number.isFinite(widthRatio);

  return {
    points,
    wrist,
    indexMcp,
    middleMcp,
    ringMcp,
    pinkyMcp,
    axis,
    side,
    length,
    width,
    lateralCenter,
    shapeRatio: width / length,
    orientation,
    handednessLabel: label,
    handednessScore: score,
    isPalmFacing,
    keyInFrame,
    tooSmall,
    tooClose,
  };
}

export function geometryReject(geo: PalmGeometry | null): PalmReject | null {
  if (!geo) return { ok: false, code: 'NO_HAND', message: '没有看到手掌，请将一只手掌放入画面。' };
  if (!geo.isPalmFacing) return { ok: false, code: 'PALM_BACK', message: '请让掌心朝向镜头，并将一只手自然张开。' };
  if (!geo.keyInFrame) return { ok: false, code: 'PALM_INCOMPLETE', message: '手掌未完整入框，请把掌心与手腕一起放进画面。' };
  if (geo.tooSmall) return { ok: false, code: 'PALM_TOO_SMALL', message: '手掌离镜头有点远，请再靠近一些。' };
  if (geo.tooClose) return { ok: false, code: 'PALM_TOO_CLOSE', message: '手掌离镜头太近了，请稍微拿远一点。' };
  return null;
}

function sampleFrame(data: Uint8ClampedArray, width: number, height: number, x: number, y: number): [number, number, number] {
  const cx = clamp(x, 0, width - 1.001);
  const cy = clamp(y, 0, height - 1.001);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const top = data[i00 + c] * (1 - fx) + data[i10 + c] * fx;
    const bot = data[i01 + c] * (1 - fx) + data[i11 + c] * fx;
    out[c] = top * (1 - fy) + bot * fy;
  }
  return out;
}

function extractRoi(frame: PixelFrame, geo: PalmGeometry): ImageDataLike {
  const size = PALM_ROI_SIZE;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const t0 = 0.10;
  const tSpan = 0.72;
  const halfWidth = 0.55 * geo.width;
  const { wrist, axis, side, length, lateralCenter } = geo;
  for (let y = 0; y < size; y++) {
    const t = t0 + (y / (size - 1)) * tSpan;
    for (let x = 0; x < size; x++) {
      const lateral = lateralCenter + (x / (size - 1) - 0.5) * 2 * halfWidth;
      const sx = wrist.x + axis.x * (t * length) + side.x * lateral;
      const sy = wrist.y + axis.y * (t * length) + side.y * lateral;
      const rgb = sampleFrame(frame.data, frame.width, frame.height, sx, sy);
      const i = (y * size + x) * 4;
      rgba[i] = Math.round(rgb[0]);
      rgba[i + 1] = Math.round(rgb[1]);
      rgba[i + 2] = Math.round(rgb[2]);
      rgba[i + 3] = 255;
    }
  }
  return { width: size, height: size, data: rgba };
}

function buildKernel(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  return kernel;
}

function gaussianBlur(src: Float32Array, size: number, sigma: number): Float32Array {
  const kernel = buildKernel(sigma);
  const radius = (kernel.length - 1) / 2;
  const tmp = new Float32Array(size * size);
  const dst = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = clamp(x + k, 0, size - 1);
        sum += src[row + xx] * kernel[k + radius];
      }
      tmp[row + x] = sum;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = clamp(y + k, 0, size - 1);
        sum += tmp[yy * size + x] * kernel[k + radius];
      }
      dst[y * size + x] = sum;
    }
  }
  return dst;
}

function percentile(values: Float32Array, q: number): number {
  if (!values.length) return 0;
  const sorted = Float32Array.from(values).sort();
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function centralSample(src: Float32Array, size: number, margin: number): Float32Array {
  const out = new Float32Array((size - margin * 2) * (size - margin * 2));
  let k = 0;
  for (let y = margin; y < size - margin; y++) {
    for (let x = margin; x < size - margin; x++) out[k++] = src[y * size + x];
  }
  return out;
}

function laplacianVariance(src: Float32Array, size: number, margin: number): number {
  const vals: number[] = [];
  let sum = 0;
  for (let y = margin; y < size - margin; y++) {
    for (let x = margin; x < size - margin; x++) {
      const i = y * size + x;
      const lap = src[i] * 4 - src[i - 1] - src[i + 1] - src[i - size] - src[i + size];
      vals.push(lap);
      sum += lap;
    }
  }
  const mean = sum / (vals.length || 1);
  let sq = 0;
  for (let i = 0; i < vals.length; i++) {
    const d = vals[i] - mean;
    sq += d * d;
  }
  return sq / (vals.length || 1);
}

function enhancedPreview(response: Float32Array, size: number): ImageDataLike {
  const sorted = Float32Array.from(response).sort();
  const hi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.995))] || 1;
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = clamp(response[i] / (hi + 1e-6), 0, 1);
    const bgR = 249, bgG = 244, bgB = 231;
    const fgR = 92, fgG = 36, fgB = 28;
    rgba[i * 4] = Math.round(bgR + (fgR - bgR) * v);
    rgba[i * 4 + 1] = Math.round(bgG + (fgG - bgG) * v);
    rgba[i * 4 + 2] = Math.round(bgB + (fgB - bgB) * v);
    rgba[i * 4 + 3] = 255;
  }
  return { width: size, height: size, data: rgba };
}

interface RoiMeasure {
  metrics: PalmMetrics;
  response: Float32Array;
}

function measureRoi(roi: ImageDataLike): RoiMeasure {
  const size = roi.width;
  const gray = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    gray[i] = roi.data[i * 4] * 0.299 + roi.data[i * 4 + 1] * 0.587 + roi.data[i * 4 + 2] * 0.114;
  }
  const bg = gaussianBlur(gray, size, 24);
  const local = new Float32Array(size * size);
  for (let i = 0; i < local.length; i++) local[i] = clamp((gray[i] / (bg[i] + 8)) * 120, 0, 255);
  const small = gaussianBlur(local, size, 1.2);
  const large = gaussianBlur(local, size, 4.5);
  const response = new Float32Array(size * size);
  const centralResp = new Float32Array((size - ROI_CROP_MARGIN * 2) * (size - ROI_CROP_MARGIN * 2));
  let ck = 0;
  for (let y = ROI_CROP_MARGIN; y < size - ROI_CROP_MARGIN; y++) {
    for (let x = ROI_CROP_MARGIN; x < size - ROI_CROP_MARGIN; x++) {
      const i = y * size + x;
      const v = Math.max(0, (large[i] - small[i]) / 120);
      response[i] = v;
      centralResp[ck++] = v;
    }
  }
  const centralGray = centralSample(gray, size, ROI_CROP_MARGIN);
  let graySum = 0;
  for (let i = 0; i < gray.length; i++) graySum += gray[i];
  const clarity = percentile(centralResp, 0.95);
  let denseCount = 0;
  for (let i = 0; i < centralResp.length; i++) if (centralResp[i] > 0.02) denseCount++;
  const density = denseCount / (centralResp.length || 1);
  const contrast = percentile(centralGray, 0.95) - percentile(centralGray, 0.05);
  const sharpness = laplacianVariance(gray, size, ROI_CROP_MARGIN);
  const metrics: PalmMetrics = {
    shapeRatio: 0,
    clarity,
    density,
    brightness: graySum / gray.length,
    contrast,
    sharpness,
  };
  return { metrics, response };
}

export function palmFeaturesFromMetrics(metrics: PalmMetrics): PalmFeatures {
  return {
    shape: metrics.shapeRatio >= PALM_SHAPE_THRESHOLD ? 'broad' : 'slender',
    clarity: metrics.clarity >= PALM_CLARITY_THRESHOLD ? 'clear' : 'soft',
    density: metrics.density >= PALM_DENSITY_THRESHOLD ? 'dense' : 'sparse',
  };
}

export function analyzePalmFrame(
  frame: PixelFrame,
  rawLandmarks: LandmarkPoint[],
  handedness: HandednessGuess | null | undefined,
): PalmAnalysisResult {
  const geometry = buildPalmGeometry(rawLandmarks, handedness, frame.width, frame.height);
  const rejected = geometryReject(geometry);
  if (rejected) return rejected;
  const geo = geometry as PalmGeometry;
  const roi = extractRoi(frame, geo);
  const measured = measureRoi(roi);
  const metrics: PalmMetrics = { ...measured.metrics, shapeRatio: geo.shapeRatio };
  if (metrics.brightness < MIN_BRIGHTNESS) {
    return { ok: false, code: 'TOO_DARK', message: '画面偏暗，请面向光线再试一次。' };
  }
  if (metrics.brightness > MAX_BRIGHTNESS) {
    return { ok: false, code: 'TOO_BRIGHT', message: '画面过亮，请避开强光或调整角度。' };
  }
  if (metrics.contrast < MIN_CONTRAST) {
    return { ok: false, code: 'LOW_CONTRAST', message: '掌纹反差不足，请让光线从侧面或上方照向手掌。' };
  }
  if (metrics.sharpness < MIN_SHARPNESS || metrics.clarity < MIN_CREASE_SIGNAL) {
    return { ok: false, code: 'TOO_BLURRY', message: '掌纹不够清晰，请保持手机稳定后重拍。' };
  }
  return {
    ok: true,
    geometry: geo,
    metrics,
    features: palmFeaturesFromMetrics(metrics),
    size: roi.width,
    roi,
    enhanced: enhancedPreview(measured.response, roi.width),
  };
}
