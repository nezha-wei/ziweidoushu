/**
 * 掌纹看象面板：摄像头 / 本地选图 → 本地手部关键点 → 掌区归一化与纹路增强 → 三爻成卦。
 * 画面、ROI 与关键点均只存在于内存；关闭面板即释放摄像头。
 */
import { h } from './dom';
import type { HandDetector, HandSnapshot } from '../vision/handLandmarker';
import { loadHandDetector } from '../vision/handLandmarker';
import type { PalmAnalysisSuccess, PalmGeometry, ImageDataLike, PalmReject, LandmarkPoint } from '../vision/palmFeatures';
import { analyzePalmFrame, buildPalmGeometry, geometryReject } from '../vision/palmFeatures';
import { featureLineLabels, palmReading, PALM_DISCLAIMER, PALM_RULE_VERSION } from '../engine/palmReading';
import { sTap } from '../services/sound';

type Stage = 'intro' | 'camera' | 'processing' | 'result' | 'error';

const MAX_IMAGE_SIDE = 900;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const STABLE_FRAMES_TO_CAPTURE = 3;
const DETECT_INTERVAL_MS = 105;

const HAND_LINKS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
const PALM_LOOP = [0, 5, 9, 13, 17];

function formatMetric(n: number): string {
  return n.toFixed(3);
}

function imageDataLikeToCanvas(canvas: HTMLCanvasElement, image: ImageDataLike): void {
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, image.width, image.height);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
}

function stopTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try { track.stop(); } catch { /* 忽略停止异常 */ }
  }
}

function waitForMetadata(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 1 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      video.removeEventListener('loadedmetadata', done);
      resolve();
    };
    video.addEventListener('loadedmetadata', done);
    setTimeout(done, 1600);
  });
}

