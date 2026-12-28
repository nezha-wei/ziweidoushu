/**
 * 算子实验室的纯像素算子：灰度、卷积、高斯、直方图均衡、Sobel/Canny、Otsu 阈值、仿射插值、DoG。
 * 不依赖 DOM / 网络；输入输出均为行优先 Float32Array（0..255）或 0/255 的 Uint8Array。
 */

export type BorderMode = 'zero' | 'clamp' | 'mirror';

export function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

export function toGrayWeighted(rgba: Uint8ClampedArray): Float32Array {
  const n = rgba.length >> 2;
  const out = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i] = rgba[j] * 0.299 + rgba[j + 1] * 0.587 + rgba[j + 2] * 0.114;
  }
  return out;
}

export function toGrayMean(rgba: Uint8ClampedArray): Float32Array {
  const n = rgba.length >> 2;
  const out = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i] = (rgba[j] + rgba[j + 1] + rgba[j + 2]) / 3;
  }
  return out;
}

export function gaussianKernel1D(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  return k;
}

export function gaussianBlurGray(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0.05) return Float32Array.from(src);
  const k = gaussianKernel1D(sigma);
  const r = (k.length - 1) >> 1;
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let t = -r; t <= r; t++) {
        let xx = x + t;
        if (xx < 0) xx = 0;
        else if (xx >= w) xx = w - 1;
        s += src[row + xx] * k[t + r];
      }
      tmp[row + x] = s;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let t = -r; t <= r; t++) {
        let yy = y + t;
        if (yy < 0) yy = 0;
        else if (yy >= h) yy = h - 1;
        s += tmp[yy * w + x] * k[t + r];
      }
      dst[y * w + x] = s;
    }
  }
  return dst;
}

export function convolve3x3(src: Float32Array, w: number, h: number, kernel: readonly number[], border: BorderMode = 'clamp'): Float32Array {
  const mode: BorderMode = border === 'mirror' && (w < 2 || h < 2) ? 'clamp' : border;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let ki = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++, ki++) {
          let xx = x + dx;
          let yy = y + dy;
          let v = 0;
          if (xx >= 0 && xx < w && yy >= 0 && yy < h) {
            v = src[yy * w + xx];
          } else if (mode === 'clamp') {
            xx = xx < 0 ? 0 : xx >= w ? w - 1 : xx;
            yy = yy < 0 ? 0 : yy >= h ? h - 1 : yy;
            v = src[yy * w + xx];
          } else if (mode === 'mirror') {
            if (xx < 0) xx = -xx;
            else if (xx >= w) xx = 2 * w - 2 - xx;
            if (yy < 0) yy = -yy;
            else if (yy >= h) yy = 2 * h - 2 - yy;
            if (xx >= 0 && xx < w && yy >= 0 && yy < h) v = src[yy * w + xx];
          }
          s += v * kernel[ki];
        }
      }
      out[y * w + x] = s;
    }
  }
  return out;
}

const SOBEL_X = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
const SOBEL_Y = [-1, -2, -1, 0, 0, 0, 1, 2, 1];

export function sobelMagnitude(src: Float32Array, w: number, h: number): Float32Array {
  const gx = convolve3x3(src, w, h, SOBEL_X, 'clamp');
  const gy = convolve3x3(src, w, h, SOBEL_Y, 'clamp');
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.hypot(gx[i], gy[i]);
  return out;
}

export function histogram(src: Float32Array): Uint32Array {
  const hist = new Uint32Array(256);
  for (let i = 0; i < src.length; i++) hist[clamp255(Math.round(src[i]))]++;
  return hist;
}

export function equalizeHistogram(src: Float32Array): { out: Float32Array; lut: Uint8Array } {
  const n = src.length;
  const hist = histogram(src);
  const lut = new Uint8Array(256);
  let acc = 0;
  let cdfMin = -1;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (cdfMin < 0 && hist[i] > 0) cdfMin = acc;
    const denom = n - cdfMin;
    lut[i] = denom <= 0 ? i : Math.round(((acc - cdfMin) / denom) * 255);
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = lut[clamp255(Math.round(src[i]))];
  return { out, lut };
}

