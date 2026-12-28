/**
 * 算子实验室纯函数测试（node scripts/lab-engine.mjs）。
 */
import { buildSync } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve('.');
const out = path.join(root, 'scripts', '_lab-engine-bundle.mjs');
buildSync({
  stdin: {
    contents: `export * from '../src/vision/ops';`,
    resolveDir: path.join(root, 'scripts'),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  logLevel: 'silent',
});
const ops = await import(pathToFileURL(out).href);
fs.unlinkSync(out);

let fail = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} | ${name}${extra ? ' | ' + extra : ''}`);
  if (!cond) fail++;
};
const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;
const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

// ---- 灰度 ----
{
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  const w = ops.toGrayWeighted(rgba);
  const m = ops.toGrayMean(rgba);
  ok('灰度·加权 0.299/0.587/0.114', near(w[0], 76.245) && near(w[1], 149.685) && w[2] === 255 && w[3] === 0, `${w[0].toFixed(3)}/${w[1].toFixed(3)}`);
  ok('灰度·简单均值', m[0] === 85 && m[1] === 85 && m[2] === 255 && m[3] === 0);
  ok('灰度·两种公式在纯红上差 8.755', near(m[0] - w[0], 8.755));
}

// ---- 卷积 ----
const W = 12, H = 10;
const constImg = new Float32Array(W * H).fill(100);
const ramp = new Float32Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) ramp[y * W + x] = x < 6 ? 40 : 200;
{
  const identity = ops.convolve3x3(ramp, W, H, [0, 0, 0, 0, 1, 0, 0, 0, 0], 'clamp');
  ok('卷积·单位核保持原图', Array.from(identity).every((v, i) => near(v, ramp[i], 1e-6)));
  const box = [1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9];
  const boxedConst = ops.convolve3x3(constImg, W, H, box, 'clamp');
  ok('卷积·盒式核在 clamp 边界下保持常数', Array.from(boxedConst).every((v) => near(v, 100, 1e-3)));
  const zeroConst = ops.convolve3x3(constImg, W, H, box, 'zero');
  ok('卷积·zero 边界使角点变暗', near(zeroConst[0], 400 / 9, 1e-3) && near(zeroConst[(H - 1) * W + W - 1], 400 / 9, 1e-3), zeroConst[0].toFixed(2));
  const mirrorConst = ops.convolve3x3(constImg, W, H, box, 'mirror');
  ok('卷积·mirror 边界同样保持常数', Array.from(mirrorConst).every((v) => near(v, 100, 1e-3)));
  const sharpen = [0, -1, 0, -1, 5, -1, 0, -1, 0];
  const soft = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) soft[y * W + x] = x < 6 ? 80 : 120;
  const sharpened = ops.convolve3x3(soft, W, H, sharpen, 'clamp');
  const edgeRow = Math.floor(H / 2);
  ok('卷积·锐化核拉大阶跃边缘差',
    (sharpened[edgeRow * W + 6] - sharpened[edgeRow * W + 3]) > (soft[edgeRow * W + 6] - soft[edgeRow * W + 3]),
    `${(sharpened[edgeRow * W + 6] - sharpened[edgeRow * W + 3]).toFixed(1)} vs 40`);
}

// ---- 高斯 ----
{
  const k = ops.gaussianKernel1D(1.5);
  let sum = 0;
  for (const v of k) sum += v;
  const sym = k.every((v, i) => near(v, k[k.length - 1 - i], 1e-6));
  ok('高斯·核和为 1 且对称', near(sum, 1, 1e-6) && sym && k.length === 11, `len=${k.length}`);
  const flat = ops.gaussianBlurGray(constImg, W, H, 2);
  ok('高斯·常数图模糊后不变', Array.from(flat).every((v) => near(v, 100, 1e-3)));
  const noise = new Float32Array(32 * 32);
  for (let i = 0; i < noise.length; i++) noise[i] = 128 + ((i * 37) % 101) - 50;
  const lapVar = (src, w, h) => {
    let sum = 0, sq = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = src[i] * 4 - src[i - 1] - src[i + 1] - src[i - w] - src[i + w];
      sum += l; sq += l * l; n++;
    }
    const mean = sum / n;
    return sq / n - mean * mean;
  };
  const v0 = lapVar(noise, 32, 32);
  const v1 = lapVar(ops.gaussianBlurGray(noise, 32, 32, 1.0), 32, 32);
  const v2 = lapVar(ops.gaussianBlurGray(noise, 32, 32, 2.5), 32, 32);
  ok('高斯·σ 越大拉普拉斯方差越小', v2 < v1 && v1 < v0, `${v0.toFixed(1)} > ${v1.toFixed(1)} > ${v2.toFixed(1)}`);
}

// ---- 直方图 / 均衡 / Otsu / 阈值 ----
{
  const img = new Float32Array(100 * 100);
  for (let i = 0; i < img.length; i++) img[i] = i < 5000 ? 60 : 180;
  const hist = ops.histogram(img);
  let total = 0;
  for (const v of hist) total += v;
  ok('直方图·计数总和等于像素数', total === img.length && hist[60] === 5000 && hist[180] === 5000);
  const eq = ops.equalizeHistogram(img);
  let lo = 999, hi = -1;
  for (const v of eq.out) { if (v < lo) lo = v; if (v > hi) hi = v; }
  ok('直方图均衡·双峰被拉伸到两端', lo === 0 && hi === 255, `min=${lo} max=${hi}`);
  ok('直方图均衡·LUT 单调不减', eq.lut.every((v, i) => i === 0 || v >= eq.lut[i - 1]));
  const flatEq = ops.equalizeHistogram(constImg);
  ok('直方图均衡·常数图保持不变', Array.from(flatEq.out).every((v) => v === 100));

  const bi = new Float32Array(200);
  for (let i = 0; i < 200; i++) bi[i] = i < 100 ? 30 : 200;
  const t = ops.otsuThreshold(bi);
  ok('Otsu·双峰阈值落在两峰之间', t >= 30 && t < 200, `t=${t}`);
  const bin = ops.thresholdBinary(bi, t);
  ok('阈值·输出只有 0/255 且计数正确', bin.every((v) => v === 0 || v === 255)
    && bin.filter((v) => v === 255).length === 100);
}

// ---- Sobel / Canny ----
{
  const w = 16, h = 16;
  const step = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) step[y * w + x] = x < 8 ? 0 : 200;
  const mag = ops.sobelMagnitude(step, w, h);
  ok('Sobel·垂直阶跃只在边缘列响应', mag[8 * w + 8] > 300 && mag[8 * w + 3] < 1e-3 && mag[8 * w + 12] < 1e-3, `edge=${mag[8 * w + 8].toFixed(1)}`);
  ok('Sobel·幅值非负', Array.from(mag).every((v) => v >= 0));

  const S = 64;
  const sq = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) sq[y * S + x] = (x >= 20 && x <= 43 && y >= 20 && y <= 43) ? 220 : 20;
  const edges = ops.canny(sq, S, S, 20, 50);
  let count = 0;
  for (const v of edges) if (v === 255) count++;
  const topHit = [];
  for (let x = 14; x <= 50; x++) if (edges[21 * S + x] === 255 || edges[20 * S + x] === 255 || edges[22 * S + x] === 255) topHit.push(x);
  const leftHit = [];
  for (let y = 14; y <= 50; y++) if (edges[y * S + 20] === 255 || edges[y * S + 21] === 255 || edges[y * S + 19] === 255) leftHit.push(y);
  ok('Canny·只输出 0/255', edges.every((v) => v === 0 || v === 255));
  ok('Canny·方块内部无边缘', edges[32 * S + 32] === 0 && edges[30 * S + 30] === 0);
  ok('Canny·上边与左边都被检出', topHit.length >= 10 && leftHit.length >= 10, `top=${topHit.length} left=${leftHit.length} total=${count}`);
  ok('Canny·总边缘数合理（非零且不糊成一片）', count > 60 && count < 400, `count=${count}`);
  const noEdge = ops.canny(new Float32Array(32 * 32).fill(128), 32, 32, 20, 50);
  ok('Canny·平坦图无边缘', Array.from(noEdge).every((v) => v === 0));
}

// ---- 仿射 ----
{
  const w = 5, h = 5;
  const dot = new Float32Array(w * h);
  dot[1 * w + 2] = 255;
  const rot = ops.affineTransform(dot, w, h, 90, 1, 'bilinear');
  ok('仿射·90° 旋转映射到预期像素', rot[2 * w + 3] > 250 && rot[1 * w + 2] < 1, `p(3,2)=${rot[2 * w + 3].toFixed(1)}`);
  ok('仿射·0°/1× 双线性保持原图', (() => {
    const src = new Float32Array(16);
    for (let i = 0; i < 16; i++) src[i] = i * 13;
    const same = ops.affineTransform(src, 4, 4, 0, 1, 'bilinear');
    return Array.from(same).every((v, i) => near(v, src[i], 1e-3));
  })());
  const src = new Float32Array(8 * 8);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) src[y * 8 + x] = (x + y) % 2 ? 230 : 20;
  const nearN = ops.affineTransform(src, 8, 8, 17, 1.25, 'nearest');
  const bilN = ops.affineTransform(src, 8, 8, 17, 1.25, 'bilinear');
  let diff = 0;
  for (let i = 0; i < nearN.length; i++) if (Math.abs(nearN[i] - bilN[i]) > 1) diff++;
  ok('仿射·最近邻与双线性结果不同', diff > 0, `diffPixels=${diff}`);
  ok('仿射·输出在 0..255', Array.from(bilN).every((v) => v >= 0 && v <= 255));
}

// ---- DoG / 归一化 ----
{
  const w = 32, h = 32;
  const line = new Float32Array(w * h).fill(200);
  for (let y = 0; y < h; y++) line[y * w + 16] = 100;
  const dog = ops.dogBandPass(line, w, h, 1.2, 4.5);
  const atLine = dog[16 * w + 16];
  const atBg = dog[16 * w + 4];
  ok('DoG·暗纹处正响应、远处背景≈0', atLine > 0 && atBg < 1e-3, `line=${atLine.toFixed(2)} bg=${atBg.toFixed(4)}`);
  const flatDog = ops.dogBandPass(constImg, W, H, 1.2, 4.5);
  ok('DoG·常数图响应全 0', Array.from(flatDog).every((v) => v === 0));
  const norm = ops.normalizePercentile255(dog, 0.995);
  let mx = 0;
  for (const v of norm) if (v > mx) mx = v;
  ok('归一化·映射到 0..255 且峰值接近 255', mx > 200 && mx <= 255 && Array.from(norm).every((v) => v >= 0 && v <= 255), `max=${mx.toFixed(1)}`);
  const clamped = ops.clampTo255(new Float32Array([-20, 0, 128, 255, 400]));
  ok('clampTo255·截断到 0..255', clamped[0] === 0 && clamped[2] === 128 && clamped[4] === 255);
  void clamp;
}

console.log(`\n${fail === 0 ? '全部通过' : `${fail} 项失败`}`);
if (fail) process.exitCode = 1;
