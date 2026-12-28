/**
 * CV 实验室：统一入口（掌纹看象 / 算子实验室）与交互式图像算子实验台。
 * 图片与派生结果只在内存中处理，不上传、不保存。
 */
import { h } from './dom';
import { sTap } from '../services/sound';
import * as ops from '../vision/ops';

export interface CvLabHandle {
  el: HTMLElement;
  open: () => void;
  close: () => void;
}

interface LabSource {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  name: string;
}

type LabId = 'gray' | 'conv' | 'gauss' | 'histeq' | 'edges' | 'threshold' | 'affine' | 'dog';

interface LabDef {
  id: LabId;
  no: string;
  name: string;
  en: string;
  course: string;
  desc: string;
  formula: string;
}

const MAX_SIDE = 448;
const MAX_FILE_BYTES = 15 * 1024 * 1024;

const LABS: LabDef[] = [
  { id: 'gray', no: '01', name: '灰度化', en: 'GRAYSCALE', course: 'N01', desc: '同一张图用加权亮度或三通道均值转灰度，比较两种公式的明暗差异。', formula: 'Y = 0.299R + 0.587G + 0.114B' },
  { id: 'conv', no: '02', name: '卷积核', en: 'CONVOLUTION', course: 'N01–N02', desc: '3×3 核在邻域上加权求和；切换核与边界填充方式，观察边缘效应。', formula: 'g(x,y) = Σ k(i,j) · f(x+i, y+j)' },
  { id: 'gauss', no: '03', name: '高斯低通', en: 'GAUSSIAN', course: 'N02', desc: 'σ 控制平滑尺度，可分离卷积分横纵两遍完成，核半径 r = ⌈3σ⌉。', formula: 'G(x,y) = (1/2πσ²)·e^(−(x²+y²)/2σ²)' },
  { id: 'histeq', no: '04', name: '直方图均衡', en: 'HIST EQ', course: 'N02', desc: '用累计分布把灰度摊开；下方直方图对比均衡前后的分布。', formula: 's = round((cdf(r) − cdf_min) / (MN − cdf_min) × 255)' },
  { id: 'edges', no: '05', name: 'Sobel / Canny', en: 'EDGES', course: 'N02', desc: '一阶梯度找边缘；Canny 另做高斯平滑、非极大值抑制与双阈值滞后连接。', formula: '|∇I| = √(Gx² + Gy²)' },
  { id: 'threshold', no: '06', name: '阈值分割', en: 'THRESHOLD', course: 'N02', desc: '滑杆手动选全局阈值，或由 Otsu 按类间方差最大自动选取。', formula: 'σ²_B(t) = w₀(t)·w₁(t)·(μ₀(t) − μ₁(t))²' },
  { id: 'affine', no: '07', name: '仿射与插值', en: 'AFFINE', course: 'N02–N03', desc: '绕中心旋转缩放，对比最近邻与双线性插值的锯齿差异。', formula: '[x′ y′]ᵀ = R(θ)·[x−cx y−cy]ᵀ / s + [cx cy]ᵀ' },
  { id: 'dog', no: '08', name: 'DoG 带通', en: 'DOG BAND', course: 'N02–N03', desc: '两个高斯的差只保留中间尺度，正是掌纹模块使用的纹路增强。', formula: 'R = max(0, G_σ₂ − G_σ₁)' },
];

const KERNELS: Record<string, { label: string; k: number[] }> = {
  identity: { label: '单位核（保持原图）', k: [0, 0, 0, 0, 1, 0, 0, 0, 0] },
  box: { label: '均值平滑 1/9', k: [1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9] },
  sharpen: { label: '锐化（中心 5）', k: [0, -1, 0, -1, 5, -1, 0, -1, 0] },
  emboss: { label: '浮雕', k: [-2, -1, 0, -1, 1, 1, 0, 1, 2] },
  laplacian: { label: '拉普拉斯（边缘）', k: [0, -1, 0, -1, 4, -1, 0, -1, 0] },
};

const BORDERS: Record<ops.BorderMode, string> = { clamp: '复制边缘 clamp', zero: '补零 zero', mirror: '镜像 mirror' };

