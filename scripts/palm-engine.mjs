/**
 * 掌纹规则引擎与几何纯函数测试（node scripts/palm-engine.mjs）。
 */
import { buildSync } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve('.');
const out = path.join(root, 'scripts', '_palm-engine-bundle.mjs');
buildSync({
  stdin: {
    contents: `
      export { palmReading, featureLineLabels, PALM_RULE_VERSION, PALM_DISCLAIMER } from '../src/engine/palmReading';
      export {
        palmFeaturesFromMetrics, buildPalmGeometry, geometryReject, analyzePalmFrame, roiQuad,
        PALM_SHAPE_THRESHOLD, PALM_CLARITY_THRESHOLD, PALM_DENSITY_THRESHOLD, PALM_THRESHOLDS, PALM_ROI_SIZE,
      } from '../src/vision/palmFeatures';
    `,
    resolveDir: path.join(root, 'scripts'),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  logLevel: 'silent',
});
const mod = await import(pathToFileURL(out).href);
fs.unlinkSync(out);
const {
  palmReading, featureLineLabels, PALM_RULE_VERSION, PALM_DISCLAIMER,
  palmFeaturesFromMetrics, buildPalmGeometry, geometryReject, analyzePalmFrame, roiQuad,
  PALM_SHAPE_THRESHOLD, PALM_CLARITY_THRESHOLD, PALM_DENSITY_THRESHOLD, PALM_THRESHOLDS, PALM_ROI_SIZE,
} = mod;

let fail = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} | ${name}${extra ? ' | ' + extra : ''}`);
  if (!cond) fail++;
};

const all = [];
for (const shape of ['slender', 'broad']) {
  for (const clarity of ['soft', 'clear']) {
    for (const density of ['sparse', 'dense']) {
      const f = { shape, clarity, density };
      const r = palmReading(f);
      all.push({ f, r });
      ok(`规则·${r.name}`, r.name && r.symbol && r.summary.length > 20);
      ok(`规则·${r.name}·三关键词唯一`, r.keywords.length === 3 && new Set(r.keywords).size === 3);
      ok(`规则·${r.name}·依据可追溯`, r.basis.includes(r.name) && r.basis.includes(r.symbol) && r.lines.length === 3);
      ok(`规则·${r.name}·版本与声明`, r.ruleVersion === PALM_RULE_VERSION && r.disclaimer === PALM_DISCLAIMER && r.disclaimer.includes('不是科学预测'));
      ok(`规则·${r.name}·确定性`, JSON.stringify(palmReading({ ...f })) === JSON.stringify(r));
    }
  }
}
const ids = all.map((x) => x.r.id);
ok('规则·八种组合覆盖八个单卦', new Set(ids).size === 8 && ids.length === 8);
ok('规则·阴阳爻与特征一致', all.every(({ f, r }) =>
  r.lines[0] === (f.shape === 'broad' ? 1 : 0) &&
  r.lines[1] === (f.clarity === 'clear' ? 1 : 0) &&
  r.lines[2] === (f.density === 'dense' ? 1 : 0)));
ok('规则·三才特征标签', featureLineLabels({ shape: 'broad', clarity: 'clear', density: 'dense' }).join('|') === '掌形偏方阔（阳）|纹路偏清晰（阳）|纹路偏繁密（阳）');
ok('规则·阴极标签', featureLineLabels({ shape: 'slender', clarity: 'soft', density: 'sparse' }).join('|') === '掌形偏修长（阴）|纹路偏细浅（阴）|纹路偏疏朗（阴）');

const base = { shapeRatio: 0.5, clarity: 0.01, density: 0.01, brightness: 150, contrast: 40, sharpness: 20 };
ok('阈值·三阴', JSON.stringify(palmFeaturesFromMetrics(base)) === JSON.stringify({ shape: 'slender', clarity: 'soft', density: 'sparse' }));
ok('阈值·三阳', JSON.stringify(palmFeaturesFromMetrics({
  ...base,
  shapeRatio: PALM_SHAPE_THRESHOLD,
  clarity: PALM_CLARITY_THRESHOLD,
  density: PALM_DENSITY_THRESHOLD,
})) === JSON.stringify({ shape: 'broad', clarity: 'clear', density: 'dense' }));

function landmarksForPalm() {
  const pts = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.6, z: 0 }));
  pts[0] = { x: 0.5, y: 0.8, z: 0 };
  pts[5] = { x: 0.4, y: 0.5, z: 0 };
  pts[9] = { x: 0.5, y: 0.47, z: 0 };
  pts[13] = { x: 0.6, y: 0.48, z: 0 };
  pts[17] = { x: 0.7, y: 0.52, z: 0 };
  return pts;
}
const lm = landmarksForPalm();
const leftPalm = buildPalmGeometry(lm, { label: 'Left', score: 0.9 }, 640, 480);
const rightOnSame = buildPalmGeometry(lm, { label: 'Right', score: 0.9 }, 640, 480);
ok('几何·左手掌判定', !!leftPalm && leftPalm.isPalmFacing && !geometryReject(leftPalm));
ok('几何·左右手标签矛盾时拒绝(手背/标签不符)', !!rightOnSame && !rightOnSame.isPalmFacing && geometryReject(rightOnSame)?.code === 'PALM_BACK');
ok('几何·低置信度拒绝', buildPalmGeometry(lm, { label: 'Left', score: 0.4 }, 640, 480)?.isPalmFacing === false);
const mirrored = lm.map((p) => ({ ...p, x: 1 - p.x }));
const mirroredPalm = buildPalmGeometry(mirrored, { label: 'Right', score: 0.9 }, 640, 480);
ok('几何·镜像右手掌判定', !!mirroredPalm && mirroredPalm.isPalmFacing);
const cut = lm.map((p) => ({ ...p }));
cut[17] = { x: 0.99, y: 0.52, z: 0 };
ok('几何·关键点出框拒绝', geometryReject(buildPalmGeometry(cut, { label: 'Left', score: 0.9 }, 640, 480))?.code === 'PALM_INCOMPLETE');
ok('几何·关键点不足拒绝', buildPalmGeometry(lm.slice(0, 10), { label: 'Left', score: 0.9 }, 640, 480) === null);

ok('阈值·UI 与算法共用同一组门限常量', PALM_THRESHOLDS.shape === PALM_SHAPE_THRESHOLD
  && PALM_THRESHOLDS.clarity === PALM_CLARITY_THRESHOLD && PALM_THRESHOLDS.density === PALM_DENSITY_THRESHOLD
  && PALM_THRESHOLDS.brightnessMin === 45 && PALM_THRESHOLDS.brightnessMax === 232
  && PALM_THRESHOLDS.contrastMin === 14 && PALM_THRESHOLDS.sharpnessMin === 3.5 && PALM_THRESHOLDS.creaseMin === 0.008
  && PALM_THRESHOLDS.maskPixel === 0.02);

const quad = roiQuad(leftPalm);
ok('ROI·四角闭合为平行四边形', quad.length === 4
  && Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y) > 0
  && Math.abs(Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y) - leftPalm.length * 0.72) < 1e-6
  && Math.abs(Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y) - leftPalm.width * 1.1) < 1e-6,
  `${Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y).toFixed(2)}×${Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y).toFixed(2)}`);
const quadCenter = { x: (quad[0].x + quad[2].x) / 2, y: (quad[0].y + quad[2].y) / 2 };
const expectedCenter = {
  x: leftPalm.wrist.x + leftPalm.axis.x * (0.46 * leftPalm.length) + leftPalm.side.x * leftPalm.lateralCenter,
  y: leftPalm.wrist.y + leftPalm.axis.y * (0.46 * leftPalm.length) + leftPalm.side.y * leftPalm.lateralCenter,
};
ok('ROI·采样框中心落在掌轴 t=0.46 处', Math.hypot(quadCenter.x - expectedCenter.x, quadCenter.y - expectedCenter.y) < 1e-6);

const FW = 640, FH = 480;
const fdata = new Uint8ClampedArray(FW * FH * 4);
for (let y = 0; y < FH; y++) {
  for (let x = 0; x < FW; x++) {
    const i = (y * FW + x) * 4;
    const v = 150 + 34 * Math.sin(x / 3.1) + 12 * Math.cos(y / 2.3);
    fdata[i] = v; fdata[i + 1] = v - 6; fdata[i + 2] = v - 12; fdata[i + 3] = 255;
  }
}
const analysis = analyzePalmFrame({ width: FW, height: FH, data: fdata }, lm, { label: 'Left', score: 0.9 });
ok('流水线·合成掌图通过质量门限', analysis.ok === true, analysis.ok ? '' : analysis.code);
if (analysis.ok) {
  const size = PALM_ROI_SIZE;
  const layers = [['roi', analysis.roi], ['normalized', analysis.normalized], ['enhanced', analysis.enhanced], ['mask', analysis.mask]];
  ok('流水线·四张派生图均为 224² 不透明 RGBA', layers.every(([, img]) => img && img.width === size && img.height === size
    && img.data.length === size * size * 4 && img.data.every((v, i) => i % 4 !== 3 || v === 255)));
  ok('流水线·四张图内容互不相同', new Set(layers.map(([, img]) => {
    let h = 2166136261;
    for (let i = 0; i < img.data.length; i += 7) { h ^= img.data[i]; h = Math.imul(h, 16777619); }
    return h >>> 0;
  })).size === 4);
  ok('流水线·光照归一图为纯灰度', (() => {
    const d = analysis.normalized.data;
    for (let i = 0; i < d.length; i += 4) if (d[i] !== d[i + 1] || d[i + 1] !== d[i + 2]) return false;
    return true;
  })());
  let maskColors = new Set();
  let cinnabar = 0;
  for (let i = 0; i < analysis.mask.data.length; i += 4) {
    maskColors.add(`${analysis.mask.data[i]},${analysis.mask.data[i + 1]},${analysis.mask.data[i + 2]}`);
    if (analysis.mask.data[i] === 168 && analysis.mask.data[i + 1] === 50 && analysis.mask.data[i + 2] === 40) cinnabar += 1;
  }
  ok('流水线·掩膜仅三种色块（外圈/过阈/未过阈）', maskColors.size === 3, [...maskColors].join(' '));
  ok('流水线·掩膜过阈像素数与 maskCount 完全一致', cinnabar === analysis.maskCount && cinnabar > 0, `${cinnabar}/${analysis.maskCount}`);
  ok('流水线·中心统计区为 184² 且 density=maskCount/centralPixels',
    analysis.centralPixels === 184 * 184 && Math.abs(analysis.metrics.density - analysis.maskCount / analysis.centralPixels) < 1e-12,
    `${analysis.maskCount}/${analysis.centralPixels}`);
  ok('流水线·几何实测值随结果一起给出', analysis.geometry.points.length === 21
    && analysis.geometry.handednessLabel === 'Left' && analysis.geometry.handednessScore === 0.9
    && Math.abs(analysis.metrics.shapeRatio - analysis.geometry.shapeRatio) < 1e-12);
}

console.log(`\n${fail === 0 ? '全部通过' : `${fail} 项失败`}`);
if (fail) process.exitCode = 1;