export function mountPalm(): { el: HTMLElement; open: () => void; close: () => void } {
  let isOpen = false;
  let stage: Stage = 'intro';
  let previousFocus: HTMLElement | null = null;
  let stream: MediaStream | null = null;
  let detector: HandDetector | null = null;
  let runToken = 0;
  let rafId = 0;
  let busy = false;
  let lastDetectAt = 0;
  let stableFrames = 0;
  let cooldownUntil = 0;
  let cameraActive = false;

  const fileInput = h('input', {
    type: 'file', class: 'palm-file', accept: 'image/*', tabindex: '-1', 'aria-hidden': 'true',
  }) as HTMLInputElement;

  // ---- 头部与关闭 ----
  const closeBtn = h('button', { type: 'button', class: 'palm-close', 'aria-label': '关闭掌纹看象', text: '✕' }) as HTMLButtonElement;

  // ---- 介绍 / 隐私说明 ----
  const startBtn = h('button', { type: 'button', class: 'btn btn-primary palm-start', text: '开启摄像头' }) as HTMLButtonElement;
  const introStage = h('div', { class: 'palm-stage palm-intro', dataset: { stage: 'intro' } },
    h('div', { class: 'palm-intro-copy' },
      h('p', { class: 'palm-kicker', text: 'CV LAB · 掌纹看象' }),
      h('h2', { class: 'palm-hero-title', id: 'palm-dialog-title', text: '摊开一只手，读一卦象' }),
      h('p', { class: 'palm-lead', text: '让浏览器在本机完成一次可解释的计算机视觉实验：先看清手掌，再把三项视觉特征映射为八卦文化原型。' }),
      h('ol', { class: 'palm-pipeline-mini' },
        h('li', {}, h('b', { text: '01' }), h('span', {}, h('strong', { text: '手部关键点' }), '定位 21 个关键点，判断掌心朝向、入框与距离。')),
        h('li', {}, h('b', { text: '02' }), h('span', {}, h('strong', { text: '掌区透视校正' }), '沿掌轴归一化成 224×224 ROI，做光照校正与带通掌纹增强。')),
        h('li', {}, h('b', { text: '03' }), h('span', {}, h('strong', { text: '三爻成卦' }), '掌形、纹路清晰度、纹路疏密各成一爻，映射为单卦原型。')),
      ),
      h('div', { class: 'palm-consent' },
        h('span', { class: 'palm-consent-dot', 'aria-hidden': 'true' }),
        h('p', { text: '原始画面只在本机内存中处理，不上传、不保存，也不关联生辰信息。' }),
      ),
      h('div', { class: 'palm-intro-actions' },
        startBtn,
        h('button', { type: 'button', class: 'btn btn-ghost palm-pick', text: '选择掌纹图片', dataset: { palmPick: 'intro' } }),
      ),
      h('p', { class: 'palm-hint', text: '没有摄像头或未授权时，可选择一张掌心清晰的本地图片。结果仅供文化娱乐，不是科学预测。' }),
    ),
    h('aside', { class: 'palm-intro-art', 'aria-hidden': 'true' },
      h('div', { class: 'palm-art-orbit palm-art-orbit-a' }),
      h('div', { class: 'palm-art-orbit palm-art-orbit-b' }),
      h('div', { class: 'palm-art-seal' }, h('span', { text: '掌' })),
      h('p', { class: 'palm-art-caption', text: '21 LANDMARKS · 224 ROI · 8 TRIGRAMS' }),
    ),
  );

  // ---- 摄像头取景 ----
  const video = h('video', { class: 'palm-video', playsinline: true, muted: true, autoplay: true }) as HTMLVideoElement;
  video.muted = true;
  video.playsInline = true;
  const overlay = h('canvas', { class: 'palm-overlay', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  const mediaShell = h('div', { class: 'palm-media' },
    video,
    overlay,
    h('div', { class: 'palm-guide-frame', 'aria-hidden': 'true' },
      h('i', { class: 'palm-corner tl' }), h('i', { class: 'palm-corner tr' }),
      h('i', { class: 'palm-corner bl' }), h('i', { class: 'palm-corner br' }),
    ),
    h('div', { class: 'palm-cam-badge' }, h('i', { 'aria-hidden': 'true' }), '本机取景 · 不上传'),
  );
  const camStatus = h('p', { class: 'palm-cam-status', 'aria-live': 'polite', text: '正在准备…' });
  const camStage = h('div', { class: 'palm-stage palm-camera', dataset: { stage: 'camera' }, hidden: true },
    mediaShell,
    h('aside', { class: 'palm-cam-side' },
      h('p', { class: 'palm-step', text: 'STEP 1 / 3 · 取景' }),
      h('h3', { class: 'palm-cam-title', text: '把掌心交给镜头' }),
      camStatus,
      h('ul', { class: 'palm-tips' },
        h('li', { text: '只放一只手，掌心正对镜头，手腕与指根完整入框。' }),
        h('li', { text: '光线从上方或侧面照向手掌，避开背光与强反光。' }),
        h('li', { text: '保持稳定，识别通过后自动定格，画面不会离开本机。' }),
      ),
      h('div', { class: 'palm-cam-actions' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm palm-pick', text: '改选图片', dataset: { palmPick: 'camera' } }),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm palm-cancel', text: '取消取景' }),
      ),
    ),
  );

  // ---- 处理中 ----
  const processMsg = h('p', { class: 'palm-process-msg', text: '正在本机分析掌形与纹路…' });
  const processStage = h('div', { class: 'palm-stage palm-processing', dataset: { stage: 'processing' }, hidden: true },
    h('div', { class: 'palm-spinner', 'aria-hidden': 'true' }),
    h('p', { class: 'palm-step', text: 'STEP 2 / 3 · 本机视觉分析' }),
    h('h3', { class: 'palm-process-title', text: '正在读掌' }),
    processMsg,
  );

  // ---- 结果 ----
  const resultSymbol = h('span', { class: 'palm-symbol', 'aria-hidden': 'true' });
  const resultTrigram = h('b', { class: 'palm-trigram-name' });
  const resultTitle = h('h3', { class: 'palm-reading-title' });
  const resultTags = h('div', { class: 'palm-tags', 'aria-label': '三个掌象关键词' });
  const resultSummary = h('p', { class: 'palm-summary' });
  const resultBasis = h('p', { class: 'palm-basis' });
  const roiCanvas = h('canvas', { class: 'palm-roi-canvas', width: '224', height: '224', 'aria-label': '归一化掌区图像' }) as HTMLCanvasElement;
  const enhancedCanvas = h('canvas', { class: 'palm-enh-canvas', width: '224', height: '224', 'aria-label': '掌纹增强特征图' }) as HTMLCanvasElement;
  const metricShape = h('b', { dataset: { metric: 'shape' } });
  const metricShapeSub = h('span');
  const metricClarity = h('b', { dataset: { metric: 'clarity' } });
  const metricClaritySub = h('span');
  const metricDensity = h('b', { dataset: { metric: 'density' } });
  const metricDensitySub = h('span');
  const whyLine = h('p', { class: 'palm-why-line' });
  const resultStage = h('div', { class: 'palm-stage palm-result', dataset: { stage: 'result' }, hidden: true },
    h('div', { class: 'palm-result-main' },
      h('div', { class: 'palm-result-card' },
        h('div', { class: 'palm-trigram', 'aria-hidden': 'true' }, resultSymbol, resultTrigram),
        h('div', { class: 'palm-reading-copy', 'aria-live': 'polite' },
          h('p', { class: 'palm-step', text: 'STEP 3 / 3 · 掌象已成' }),
          resultTitle,
          resultTags,
          resultSummary,
          resultBasis,
        ),
      ),
      h('div', { class: 'palm-cv' },
        h('div', { class: 'palm-cv-head' },
          h('h4', { text: 'CV 解析过程' }),
          h('span', { text: '手部检测 → 掌区归一化 → 纹路增强 → 三爻映射' }),
        ),
        h('div', { class: 'palm-cv-grid' },
          h('figure', { class: 'palm-visual' }, roiCanvas, h('figcaption', { text: '① 归一化掌区 ROI' })),
          h('figure', { class: 'palm-visual' }, enhancedCanvas, h('figcaption', { text: '② 光照校正 + 纹路增强' })),
          h('dl', { class: 'palm-metrics' },
            h('div', {}, h('dt', { text: '掌形宽长比' }), h('dd', {}, metricShape, metricShapeSub)),
            h('div', {}, h('dt', { text: '纹路清晰度' }), h('dd', {}, metricClarity, metricClaritySub)),
            h('div', {}, h('dt', { text: '纹路疏密' }), h('dd', {}, metricDensity, metricDensitySub)),
            h('div', {}, h('dt', { text: '手部关键点' }), h('dd', {}, h('b', { text: '21' }), h('span', { text: '掌心朝前' }))),
          ),
        ),
        h('div', { class: 'palm-why' },
          h('span', { class: 'palm-why-label', text: '三爻成卦' }),
          h('b', { text: '掌形为下爻 · 清晰度为中爻 · 疏密为上爻；阳为实、阴为虚。' }),
          whyLine,
        ),
      ),
      h('div', { class: 'palm-result-actions' },
        h('button', { type: 'button', class: 'btn btn-primary palm-again', text: '再拍一次' }),
        h('button', { type: 'button', class: 'btn btn-ghost palm-pick', text: '换张图片', dataset: { palmPick: 'result' } }),
        h('button', { type: 'button', class: 'btn btn-ghost palm-done', text: '收起，回到星盘' }),
      ),
      h('p', { class: 'palm-disclaimer', text: PALM_DISCLAIMER }),
    ),
  );

  // ---- 错误 ----
  const errorTitle = h('h3', { class: 'palm-error-title' });
  const errorMsg = h('p', { class: 'palm-error-msg', role: 'alert' });
  const errorStage = h('div', { class: 'palm-stage palm-error', dataset: { stage: 'error' }, hidden: true },
    h('div', { class: 'palm-error-seal', 'aria-hidden': 'true', text: '!' }),
    h('p', { class: 'palm-step', text: '未能得到掌象' }),
    errorTitle,
    errorMsg,
    h('div', { class: 'palm-error-actions' },
      h('button', { type: 'button', class: 'btn btn-primary palm-retry-camera', text: '开启摄像头' }),
      h('button', { type: 'button', class: 'btn btn-ghost palm-pick', text: '选择掌纹图片', dataset: { palmPick: 'error' } }),
      h('button', { type: 'button', class: 'btn btn-ghost palm-error-close', text: '关闭' }),
    ),
    h('p', { class: 'palm-hint', text: '所有分析仍在本机完成；如果一直失败，可以换一张光线均匀、掌纹清晰的图片。' }),
  );

  const dialog = h('div', {
    class: 'palm-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'palm-dialog-title', tabindex: '-1',
  },
    h('header', { class: 'palm-head' },
      h('div', { class: 'palm-head-copy' },
        h('p', { class: 'palm-head-kicker', text: 'PALM VISION · 本地计算机视觉' }),
        h('p', { class: 'palm-head-sub', text: '掌纹只在本机看，不上传、不保存。' }),
      ),
      closeBtn,
    ),
    h('div', { class: 'palm-body' }, introStage, camStage, processStage, resultStage, errorStage),
    h('footer', { class: 'palm-foot', text: `无需登录 · 本地 CV · 画面不上传不保存 · 规则 ${PALM_RULE_VERSION} · 仅供文化娱乐` }),
  );
  const backdrop = h('div', { class: 'palm-backdrop' });
  const modal = h('div', { class: 'palm-modal', id: 'palm-modal', hidden: true }, backdrop, dialog, fileInput) as HTMLElement;

  function showStage(next: Stage): void {
    stage = next;
    const stages = modal.querySelectorAll<HTMLElement>('.palm-stage');
    stages.forEach((el) => { el.hidden = el.dataset.stage !== next; });
  }

  function setProcessMessage(text: string): void {
    processMsg.textContent = text;
  }

  function showError(title: string, message: string): void {
    errorTitle.textContent = title;
    errorMsg.textContent = message;
    showStage('error');
  }

  function setCamStatus(text: string, tone: 'neutral' | 'good' | 'warn' = 'neutral'): void {
    camStatus.textContent = text;
    camStatus.dataset.tone = tone;
  }

  function clearOverlay(): void {
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    if (overlay.width && overlay.height) ctx.clearRect(0, 0, overlay.width, overlay.height);
    mediaShell.classList.remove('is-good');
  }

  function drawOverlay(geo: PalmGeometry | null, frameWidth: number, frameHeight: number, good: boolean): void {
    if (!frameWidth || !frameHeight) return;
    const rect = mediaShell.getBoundingClientRect();
    const cw = Math.max(1, Math.round(rect.width));
    const ch = Math.max(1, Math.round(rect.height));
    if (overlay.width !== cw || overlay.height !== ch) {
      overlay.width = cw;
      overlay.height = ch;
    }
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, cw, ch);
    mediaShell.classList.toggle('is-good', good);
    if (!geo) return;
    const scale = Math.max(cw / frameWidth, ch / frameHeight);
    const drawW = frameWidth * scale;
    const drawH = frameHeight * scale;
    const ox = (cw - drawW) / 2;
    const oy = (ch - drawH) / 2;
    const raw = geo.points.map((p) => ({ x: ox + p.x * scale, y: oy + p.y * scale }));

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = good ? 'rgba(206, 171, 82, 0.96)' : 'rgba(247, 241, 227, 0.86)';
    ctx.lineWidth = Math.max(2, cw * 0.0038);
    ctx.beginPath();
    for (const [a, b] of HAND_LINKS) {
      ctx.moveTo(raw[a].x, raw[a].y);
      ctx.lineTo(raw[b].x, raw[b].y);
    }
    ctx.stroke();

    ctx.fillStyle = 'rgba(168, 50, 40, 0.95)';
    for (const idx of PALM_LOOP) {
      ctx.beginPath();
      ctx.arc(raw[idx].x, raw[idx].y, Math.max(3, cw * 0.006), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.beginPath();
    PALM_LOOP.forEach((idx, i) => {
      if (i === 0) ctx.moveTo(raw[idx].x, raw[idx].y);
      else ctx.lineTo(raw[idx].x, raw[idx].y);
    });
    ctx.closePath();
    ctx.fillStyle = good ? 'rgba(200, 160, 58, 0.2)' : 'rgba(247, 241, 227, 0.1)';
    ctx.fill();
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = Math.max(1.5, cw * 0.003);
    ctx.strokeStyle = good ? 'rgba(232, 201, 106, 1)' : 'rgba(247, 241, 227, 0.85)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  function renderResult(result: PalmAnalysisSuccess): void {
    const reading = palmReading(result.features);
    const lines = featureLineLabels(result.features);
    resultSymbol.textContent = reading.symbol;
    resultTrigram.textContent = `${reading.trigram} · ${reading.name.split(' · ')[1] ?? ''}`;
    resultTitle.textContent = reading.name;
    resultTags.replaceChildren(...reading.keywords.map((word) => h('span', { class: 'palm-tag', text: word })));
    resultSummary.textContent = reading.summary;
    resultBasis.textContent = `${reading.basis} · 规则 ${reading.ruleVersion}`;
    imageDataLikeToCanvas(roiCanvas, result.roi);
    imageDataLikeToCanvas(enhancedCanvas, result.enhanced);

    metricShape.textContent = formatMetric(result.metrics.shapeRatio);
    metricShapeSub.textContent = lines[0].replace(/^掌形偏/, '');
    metricClarity.textContent = formatMetric(result.metrics.clarity);
    metricClaritySub.textContent = lines[1].replace(/^纹路偏/, '');
    metricDensity.textContent = formatMetric(result.metrics.density);
    metricDensitySub.textContent = lines[2].replace(/^纹路偏/, '');
    whyLine.textContent = `${reading.basis}；${reading.disclaimer}`;
  }

  function clearResultVisuals(): void {
    for (const canvas of [roiCanvas, enhancedCanvas]) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  function stopCameraMedia(): void {
    cancelAnimationFrame(rafId);
    rafId = 0;
    if (stream) {
      stopTracks(stream);
      stream = null;
    }
    cameraActive = false;
    busy = false;
    stableFrames = 0;
    try { video.pause(); } catch { /* 忽略暂停异常 */ }
    video.srcObject = null;
    clearOverlay();
  }

  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    runToken += 1;
    stopCameraMedia();
    clearResultVisuals();
    fileInput.value = '';
    modal.hidden = true;
    modal.classList.remove('open');
    document.body.classList.remove('palm-open');
    if (previousFocus && document.contains(previousFocus)) {
      previousFocus.focus({ preventScroll: true });
    }
  }

  function open(): void {
    if (isOpen) return;
    isOpen = true;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    runToken += 1;
    stopCameraMedia();
    clearResultVisuals();
    fileInput.value = '';
    modal.hidden = false;
    modal.classList.add('open');
    document.body.classList.add('palm-open');
    showStage('intro');
    window.setTimeout(() => closeBtn.focus({ preventScroll: true }), 0);
  }

  async function ensureDetector(token: number): Promise<HandDetector | null> {
    if (detector) return detector;
    try {
      const d = await loadHandDetector();
      if (token !== runToken) return null;
      detector = d;
      return d;
    } catch {
      if (token === runToken) {
        showError('本地视觉模型未能加载', '请刷新页面后重试。模型与 WASM 均来自本站静态资源，原始画面没有被发送到任何服务器。');
      }
      return null;
    }
  }

  async function requestCameraStream(): Promise<MediaStream> {
    const md = navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') {
      throw new DOMException('Camera API unavailable', 'NotSupportedError');
    }
    const preferred: MediaStreamConstraints = {
      audio: false,
      video: {
        facingMode: { ideal: 'user' },
        width: { ideal: 960 },
        height: { ideal: 720 },
        frameRate: { ideal: 24, max: 30 },
      },
    };
    try {
      return await md.getUserMedia(preferred);
    } catch (err) {
      const name = (err as DOMException)?.name;
      if (name === 'OverconstrainedError' || name === 'TypeError') {
        return md.getUserMedia({ audio: false, video: true });
      }
      throw err;
    }
  }

  function cameraFailure(err: unknown): void {
    const name = (err as DOMException)?.name || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      showError('摄像头未获得授权', '请在浏览器地址栏的权限设置中允许使用摄像头后再试；也可以选择一张掌纹图片继续体验。');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'NotSupportedError') {
      showError('没有找到可用摄像头', '当前设备或浏览器不支持调用摄像头。可以选择一张掌心清晰的本地图片，分析仍在本机完成。');
    } else if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
      showError('摄像头暂时不可用', '摄像头可能正被其他应用占用，请关闭占用应用后重试，或改选一张掌纹图片。');
    } else {
      showError('摄像头没有成功开启', '请检查浏览器权限和设备连接后重试，或选择本地掌纹图片。');
    }
  }

  async function startCamera(): Promise<void> {
    const token = ++runToken;
    stopCameraMedia();
    clearResultVisuals();
    busy = false;
    stableFrames = 0;
    cooldownUntil = 0;
    fileInput.value = '';
    showStage('camera');
    setCamStatus('正在请求摄像头权限…');
    let opened: MediaStream;
    try {
      opened = await requestCameraStream();
    } catch (err) {
      if (token === runToken) cameraFailure(err);
      return;
    }
    if (token !== runToken) {
      stopTracks(opened);
      return;
    }
    stream = opened;
    cameraActive = true;
    video.srcObject = opened;
    try {
      await waitForMetadata(video);
      await video.play();
    } catch {
      if (token === runToken) {
        stopCameraMedia();
        showError('摄像头画面未能播放', '请重试开启摄像头，或选择一张掌纹图片继续。');
      }
      return;
    }
    if (token !== runToken) return;

    if (!detector) setCamStatus('摄像头已就绪，正在加载本地视觉模型（仅首次）…');
    const ready = await ensureDetector(token);
    if (!ready || token !== runToken) return;
    setCamStatus('请将一只掌心朝向镜头，完整放入取景框。');
    startScanLoop(token);
  }

  function resumeCamera(token: number, keepStatus = false): void {
    if (token !== runToken || !detector) return;
    cooldownUntil = performance.now() + 650;
    stableFrames = 0;
    busy = false;
    if (!keepStatus) setCamStatus('再试一次：让掌心正对镜头，保持光线均匀与画面稳定。');
    startScanLoop(token);
  }

  function startScanLoop(token: number): void {
    cancelAnimationFrame(rafId);
    const loop = (now: number) => {
      if (token !== runToken || stage !== 'camera') return;
      rafId = requestAnimationFrame(loop);
      if (busy || !detector || !cameraActive || !stream) return;
      if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      if (now - lastDetectAt < DETECT_INTERVAL_MS) return;
      busy = true;
      lastDetectAt = now;
      try {
        const snap: HandSnapshot | null = detector.detect(video, now);
        if (!snap) {
          drawOverlay(null, video.videoWidth, video.videoHeight, false);
          if (now >= cooldownUntil) {
            stableFrames = 0;
            setCamStatus('没有看到手掌，请把一只掌心放入取景框。');
          }
          busy = false;
          return;
        }
        const geo = buildPalmGeometry(snap.landmarks, snap.handedness, video.videoWidth, video.videoHeight);
        const rejected = geometryReject(geo);
        drawOverlay(geo, video.videoWidth, video.videoHeight, !rejected);
        if (rejected) {
          if (now >= cooldownUntil) {
            stableFrames = 0;
            setCamStatus(rejected.message, 'warn');
          }
          busy = false;
          return;
        }
        if (now < cooldownUntil) {
          busy = false;
          return;
        }
        stableFrames += 1;
        if (stableFrames < STABLE_FRAMES_TO_CAPTURE) {
          setCamStatus(`手掌位置很好，保持不动… (${stableFrames}/${STABLE_FRAMES_TO_CAPTURE})`, 'good');
          busy = false;
          return;
        }
        captureFromVideo(token, snap.landmarks, snap.handedness);
      } catch {
        busy = false;
        if (token === runToken) {
          stopCameraMedia();
          showError('掌纹分析暂时中断', '本地视觉模型在运行中出错，请重试或选择本地图片。所有画面仍只在本机内存中。');
        }
      }
    };
    rafId = requestAnimationFrame(loop);
  }

  function captureFromVideo(token: number, preLandmarks: LandmarkPoint[], preHandedness: { label: string; score: number } | null): void {
    if (token !== runToken || stage !== 'camera') {
      busy = false;
      return;
    }
    if (!detector || !stream) {
      busy = false;
      return;
    }
    if (!video.videoWidth || !video.videoHeight) {
      busy = false;
      resumeCamera(token);
      return;
    }
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      busy = false;
      stopCameraMedia();
      showError('浏览器无法创建分析画布', '请改用较新的浏览器，或选择一张本地掌纹图片。');
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let snap: HandSnapshot | null;
    try {
      snap = detector.detect(canvas, performance.now());
    } catch {
      snap = preLandmarks.length ? { landmarks: preLandmarks, handedness: preHandedness } : null;
    }
    if (!snap) {
      busy = false;
      setCamStatus('定格时没有看到手掌，请将掌心放入取景框后保持不动。', 'warn');
      resumeCamera(token, true);
      return;
    }
    const analysis = analyzePalmFrame(frame, snap.landmarks, snap.handedness);
    if (analysis.ok) {
      stopCameraMedia();
      renderResult(analysis);
      showStage('result');
      sTap();
      return;
    }
    busy = false;
    if (analysis.code === 'NO_HAND' || analysis.code === 'PALM_BACK' || analysis.code === 'PALM_INCOMPLETE' || analysis.code === 'PALM_TOO_SMALL' || analysis.code === 'PALM_TOO_CLOSE') {
      setCamStatus(analysis.message, 'warn');
      resumeCamera(token, true);
      return;
    }
    setCamStatus(analysis.message, 'warn');
    resumeCamera(token, true);
  }

  async function handleFile(file: File): Promise<void> {
    const token = ++runToken;
    stopCameraMedia();
    clearResultVisuals();
    fileInput.value = '';
    if (!file.type.startsWith('image/')) {
      showError('这不是可读取的图片', '请选择 JPG、PNG 或 WebP 格式的掌纹图片。');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showError('图片文件过大', '请选择 15MB 以内的掌纹图片；大图可先压缩后再试。');
      return;
    }
    showStage('processing');
    setProcessMessage('正在解码图片并准备本地视觉模型…');
    const ready = await ensureDetector(token);
    if (!ready || token !== runToken) return;

    const url = URL.createObjectURL(file);
    let canvas: HTMLCanvasElement;
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      if (token !== runToken) return;
      const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('canvas unavailable');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    } catch {
      if (token === runToken) {
        showError('这张图片无法解码', '请换一张 JPG、PNG 或 WebP 格式、能够正常打开的掌纹图片。');
      }
      return;
    } finally {
      URL.revokeObjectURL(url);
    }
    if (token !== runToken) return;
    let snap: HandSnapshot | null;
    try {
      snap = ready.detect(canvas, performance.now());
    } catch {
      if (token === runToken) {
        showError('本地视觉模型运行时出错', '请重试，或刷新页面后再选择图片。');
      }
      return;
    }
    if (!snap) {
      if (token === runToken) {
        showError('没有从图片中看到手掌', '请换一张掌心清晰、朝向镜头、手掌完整入框且光线均匀的图片。');
      }
      return;
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      showError('浏览器无法读取图片像素', '请更换浏览器或换一张体积较小的图片。');
      return;
    }
    const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const analysis = analyzePalmFrame(frame, snap.landmarks, snap.handedness);
    if (!analysis.ok) {
      if (token === runToken) rejectFileAnalysis(analysis);
      return;
    }
    if (token !== runToken) return;
    renderResult(analysis);
    showStage('result');
  }

  function rejectFileAnalysis(reject: PalmReject): void {
    showError('这张掌纹还不够清楚', `${reject.message} 也可以换一张光线均匀、掌心完整入框的图片。`);
  }

  // ---- 事件绑定 ----
  closeBtn.addEventListener('click', () => { sTap(); close(); });
  backdrop.addEventListener('click', () => close());
  startBtn.addEventListener('click', () => { sTap(); void startCamera(); });
  (introStage.querySelector('.palm-pick') as HTMLButtonElement).addEventListener('click', () => fileInput.click());
  (camStage.querySelector('.palm-pick') as HTMLButtonElement).addEventListener('click', () => fileInput.click());
  (resultStage.querySelector('.palm-pick') as HTMLButtonElement).addEventListener('click', () => fileInput.click());
  (errorStage.querySelector('.palm-pick') as HTMLButtonElement).addEventListener('click', () => fileInput.click());
  (camStage.querySelector('.palm-cancel') as HTMLButtonElement).addEventListener('click', () => {
    runToken += 1;
    stopCameraMedia();
    showStage('intro');
  });
  (resultStage.querySelector('.palm-again') as HTMLButtonElement).addEventListener('click', () => { sTap(); void startCamera(); });
  (resultStage.querySelector('.palm-done') as HTMLButtonElement).addEventListener('click', () => { sTap(); close(); });
  (errorStage.querySelector('.palm-retry-camera') as HTMLButtonElement).addEventListener('click', () => { sTap(); void startCamera(); });
  (errorStage.querySelector('.palm-error-close') as HTMLButtonElement).addEventListener('click', () => { sTap(); close(); });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) void handleFile(file);
  });

  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([type="file"]):not([disabled])'),
    ).filter((el) => !el.hidden && el.getClientRects().length > 0);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  window.addEventListener('pagehide', () => {
    runToken += 1;
    stopCameraMedia();
  });

  return { el: modal, open, close };
}
