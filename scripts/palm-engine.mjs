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
        palmFeaturesFromMetrics, buildPalmGeometry, geometryReject,
        PALM_SHAPE_THRESHOLD, PALM_CLARITY_THRESHOLD, PALM_DENSITY_THRESHOLD,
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
  palmFeaturesFromMetrics, buildPalmGeometry, geometryReject,
  PALM_SHAPE_THRESHOLD, PALM_CLARITY_THRESHOLD, PALM_DENSITY_THRESHOLD,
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

console.log(`\n${fail === 0 ? '全部通过' : `${fail} 项失败`}`);
if (fail) process.exitCode = 1;