export function mountCvLab(opts: { onOpenPalm: () => void }): CvLabHandle {
  let isOpen = false;
  let currentLab: LabId | null = null;
  let previousFocus: HTMLElement | null = null;
  let runToken = 0;
  let source: LabSource | null = null;
  let grayW: Float32Array | null = null;
  let grayM: Float32Array | null = null;
  let otsuT = 0;
  const params: Record<string, string | number> = {};

  const closeBtn = h('button', { type: 'button', class: 'cvlab-close', 'aria-label': '关闭 CV 实验室', text: '✕' }) as HTMLButtonElement;

  // ---- 入口 hub ----
  const palmCard = h('button', { type: 'button', class: 'cvlab-card cvlab-card-palm' },
    h('span', { class: 'cvlab-card-no', text: '01' }),
    h('span', { class: 'cvlab-card-body' },
      h('strong', { text: '掌纹看象' }),
      h('em', { text: 'PALM VISION · 摄像头 / 本地掌图' }),
      h('span', { text: '21 点手部关键点 → 掌轴仿射归一化 → 光照归一 → DoG 带通 → 三爻成卦；结果页含四张派生图、九项实测值与阈值刻度。' }),
    ),
    h('span', { class: 'cvlab-card-go', text: '进入 →' }),
  ) as HTMLButtonElement;
  const opsCard = h('button', { type: 'button', class: 'cvlab-card cvlab-card-ops' },
    h('span', { class: 'cvlab-card-no', text: '02' }),
    h('span', { class: 'cvlab-card-body' },
      h('strong', { text: '算子实验室' }),
      h('em', { text: 'OPERATOR BENCH · 8 个经典算子' }),
      h('span', { text: '上传任意本地图片，手调参数实时观察灰度化、卷积核、高斯、直方图均衡、Sobel/Canny、阈值、仿射插值与 DoG 的效果和耗时。' }),
    ),
    h('span', { class: 'cvlab-card-go', text: '进入 →' }),
  ) as HTMLButtonElement;

  const hub = h('div', { class: 'cvlab-view cvlab-hub', dataset: { view: 'hub' } },
    h('p', { class: 'cvlab-kicker', text: 'CV LAB · 本地计算机视觉实验室' }),
    h('h2', { class: 'cvlab-title', id: 'cvlab-title', text: '把计算机视觉课的算子，搬进浏览器' }),
    h('p', { class: 'cvlab-lead', text: '这里有两个本地视觉实验：一个能把掌纹读成卦象，一个能把课程里的经典算子逐项调出来看。所有画面与图片只在本机内存中处理，不上传、不保存。' }),
    h('div', { class: 'cvlab-cards' }, palmCard, opsCard),
    h('div', { class: 'cvlab-map' },
      h('h3', { text: '算子 → 课程实验对照' }),
      h('ul', {},
        h('li', {}, h('b', { text: 'N01' }), ' 像素与点运算：灰度加权、卷积核、直方图统计'),
        h('li', {}, h('b', { text: 'N02' }), ' 滤波与边缘：高斯低通、直方图均衡、Sobel / Canny、Otsu 阈值、DoG 带通'),
        h('li', {}, h('b', { text: 'N03' }), ' 特征与几何：双线性插值、仿射变换、关键点几何（见掌纹看象）'),
      ),
    ),
  );

  // ---- 实验台 ----
  const labMenu = h('div', { class: 'cvlab-menu', role: 'tablist', 'aria-label': '算子实验列表' });
  const labNo = h('p', { class: 'cvlab-kicker' });
  const labTitle = h('h3', { class: 'cvlab-lab-title' });
  const labDesc = h('p', { class: 'cvlab-lab-desc' });
  const labFormula = h('code', { class: 'cvlab-formula' });
  const controls = h('div', { class: 'cvlab-controls' });
  const sourceInfo = h('span', { class: 'cvlab-source-info', text: '尚未载入图片' });
  const fileInput = h('input', { type: 'file', class: 'cvlab-file', accept: 'image/*', tabindex: '-1', 'aria-hidden': 'true' }) as HTMLInputElement;
  const inputCanvas = h('canvas', { class: 'cvlab-input-canvas', width: '1', height: '1', 'aria-label': '输入图像' }) as HTMLCanvasElement;
  const outputCanvas = h('canvas', { class: 'cvlab-output-canvas', width: '1', height: '1', 'aria-label': '算子输出图像' }) as HTMLCanvasElement;
  const histCanvas = h('canvas', { class: 'cvlab-hist-canvas', width: '256', height: '120', 'aria-label': '均衡前后直方图' }) as HTMLCanvasElement;
  const histFigure = h('figure', { class: 'cvlab-figure cvlab-figure-hist', hidden: true }, histCanvas,
    h('figcaption', {}, h('i', { class: 'cvlab-legend cvlab-legend-in' }), '输入 ', h('i', { class: 'cvlab-legend cvlab-legend-out' }), '均衡后'));
  const statTime = h('b', { dataset: { stat: 'time' }, text: '—' });
  const statParam = h('span', { dataset: { stat: 'param' }, text: '' });
  const statNote = h('span', { dataset: { stat: 'note' }, text: '' });

  const workbench = h('div', { class: 'cvlab-view cvlab-workbench', dataset: { view: 'lab' }, hidden: true },
    labMenu,
    h('div', { class: 'cvlab-main' },
      h('div', { class: 'cvlab-lab-head' },
        h('div', {}, labNo, labTitle, labDesc),
        labFormula,
      ),
      h('div', { class: 'cvlab-source-row' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm cvlab-pick', text: '换一张本地图片' }),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm cvlab-reset', text: '恢复示例图' }),
        sourceInfo,
      ),
      controls,
      h('div', { class: 'cvlab-stage' },
        h('figure', { class: 'cvlab-figure' }, inputCanvas, h('figcaption', { text: '输入图像' })),
        h('figure', { class: 'cvlab-figure' }, outputCanvas, h('figcaption', { text: '输出结果' })),
        histFigure,
      ),
      h('div', { class: 'cvlab-stats' },
        h('span', {}, '耗时 ', statTime, ' ms'),
        h('span', { class: 'cvlab-stat-wide' }, statParam),
        h('span', { class: 'cvlab-stat-wide' }, statNote),
      ),
    ),
  );

  const bodyEl = h('div', { class: 'cvlab-body' });
  const dialog = h('div', { class: 'cvlab-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cvlab-title', tabindex: '-1' },
    h('header', { class: 'cvlab-head' },
      h('div', {},
        h('p', { class: 'cvlab-head-kicker', text: 'CV LABORATORY · 本地视觉实验' }),
        h('p', { class: 'cvlab-head-sub', text: '图像与画面只在本机内存中处理，不上传、不保存。' }),
      ),
      closeBtn,
    ),
    bodyEl,
    h('footer', { class: 'cvlab-foot', text: '无需登录 · 本地像素运算 · 图片不上传不保存 · 对应课程 N01–N03' }),
  );
  bodyEl.append(hub, workbench);
  const backdrop = h('div', { class: 'cvlab-backdrop' });
  const modal = h('div', { class: 'cvlab-modal', id: 'cvlab-modal', hidden: true }, backdrop, dialog, fileInput) as HTMLElement;

  // ---- 画布与直方图 ----
  function paintRgba(canvas: HTMLCanvasElement, src: LabSource): void {
    canvas.width = src.width;
    canvas.height = src.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(src.rgba), src.width, src.height), 0, 0);
  }

  function paintGray(canvas: HTMLCanvasElement, values: Float32Array, w: number, hh: number): void {
    canvas.width = w;
    canvas.height = hh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(w, hh);
    const d = img.data;
    for (let i = 0, j = 0; i < values.length; i++, j += 4) {
      const v = values[i] < 0 ? 0 : values[i] > 255 ? 255 : values[i];
      d[j] = v; d[j + 1] = v; d[j + 2] = v; d[j + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  function paintBinary(canvas: HTMLCanvasElement, bin: Uint8Array, w: number, hh: number): void {
    canvas.width = w;
    canvas.height = hh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(w, hh);
    const d = img.data;
    for (let i = 0, j = 0; i < bin.length; i++, j += 4) {
      if (bin[i]) { d[j] = 168; d[j + 1] = 50; d[j + 2] = 40; }
      else { d[j] = 249; d[j + 1] = 244; d[j + 2] = 231; }
      d[j + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  function paintHistogram(hIn: Uint32Array, hOut: Uint32Array): void {
    const ctx = histCanvas.getContext('2d');
    if (!ctx) return;
    const W = histCanvas.width;
    const H = histCanvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillRect(0, 0, W, H);
    let max = 1;
    for (let i = 0; i < 256; i++) max = Math.max(max, hIn[i], hOut[i]);
    const draw = (hist: Uint32Array, color: string): void => {
      ctx.beginPath();
      for (let i = 0; i < 256; i++) {
        const y = H - Math.sqrt(hist[i] / max) * (H - 6);
        if (i === 0) ctx.moveTo(i, y);
        else ctx.lineTo(i, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    };
    draw(hIn, 'rgba(168, 50, 40, 0.85)');
    draw(hOut, 'rgba(30, 28, 26, 0.8)');
  }

  // ---- 控件工厂 ----
  function addRange(label: string, min: number, max: number, step: number, value: number, unit: string, onInput: (v: number) => void): void {
    const out = h('span', { class: 'cvlab-range-val', text: `${value}${unit}` });
    const input = h('input', {
      type: 'range', min: String(min), max: String(max), step: String(step), value: String(value),
      class: 'cvlab-range', 'aria-label': label,
    }) as HTMLInputElement;
    input.addEventListener('input', () => {
      const v = Number(input.value);
      out.textContent = `${v}${unit}`;
      onInput(v);
    });
    controls.append(h('label', { class: 'cvlab-control' }, h('span', { class: 'cvlab-control-label' }, label, out), input));
  }

  function addSeg(label: string, options: Array<{ value: string; label: string }>, value: string, onChange: (v: string) => void): void {
    const btns = options.map((o) => h('button', {
      type: 'button', class: 'cvlab-seg-btn', 'aria-pressed': String(o.value === value), text: o.label,
    }) as HTMLButtonElement);
    btns.forEach((b, i) => b.addEventListener('click', () => {
      btns.forEach((x) => x.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', 'true');
      onChange(options[i].value);
    }));
    controls.append(h('div', { class: 'cvlab-control' },
      h('span', { class: 'cvlab-control-label', text: label }),
      h('div', { class: 'cvlab-seg', role: 'group', 'aria-label': label }, ...btns),
    ));
  }

  function addSelect(label: string, options: Array<{ value: string; label: string }>, value: string, onChange: (v: string) => void): void {
    const sel = h('select', { class: 'cvlab-select', 'aria-label': label },
      ...options.map((o) => h('option', { value: o.value, text: o.label })),
    ) as HTMLSelectElement;
    sel.value = value;
    sel.addEventListener('change', () => onChange(sel.value));
    controls.append(h('label', { class: 'cvlab-control' },
      h('span', { class: 'cvlab-control-label', text: label }),
      sel,
    ));
  }

  function setStat(ms: number, param: string, note: string): void {
    statTime.textContent = ms.toFixed(1);
    statParam.textContent = param;
    statNote.textContent = note;
  }

  // ---- 每个实验的控件 ----
  function renderControls(id: LabId): void {
    controls.replaceChildren();
    histFigure.hidden = id !== 'histeq';
    if (id === 'gray') {
      if (params.mode === undefined) params.mode = 'weighted';
      addSeg('灰度公式', [{ value: 'weighted', label: '加权 0.299/0.587/0.114' }, { value: 'mean', label: '简单均值' }], String(params.mode), (v) => {
        params.mode = v;
        runCurrent();
      });
    } else if (id === 'conv') {
      if (params.kernel === undefined) params.kernel = 'sharpen';
      if (params.border === undefined) params.border = 'clamp';
      addSelect('卷积核', Object.keys(KERNELS).map((key) => ({ value: key, label: KERNELS[key].label })), String(params.kernel), (v) => {
        params.kernel = v;
        runCurrent();
      });
      addSelect('边界填充', (Object.keys(BORDERS) as ops.BorderMode[]).map((key) => ({ value: key, label: BORDERS[key] })), String(params.border), (v) => {
        params.border = v;
        runCurrent();
      });
    } else if (id === 'gauss') {
      if (params.sigma === undefined) params.sigma = 2.5;
      addRange('σ', 0.5, 8, 0.5, Number(params.sigma), '', (v) => {
        params.sigma = v;
        runCurrent();
      });
    } else if (id === 'edges') {
      if (params.mode === undefined) params.mode = 'canny';
      if (params.low === undefined) params.low = 30;
      if (params.high === undefined) params.high = 80;
      addSeg('算子', [{ value: 'canny', label: 'Canny 边缘' }, { value: 'sobel', label: 'Sobel 幅值' }], String(params.mode), (v) => {
        params.mode = v;
        renderControls('edges');
        runCurrent();
      });
      if (params.mode === 'canny') {
        addRange('低阈值', 5, 150, 5, Number(params.low), '', (v) => {
          params.low = v;
          if (Number(params.high) < Number(params.low)) params.high = v;
          runCurrent();
        });
        addRange('高阈值', 10, 300, 10, Number(params.high), '', (v) => {
          params.high = v;
          runCurrent();
        });
      }
    } else if (id === 'threshold') {
      if (params.t === undefined) params.t = otsuT;
      addRange('阈值 T', 0, 255, 1, Number(params.t), '', (v) => {
        params.t = v;
        runCurrent();
      });
      const auto = h('button', { type: 'button', class: 'btn btn-ghost btn-sm cvlab-otsu', text: `Otsu 自动（T=${otsuT}）` });
      auto.addEventListener('click', () => {
        params.t = otsuT;
        renderControls('threshold');
        runCurrent();
      });
      controls.append(auto);
    } else if (id === 'affine') {
      if (params.angle === undefined) params.angle = 20;
      if (params.scale === undefined) params.scale = 1;
      if (params.interp === undefined) params.interp = 'bilinear';
      addRange('角度 θ', -60, 60, 1, Number(params.angle), '°', (v) => {
        params.angle = v;
        runCurrent();
      });
      addRange('缩放 s', 0.6, 1.4, 0.05, Number(params.scale), '×', (v) => {
        params.scale = v;
        runCurrent();
      });
      addSeg('插值', [{ value: 'nearest', label: '最近邻' }, { value: 'bilinear', label: '双线性' }], String(params.interp), (v) => {
        params.interp = v;
        runCurrent();
      });
    } else if (id === 'dog') {
      if (params.s1 === undefined) params.s1 = 1.2;
      if (params.s2 === undefined) params.s2 = 4.5;
      addRange('σ₁ 小', 0.6, 2.4, 0.2, Number(params.s1), '', (v) => {
        params.s1 = v;
        runCurrent();
      });
      addRange('σ₂ 大', 2.6, 7, 0.2, Number(params.s2), '', (v) => {
        params.s2 = v;
        runCurrent();
      });
    }
  }

  // ---- 执行当前实验 ----
  function runCurrent(): void {
    if (!currentLab || !source || !grayW || !grayM) return;
    const w = source.width;
    const hh = source.height;
    const t0 = performance.now();
    let param = '';
    let note = '';

    if (currentLab === 'gray') {
      const out = params.mode === 'mean' ? grayM : grayW;
      paintGray(outputCanvas, out, w, hh);
      let maxDiff = 0;
      let sumDiff = 0;
      for (let i = 0; i < grayW.length; i++) {
        const d = Math.abs(grayW[i] - grayM[i]);
        if (d > maxDiff) maxDiff = d;
        sumDiff += d;
      }
      param = params.mode === 'mean' ? 'Y = (R+G+B)/3' : 'Y = 0.299R + 0.587G + 0.114B';
      note = `两式最大像素差 ${maxDiff.toFixed(1)}，平均差 ${(sumDiff / grayW.length).toFixed(2)}`;
      setStat(performance.now() - t0, param, note);
    } else if (currentLab === 'conv') {
      const kd = KERNELS[String(params.kernel)];
      const out = ops.clampTo255(ops.convolve3x3(grayW, w, hh, kd.k, params.border as ops.BorderMode));
      paintGray(outputCanvas, out, w, hh);
      setStat(performance.now() - t0, `核：${kd.label} [${kd.k.map((v) => (Math.round(v * 100) / 100)).join(', ')}]`, `边界填充：${BORDERS[params.border as ops.BorderMode]}`);
    } else if (currentLab === 'gauss') {
      const sigma = Number(params.sigma);
      const out = ops.gaussianBlurGray(grayW, w, hh, sigma);
      paintGray(outputCanvas, out, w, hh);
      const radius = Math.max(1, Math.ceil(sigma * 3));
      setStat(performance.now() - t0, `σ=${sigma} · 核半径 r=${radius} · 核长 ${radius * 2 + 1}`, '可分离卷积：横向一遍 + 纵向一遍');
    } else if (currentLab === 'histeq') {
      const eq = ops.equalizeHistogram(grayW);
      paintGray(outputCanvas, eq.out, w, hh);
      paintHistogram(ops.histogram(grayW), ops.histogram(eq.out));
      setStat(performance.now() - t0, 'LUT 256 项 · 累计分布映射', '对比曲线被拉平：直方图从窄峰摊到全量程');
    } else if (currentLab === 'edges') {
      if (params.mode === 'sobel') {
        const mag = ops.sobelMagnitude(grayW, w, hh);
        let mx = 0;
        for (let i = 0; i < mag.length; i++) if (mag[i] > mx) mx = mag[i];
        paintGray(outputCanvas, ops.normalizePercentile255(mag, 0.995), w, hh);
        setStat(performance.now() - t0, `Sobel 3×3 · P99.5 归一化`, `最大梯度幅值 ${mx.toFixed(0)}`);
      } else {
        const low = Number(params.low);
        const high = Number(params.high);
        const bin = ops.canny(grayW, w, hh, low, high, 1.4);
        let count = 0;
        for (let i = 0; i < bin.length; i++) if (bin[i]) count++;
        paintBinary(outputCanvas, bin, w, hh);
        setStat(performance.now() - t0, `Canny：σ=1.4 · low=${low} · high=${high}`, `边缘像素 ${count}（${((count / bin.length) * 100).toFixed(2)}%）`);
      }
    } else if (currentLab === 'threshold') {
      const t = Number(params.t);
      const bin = ops.thresholdBinary(grayW, t);
      let fg = 0;
      for (let i = 0; i < bin.length; i++) if (bin[i]) fg++;
      paintBinary(outputCanvas, bin, w, hh);
      setStat(performance.now() - t0, `T=${t} · Otsu 建议 T=${otsuT}`, `前景像素 ${fg}（${((fg / bin.length) * 100).toFixed(1)}%）`);
    } else if (currentLab === 'affine') {
      const angle = Number(params.angle);
      const scale = Number(params.scale);
      const interp = params.interp === 'nearest' ? 'nearest' : 'bilinear';
      const out = ops.affineTransform(grayW, w, hh, angle, scale, interp);
      paintGray(outputCanvas, out, w, hh);
      setStat(performance.now() - t0, `θ=${angle}° · s=${scale}× · ${interp === 'nearest' ? '最近邻' : '双线性'}`, '画布外像素置 0（黑）');
    } else if (currentLab === 'dog') {
      const s1 = Number(params.s1);
      const s2 = Number(params.s2);
      const dog = ops.dogBandPass(grayW, w, hh, s1, s2);
      paintGray(outputCanvas, ops.normalizePercentile255(dog, 0.995), w, hh);
      setStat(performance.now() - t0, `σ₁=${s1} · σ₂=${s2}`, 'P99.5 归一化显示；只保留中间尺度纹理');
    }
  }

  // ---- 图片源 ----
  function rasterize(img: HTMLImageElement | HTMLCanvasElement, sw: number, sh: number, name: string): LabSource {
    const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const hh = Math.max(1, Math.round(sh * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('no-2d');
    ctx.drawImage(img, 0, 0, w, hh);
    const data = ctx.getImageData(0, 0, w, hh).data;
    return { width: w, height: hh, rgba: data, name };
  }

  function adoptSource(next: LabSource): void {
    source = next;
    grayW = ops.toGrayWeighted(next.rgba);
    grayM = ops.toGrayMean(next.rgba);
    otsuT = ops.otsuThreshold(grayW);
    paintRgba(inputCanvas, next);
    sourceInfo.textContent = `${next.name} · ${next.width}×${next.height}`;
    for (const key of Object.keys(params)) delete params[key];
    if (currentLab) {
      renderControls(currentLab);
      runCurrent();
    }
  }

  async function loadUrl(url: string, name: string, token: number): Promise<void> {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    if (token !== runToken) return;
    adoptSource(rasterize(img, img.naturalWidth, img.naturalHeight, name));
  }

  async function ensureDemo(token: number): Promise<void> {
    if (source) {
      runCurrent();
      return;
    }
    statNote.textContent = '正在读取示例图…';
    try {
      await loadUrl('cvlab/demo.jpg', '示例：CC0 掌图', token);
    } catch {
      sourceInfo.textContent = '示例图载入失败，请换一张本地图片';
    }
  }

  // ---- 视图切换 ----
  function showView(next: 'hub' | 'lab'): void {
    hub.hidden = next !== 'hub';
    workbench.hidden = next !== 'lab';
    bodyEl.scrollTop = 0;
  }

  function buildMenu(): void {
    labMenu.replaceChildren(...LABS.map((lab) => {
      const btn = h('button', { type: 'button', class: 'cvlab-menu-btn', role: 'tab', dataset: { lab: lab.id } },
        h('span', { class: 'cvlab-menu-no', text: lab.no }),
        h('span', { class: 'cvlab-menu-name', text: lab.name }),
        h('em', { class: 'cvlab-menu-course', text: lab.course }),
      ) as HTMLButtonElement;
      btn.addEventListener('click', () => {
        sTap();
        selectLab(lab.id);
      });
      return btn;
    }));
  }

  function selectLab(id: LabId): void {
    const lab = LABS.find((l) => l.id === id);
    if (!lab) return;
    currentLab = id;
    for (const key of Object.keys(params)) delete params[key];
    labNo.textContent = `EXPERIMENT ${lab.no} · ${lab.en} · 对应 ${lab.course}`;
    labTitle.textContent = lab.name;
    labDesc.textContent = lab.desc;
    labFormula.textContent = lab.formula;
    labMenu.querySelectorAll<HTMLElement>('.cvlab-menu-btn').forEach((b) => {
      const on = b.dataset.lab === id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    showView('lab');
    renderControls(id);
    void ensureDemo(runToken);
  }

  function openLab(id: LabId): void {
    showView('lab');
    selectLab(id);
  }

  // ---- 打开 / 关闭 ----
  function open(): void {
    if (isOpen) return;
    isOpen = true;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    runToken += 1;
    modal.hidden = false;
    modal.classList.add('open');
    document.body.classList.add('cvlab-open');
    showView('hub');
    window.setTimeout(() => closeBtn.focus({ preventScroll: true }), 0);
  }

  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    runToken += 1;
    fileInput.value = '';
    modal.hidden = true;
    modal.classList.remove('open');
    document.body.classList.remove('cvlab-open');
    if (previousFocus && document.contains(previousFocus)) {
      previousFocus.focus({ preventScroll: true });
    }
  }

  // ---- 事件 ----
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', close);
  palmCard.addEventListener('click', () => {
    sTap();
    close();
    opts.onOpenPalm();
  });
  opsCard.addEventListener('click', () => {
    sTap();
    openLab('gray');
  });
  document.addEventListener('keydown', (e) => {
    if (!isOpen || e.key !== 'Escape') return;
    e.preventDefault();
    close();
  });
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]):not([type="file"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((el) => el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
  dialog.addEventListener('click', (e) => {
    const pick = (e.target as HTMLElement).closest('.cvlab-pick');
    if (pick) {
      sTap();
      fileInput.value = '';
      fileInput.click();
    }
    const reset = (e.target as HTMLElement).closest('.cvlab-reset');
    if (reset) {
      sTap();
      const token = ++runToken;
      source = null;
      sourceInfo.textContent = '正在恢复示例图…';
      void ensureDemo(token);
    }
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      sourceInfo.textContent = '这不是可读取的图片（请选择 JPG / PNG / WebP）';
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      sourceInfo.textContent = '图片超过 15MB，请压缩后再试';
      return;
    }
    const token = ++runToken;
    const url = URL.createObjectURL(file);
    sourceInfo.textContent = '正在解码本地图片…';
    loadUrl(url, `本地图片：${file.name}`, token)
      .catch(() => {
        if (token === runToken) sourceInfo.textContent = '图片解码失败，请换一张试试';
      })
      .finally(() => URL.revokeObjectURL(url));
  });

  buildMenu();
  return { el: modal, open, close };
}