export function otsuThreshold(src: Float32Array): number {
  const hist = histogram(src);
  let total = 0;
  let sum = 0;
  for (let i = 0; i < 256; i++) {
    total += hist[i];
    sum += i * hist[i];
  }
  let wB = 0;
  let sumB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      best = t;
    }
  }
  return best;
}

export function thresholdBinary(src: Float32Array, threshold: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = src[i] > threshold ? 255 : 0;
  return out;
}

export function canny(src: Float32Array, w: number, h: number, low: number, high: number, sigma = 1.4): Uint8Array {
  const n = w * h;
  const blur = gaussianBlurGray(src, w, h, sigma);
  const mag = new Float32Array(n);
  const dir = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -blur[i - w - 1] + blur[i - w + 1] - 2 * blur[i - 1] + 2 * blur[i + 1] - blur[i + w - 1] + blur[i + w + 1];
      const gy = blur[i - w - 1] + 2 * blur[i - w] + blur[i - w + 1] - blur[i + w - 1] - 2 * blur[i + w] - blur[i + w + 1];
      mag[i] = Math.hypot(gx, gy);
      dir[i] = Math.atan2(gy, gx);
    }
  }
  const thin = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const m = mag[i];
      if (m === 0) continue;
      let deg = (dir[i] * 180) / Math.PI;
      if (deg < 0) deg += 180;
      let a: number;
      let b: number;
      if (deg < 22.5 || deg >= 157.5) {
        a = mag[i + 1];
        b = mag[i - 1];
      } else if (deg < 67.5) {
        a = mag[i + w + 1];
        b = mag[i - w - 1];
      } else if (deg < 112.5) {
        a = mag[i + w];
        b = mag[i - w];
      } else {
        a = mag[i + w - 1];
        b = mag[i - w + 1];
      }
      if (m >= a && m >= b) thin[i] = m;
    }
  }
  const out = new Uint8Array(n);
  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    if (thin[i] > high) {
      out[i] = 255;
      stack.push(i);
    }
  }
  while (stack.length) {
    const i = stack.pop() as number;
    const x = i % w;
    const y = (i / w) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || xx >= w || yy < 0 || yy >= h) continue;
        const j = yy * w + xx;
        if (out[j] === 0 && thin[j] > low) {
          out[j] = 255;
          stack.push(j);
        }
      }
    }
  }
  return out;
}

export function affineTransform(
  src: Float32Array,
  w: number,
  h: number,
  angleDeg: number,
  scale: number,
  interp: 'nearest' | 'bilinear',
): Float32Array {
  const out = new Float32Array(w * h);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const inv = 1 / (scale || 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) * inv;
      const dy = (y - cy) * inv;
      const sx = cx + cos * dx + sin * dy;
      const sy = cy - sin * dx + cos * dy;
      if (sx < 0 || sx > w - 1 || sy < 0 || sy > h - 1) continue;
      if (interp === 'nearest') {
        out[y * w + x] = src[Math.round(sy) * w + Math.round(sx)];
      } else {
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const x1 = Math.min(w - 1, x0 + 1);
        const y1 = Math.min(h - 1, y0 + 1);
        const fx = sx - x0;
        const fy = sy - y0;
        const top = src[y0 * w + x0] * (1 - fx) + src[y0 * w + x1] * fx;
        const bot = src[y1 * w + x0] * (1 - fx) + src[y1 * w + x1] * fx;
        out[y * w + x] = top * (1 - fy) + bot * fy;
      }
    }
  }
  return out;
}

export function dogBandPass(src: Float32Array, w: number, h: number, sigmaSmall: number, sigmaLarge: number): Float32Array {
  const small = gaussianBlurGray(src, w, h, sigmaSmall);
  const large = gaussianBlurGray(src, w, h, sigmaLarge);
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, large[i] - small[i]);
  return out;
}

export function clampTo255(src: Float32Array): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = clamp255(src[i]);
  return out;
}

/** 按 q 分位数归一化到 0..255，供响应图/梯度幅值显示。 */
export function normalizePercentile255(values: Float32Array, q = 0.995): Float32Array {
  const sorted = Float32Array.from(values).sort();
  const hi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] || 1e-6;
  const out = new Float32Array(values.length);
  for (let i = 0; i < out.length; i++) out[i] = clamp255((values[i] / hi) * 255);
  return out;
}
