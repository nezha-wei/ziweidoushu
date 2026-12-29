/**
 * 掌纹看象端到端实测（node scripts/palm-uitest.mjs）。
 * 需先 npm run build 并启动 npm run preview。使用真实 Edge、真实本地模型与真实静态 WASM；
 * 摄像头通过 MediaStream 注入的掌纹/无手视频流验证，不依赖物理摄像头。
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE_URL = process.env.TEST_URL || 'http://127.0.0.1:4173/';
const ORIGIN = new URL(BASE_URL).origin;
const SHOTS = path.resolve('shots');
fs.mkdirSync(SHOTS, { recursive: true });
const PALM_FIXTURE = path.resolve('scripts/fixtures/palm-cc0.jpg');
const BLUR_FIXTURE = path.resolve('scripts/fixtures/palm-blur.jpg');
const NO_HAND_FIXTURE = path.resolve('public/posters/card.png');
const PALM_DATA_URL = 'data:image/jpeg;base64,' + fs.readFileSync(PALM_FIXTURE).toString('base64');

const results = [];
let fail = 0;
const errors = [];
function ok(name, cond, extra = '') {
  results.push(`${cond ? 'PASS' : 'FAIL'} | ${name}${extra ? ' | ' + extra : ''}`);
  if (!cond) { fail += 1; process.exitCode = 1; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--enable-webgl'],
});

async function makePage(label, viewport, cameraMode = 'none') {
  const context = await browser.createIncognitoBrowserContext();
  const page = await context.newPage();
  await page.setViewport({
    width: viewport.width, height: viewport.height,
    isMobile: !!viewport.mobile, hasTouch: !!viewport.mobile, deviceScaleFactor: 1,
  });
  page._label = label;
  page._requests = [];
  page._badResponses = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`[${label}] console: ${msg.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
  page.on('request', (req) => page._requests.push({ url: req.url(), method: req.method(), type: req.resourceType() }));
  page.on('response', (res) => { if (res.status() >= 400) page._badResponses.push(`${res.status()} ${res.url()}`); });
  await page.evaluateOnNewDocument((mode, dataUrl) => {
    window.__gumCalls = 0;
    window.__tracks = [];
    window.__videoDraws = 0;
    window.__fakeTimer = 0;
    if (mode === 'unavailable') {
      try {
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, get: () => undefined });
      } catch { /* 由页面能力分支兜底 */ }
      return;
    }
    const md = navigator.mediaDevices;
    if (!md) return;
    md.getUserMedia = async () => {
      window.__gumCalls += 1;
      if (mode === 'deny') throw new DOMException('Permission denied', 'NotAllowedError');
      const c = document.createElement('canvas');
      c.width = 960; c.height = 720;
      const ctx = c.getContext('2d');
      let img = null;
      if (mode === 'palm') {
        img = new Image();
        img.src = dataUrl;
        await img.decode();
      }
      const draw = () => {
        if (mode === 'palm' && img) {
          ctx.fillStyle = '#d9d0c2';
          ctx.fillRect(0, 0, 960, 720);
          const s = Math.min(960 / img.width, 720 / img.height) * 0.92;
          const w = img.width * s;
          const h = img.height * s;
          ctx.drawImage(img, (960 - w) / 2, (720 - h) / 2, w, h);
        } else {
          const g = ctx.createLinearGradient(0, 0, 960, 720);
          g.addColorStop(0, '#302e2a');
          g.addColorStop(1, '#5a554c');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 960, 720);
          ctx.fillStyle = 'rgba(247, 241, 227, 0.12)';
          ctx.fillRect(220, 170, 520, 380);
        }
        window.__videoDraws += 1;
      };
      draw();
      const stream = c.captureStream(15);
      const track = stream.getVideoTracks()[0];
      window.__tracks.push(track);
      const timer = setInterval(draw, 70);
      window.__fakeTimer = timer;
      track.addEventListener('ended', () => clearInterval(timer));
      return stream;
    };
  }, cameraMode, PALM_DATA_URL);
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.hero-cvlab', { timeout: 30000 });
  return { context, page };
}

async function openPalm(page) {
  await page.click('.hero-cvlab');
  await page.waitForSelector('#cvlab-modal:not([hidden])', { timeout: 5000 });
  await page.click('.cvlab-card-palm');
  await page.waitForSelector('#palm-modal:not([hidden])', { timeout: 5000 });
  await sleep(120);
}
async function waitStage(page, name, timeout = 30000) {
  await page.waitForFunction((stageName) => {
    const el = document.querySelector(`.palm-stage[data-stage="${stageName}"]`);
    return !!el && !el.hidden;
  }, { timeout }, name);
}
async function readState(page) {
  return page.evaluate(() => {
    const active = Array.from(document.querySelectorAll('.palm-stage')).find((e) => !e.hidden);
    const dialog = document.querySelector('.palm-dialog');
    const body = document.querySelector('.palm-body');
    const modal = document.querySelector('#palm-modal');
    const r = dialog.getBoundingClientRect();
    return {
      activeStage: active ? active.dataset.stage : null,
      modalHidden: modal.hidden,
      modalOpenClass: modal.classList.contains('open'),
      bodyLocked: document.body.classList.contains('palm-open'),
      title: document.querySelector('.palm-reading-title').textContent,
      symbol: document.querySelector('.palm-symbol').textContent,
      trigramName: document.querySelector('.palm-trigram-name').textContent,
      tags: Array.from(document.querySelectorAll('.palm-tag')).map((e) => e.textContent),
      summary: document.querySelector('.palm-summary').textContent,
      basis: document.querySelector('.palm-basis').textContent,
      why: document.querySelector('.palm-why-line').textContent,
      metrics: Array.from(document.querySelectorAll('.palm-metrics > div')).map((e) => e.innerText.replace(/\n/g, ' ')),
      errTitle: document.querySelector('.palm-error-title').textContent,
      errMsg: document.querySelector('.palm-error-msg').textContent,
      camStatus: document.querySelector('.palm-cam-status').textContent,
      camTone: document.querySelector('.palm-cam-status').dataset.tone,
      activeText: active ? active.innerText.replace(/\s+/g, ' ').trim() : '',
      modalRect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
      innerWidth: innerWidth, innerHeight: innerHeight,
      overflow: {
        bodySW: body.scrollWidth, bodyCW: body.clientWidth,
        activeSW: active ? active.scrollWidth : 0, activeCW: active ? active.clientWidth : 0,
        docSW: document.documentElement.scrollWidth,
      },
      focused: document.activeElement ? document.activeElement.className : '',
    };
  });
}

async function canvasPixels(page, selector) {
  return page.$eval(selector, (c) => {
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let nonzero = 0;
    let hash = 0;
    const colors = new Set();
    for (let i = 0; i < d.length; i += 16) {
      if (d[i + 3] > 0) nonzero += 1;
      if (colors.size < 50) colors.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
      hash = (hash * 33 + d[i] + d[i + 1] + d[i + 2] + d[i + 3]) >>> 0;
    }
    return { width: c.width, height: c.height, nonzero, hash, colors: colors.size };
  });
}

function actionRequests(page, mark) {
  return page._requests.slice(mark).filter((r) => !r.url.startsWith('data:') && !r.url.startsWith('blob:'));
}
function requestsAreLocalStatic(reqs) {
  return reqs.every((r) => {
    try {
      const u = new URL(r.url);
      return r.method === 'GET' && u.origin === ORIGIN && /\/palm\/(wasm|models)\//.test(u.pathname)
        || (r.method === 'GET' && u.origin === ORIGIN && /\/assets\/vision_bundle-/.test(u.pathname));
    } catch { return false; }
  });
}
async function storageSnapshot(page) {
  return page.evaluate(() => ({
    history: localStorage.getItem('ziwei.orbit.history.v1'),
    keys: Object.keys(localStorage).sort(),
    session: sessionStorage.length,
  }));
}

// ---------- 1. 桌面：入口、隐私说明、懒加载、ESC、选图、CV 解释、无持久化 ----------
{
  const { context, page } = await makePage('palm-file-desktop', { width: 1440, height: 900 }, 'palm');
  await openPalm(page);
  const entry = await page.evaluate(() => ({
    buttons: Array.from(document.querySelectorAll('.hero-actions .btn')).map((e) => e.textContent),
    gumCalls: window.__gumCalls,
    stage: Array.from(document.querySelectorAll('.palm-stage')).find((e) => !e.hidden)?.dataset.stage,
    steps: document.querySelectorAll('.palm-pipeline-mini li').length,
    consent: document.querySelector('.palm-consent')?.textContent || '',
    modalOpen: !document.querySelector('#palm-modal').hidden,
    focus: document.activeElement?.className || '',
  }));
  ok('入口·首屏第三入口为 CV 实验室，经入口卡片打开掌纹看象', entry.buttons.length === 3 && entry.buttons[2].includes('CV 实验室'));
  ok('入口·面板打开后停在说明阶段', entry.modalOpen && entry.stage === 'intro');
  ok('隐私·须主动点击，打开面板尚未调用摄像头', entry.gumCalls === 0 && entry.steps === 3 && entry.consent.includes('不上传、不保存'));
  ok('无障碍·打开时焦点落在关闭按钮', entry.focus.includes('palm-close'));
  const markOpen = page._requests.length;
  await sleep(250);
  ok('懒加载·未点击前不请求视觉模型与 WASM', !actionRequests(page, markOpen).some((r) => /\/palm\/|vision_bundle-/.test(r.url)));
  await page.keyboard.press('Escape');
  await sleep(120);
  const closed1 = await readState(page);
  ok('弹层·ESC 关闭并恢复焦点与滚动', closed1.modalHidden && !closed1.bodyLocked && closed1.focused.includes('hero-cvlab'));

  await openPalm(page);
  const beforeStorage = await storageSnapshot(page);
  const mark = page._requests.length;
  const file = await page.$('.palm-file');
  await file.uploadFile(PALM_FIXTURE);
  await waitStage(page, 'result');
  const st = await readState(page);
  const roi = await canvasPixels(page, '.palm-roi-canvas');
  const norm = await canvasPixels(page, '.palm-norm-canvas');
  const enh = await canvasPixels(page, '.palm-enh-canvas');
  const mask = await canvasPixels(page, '.palm-mask-canvas');
  ok('结果·本地掌图映射为坤象 · 厚载', st.title === '坤象 · 厚载' && st.symbol === '☷' && st.trigramName.includes('坤'));
  ok('结果·三个唯一关键词', st.tags.length === 3 && new Set(st.tags).size === 3, st.tags.join('/'));
  ok('结果·白话摘要与规则依据齐全', st.summary.length > 25 && st.basis.includes('掌形偏修长（阴）') && st.basis.includes('规则 palm-v1') && st.why.includes('不是科学预测'));
  ok('CV过程·四张流水线图各自真实绘制且互不相同',
    roi.width === 224 && norm.width === 224 && enh.width === 224 && mask.width === 224
    && roi.nonzero > 100 && norm.nonzero > 100 && enh.nonzero > 100 && mask.nonzero > 100
    && new Set([roi.hash, norm.hash, enh.hash, mask.hash]).size === 4,
    `${roi.colors}/${norm.colors}/${enh.colors}/${mask.colors}`);
  ok('CV过程·光照归一图为灰度（R=G=B）', norm.colors >= 4 && await page.$eval('.palm-norm-canvas', (c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 64) if (d[i] !== d[i + 1] || d[i + 1] !== d[i + 2]) return false;
    return true;
  }));
  ok('CV过程·过阈掩膜只含三种色块（边框外/过阈/未过阈）', mask.colors === 3, `colors=${mask.colors}`);
  ok('CV过程·九项指标齐全（三爻+三门限+三实测）', st.metrics.length === 9, st.metrics.join(' | '));
  ok('CV过程·三爻指标带实测值与阈值刻度', st.metrics[0].includes('0.613') && st.metrics[0].includes('修长') && st.metrics[0].includes('阈值 0.66') && st.metrics[1].includes('0.012') && st.metrics[1].includes('细浅') && st.metrics[1].includes('阈值 0.024') && st.metrics[2].includes('0.011') && st.metrics[2].includes('疏朗') && st.metrics[2].includes('阈值 0.06'));
  const scale = await page.evaluate(() => Array.from(document.querySelectorAll('.palm-metrics-scale .palm-metric-row')).map((row) => {
    const mark = row.querySelector('.palm-scale-mark');
    const thr = row.querySelector('.palm-scale-thr');
    return {
      left: mark.style.left, side: mark.dataset.side,
      thrLeft: thr.style.left,
      markX: mark.getBoundingClientRect().left, thrX: thr.getBoundingClientRect().left,
    };
  }));
  ok('CV过程·阈值刻度位于轨道中点且实测点按阴阳分侧',
    scale.length === 3 && scale.every((s) => s.thrLeft === '50%')
    && scale.every((s) => s.side === 'yin' && parseFloat(s.left) < 50 && s.markX < s.thrX),
    JSON.stringify(scale.map((s) => `${s.left}/${s.side}`)));
  ok('CV过程·质量门限与几何实测取真实计算值',
    st.metrics[3].includes('门限 45–232') && st.metrics[4].includes('需 ≥ 14') && st.metrics[5].includes('需 ≥ 3.5')
    && st.metrics[6].startsWith('手部关键点 21') && /置信 0\.\d\d · \|o\| 0\.\d\d/.test(st.metrics[7])
    && /过阈像素 \d+ \/ 33856 中心像素 = 0\.\d{3}/.test(st.metrics[8]), st.metrics.slice(3).join(' | '));
  const afterStorage = await storageSnapshot(page);
  ok('隐私·掌纹分析不写入 localStorage/sessionStorage', JSON.stringify(beforeStorage) === JSON.stringify(afterStorage) && beforeStorage.history === null);
  const reqs = actionRequests(page, mark);
  ok('隐私·本地分析只 GET 本站视觉静态资源，无上传请求', reqs.some((r) => /vision_bundle-/.test(r.url)) && reqs.some((r) => /hand_landmarker\.task/.test(r.url)) && reqs.every((r) => {
    try {
      const u = new URL(r.url);
      return r.method === 'GET' && u.origin === ORIGIN && (/\/palm\/(wasm|models)\//.test(u.pathname) || /\/assets\/vision_bundle-/.test(u.pathname));
    } catch { return false; }
  }), `${reqs.length} reqs`);
  ok('结果·桌面无水平溢出', st.overflow.bodySW <= st.overflow.bodyCW + 1 && st.overflow.activeSW <= st.overflow.activeCW + 1);
  await page.screenshot({ path: path.join(SHOTS, 'palm-result-desktop.png') });
  await page.click('.palm-done');
  await sleep(150);
  const cleared = await page.evaluate(() => {
    const blank = (sel) => Array.from(document.querySelector(sel).getContext('2d').getImageData(0, 0, 4, 4).data).every((v) => v === 0);
    return {
      modalHidden: document.querySelector('#palm-modal').hidden,
      roi: blank('.palm-roi-canvas'),
      norm: blank('.palm-norm-canvas'),
      enh: blank('.palm-enh-canvas'),
      mask: blank('.palm-mask-canvas'),
      palmOpen: document.body.classList.contains('palm-open'),
    };
  });
  ok('关闭·释放四张派生图像并解锁页面', cleared.modalHidden && cleared.roi && cleared.norm && cleared.enh && cleared.mask && !cleared.palmOpen);
  ok('资源·分析过程无 4xx/5xx', page._badResponses.length === 0, page._badResponses.join('; '));
  await context.close();
}

// ---------- 2. 桌面：无手图片、模糊图片、错误态与再次选图 ----------
{
  const { context, page } = await makePage('palm-reject', { width: 1440, height: 900 }, 'none');
  await openPalm(page);
  const input = await page.$('.palm-file');
  await input.uploadFile(NO_HAND_FIXTURE);
  await waitStage(page, 'error');
  let st = await readState(page);
  ok('拒绝·非手掌图片不出结果', st.errTitle === '没有从图片中看到手掌' && st.errMsg.includes('掌心清晰') && st.activeStage === 'error');
  await input.uploadFile(BLUR_FIXTURE);
  await waitStage(page, 'processing');
  await waitStage(page, 'error');
  st = await readState(page);
  ok('拒绝·模糊掌图被质量门槛拦截', st.errTitle === '这张掌纹还不够清楚' && st.errMsg.includes('掌纹不够清晰'));
  ok('错误态·提供摄像头、图片与关闭出口', await page.$$eval('.palm-error-actions .btn', (els) => els.length === 3));
  await page.click('.palm-error-close');
  await sleep(120);
  ok('错误态·可关闭回到原页面', (await readState(page)).modalHidden);
  await context.close();
}

// ---------- 3. 摄像头：无手取景、实时状态、关闭即释放轨道 ----------
{
  const { context, page } = await makePage('palm-camera-none', { width: 1440, height: 900 }, 'none');
  await openPalm(page);
  ok('摄像头·未点击开启前零调用', await page.evaluate(() => window.__gumCalls === 0));
  await page.click('.palm-start');
  await waitStage(page, 'camera');
  await page.waitForFunction(() => window.__gumCalls === 1 && window.__tracks[0] && window.__tracks[0].readyState === 'live', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('.palm-cam-status').textContent.includes('没有看到手掌'), { timeout: 30000 });
  const cam = await page.evaluate(() => ({
    tracks: window.__tracks.map((t) => t.readyState),
    draws: window.__videoDraws,
    status: document.querySelector('.palm-cam-status').textContent,
    tone: document.querySelector('.palm-cam-status').dataset.tone,
    videoSrc: document.querySelector('.palm-video').srcObject === null ? 'null' : 'set',
    mediaGood: document.querySelector('.palm-media').classList.contains('is-good'),
    readout: Array.from(document.querySelectorAll('.palm-cam-readout [data-live]')).map((e) => e.textContent),
    progress: {
      text: document.querySelector('.palm-cam-progress-text').textContent,
      on: document.querySelectorAll('.palm-cam-dots i[data-on="1"]').length,
      max: document.querySelector('.palm-cam-progress').getAttribute('aria-valuemax'),
    },
    stage: Array.from(document.querySelectorAll('.palm-stage')).find((e) => !e.hidden)?.dataset.stage,
  }));
  ok('摄像头·开启后进入取景并持续收到视频帧', cam.stage === 'camera' && cam.videoSrc === 'set' && cam.draws > 3 && cam.tracks[0] === 'live');
  ok('摄像头·无手画面给出引导且不生成结果', cam.status.includes('没有看到手掌') && cam.tone !== 'good' && !cam.mediaGood);
  ok('取景·无手时实时几何量留空且稳定帧归零',
    cam.readout.length === 4 && cam.readout.every((v) => v === '—') && cam.progress.text === '稳定帧 0/3' && cam.progress.on === 0 && cam.progress.max === '3',
    `${JSON.stringify(cam.readout)} ${JSON.stringify(cam.progress)}`);
  await page.keyboard.press('Escape');
  await sleep(200);
  const afterClose = await page.evaluate(() => ({
    hidden: document.querySelector('#palm-modal').hidden,
    trackStates: window.__tracks.map((t) => t.readyState),
    videoSrc: document.querySelector('.palm-video').srcObject === null ? 'null' : 'set',
    locked: document.body.classList.contains('palm-open'),
  }));
  ok('摄像头·关闭后轨道全部停止并清除视频源', afterClose.hidden && afterClose.trackStates.every((s) => s === 'ended') && afterClose.videoSrc === 'null' && !afterClose.locked);
  await context.close();
}

// ---------- 4. 摄像头：掌纹视频流 → 自动定格 → 结果 → 再拍一次 ----------
{
  const { context, page } = await makePage('palm-camera-success', { width: 1440, height: 900 }, 'palm');
  await openPalm(page);
  const mark = page._requests.length;
  await page.evaluate(() => {
    window.__camProbe = { dots: 0, points: '', hand: '', orient: '', ink: 0 };
    const timer = setInterval(() => {
      const p = window.__camProbe;
      const on = document.querySelectorAll('.palm-cam-dots i[data-on="1"]').length;
      if (on > p.dots) p.dots = on;
      const pts = document.querySelector('[data-live="points"]');
      if (pts && pts.textContent && pts.textContent !== '—') p.points = pts.textContent;
      const hand = document.querySelector('[data-live="hand"]');
      if (hand && hand.textContent && hand.textContent !== '—') p.hand = hand.textContent;
      const orient = document.querySelector('[data-live="orient"]');
      if (orient && orient.textContent && orient.textContent !== '—') p.orient = orient.textContent;
      const c = document.querySelector('.palm-overlay');
      if (c.width && c.height) {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let ink = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] > 40 && d[i] < 70 && d[i + 1] < 70 && d[i + 2] < 80) ink += 1;
        }
        if (ink > p.ink) p.ink = ink;
      }
    }, 45);
    window.__camProbeStop = () => clearInterval(timer);
  });
  await page.click('.palm-start');
  await waitStage(page, 'result', 40000);
  let st = await readState(page);
  const probe = await page.evaluate(() => { const p = window.__camProbe; window.__camProbeStop(); return p; });
  const camResult = await page.evaluate(() => ({
    gumCalls: window.__gumCalls,
    trackStates: window.__tracks.map((t) => t.readyState),
    videoSrc: document.querySelector('.palm-video').srcObject === null ? 'null' : 'set',
    modalOpen: !document.querySelector('#palm-modal').hidden,
  }));
  ok('摄像头·掌纹流自动定格得到掌象', st.activeStage === 'result' && st.title === '坤象 · 厚载' && camResult.modalOpen);
  ok('摄像头·结果生成后立即停轨释放画面', camResult.gumCalls === 1 && camResult.trackStates.every((s) => s === 'ended') && camResult.videoSrc === 'null');
  ok('取景·稳定帧进度随检测点亮', probe.dots >= 1 && probe.dots <= 3, `dots=${probe.dots}`);
  ok('取景·实时几何量来自实测关键点（21 点 + 左右手 + 朝向）',
    probe.points === '21' && /^[左右] 0\.\d\d$/.test(probe.hand) && /^0\.\d\d$/.test(probe.orient),
    JSON.stringify(probe));
  ok('取景·ROI 采样框与掌轴以墨色绘制在叠加层', probe.ink > 30, `ink=${probe.ink}`);
  const camReqs = actionRequests(page, mark);
  ok('摄像头·画面不离开浏览器，仅加载本机模型资源', camReqs.every((r) => {
    try {
      const u = new URL(r.url);
      return r.method === 'GET' && u.origin === ORIGIN && (/\/palm\/(wasm|models)\//.test(u.pathname) || /\/assets\/vision_bundle-/.test(u.pathname));
    } catch { return false; }
  }));
  await page.click('.palm-again');
  await waitStage(page, 'camera');
  await page.waitForFunction(() => window.__gumCalls === 2, { timeout: 10000 });
  await waitStage(page, 'result', 40000);
  const retake = await page.evaluate(() => ({
    gumCalls: window.__gumCalls,
    trackStates: window.__tracks.map((t) => t.readyState),
    title: document.querySelector('.palm-reading-title').textContent,
  }));
  ok('摄像头·再拍一次重新取流并再次出结果', retake.gumCalls === 2 && retake.title === '坤象 · 厚载' && retake.trackStates.every((s) => s === 'ended'));
  await page.click('.palm-done');
  await sleep(100);
  ok('摄像头·结果关闭后回到页面', (await readState(page)).modalHidden);
  await context.close();
}

// ---------- 5. 摄像头权限拒绝 / 不支持 ----------
{
  const { context, page } = await makePage('palm-camera-deny', { width: 1440, height: 900 }, 'deny');
  await openPalm(page);
  const mark = page._requests.length;
  await page.click('.palm-start');
  await waitStage(page, 'error');
  const st = await readState(page);
  ok('摄像头·拒绝授权时给出明确恢复说明', st.errTitle === '摄像头未获得授权' && st.errMsg.includes('允许使用摄像头') && st.errTitle.includes('授权'));
  ok('摄像头·未授权不加载模型也不上传', await page.evaluate(() => window.__gumCalls === 1 && window.__tracks.length === 0) && actionRequests(page, mark).length === 0);
  await page.click('.palm-error-close');
  await sleep(100);
  ok('摄像头·拒绝后可关闭', (await readState(page)).modalHidden);
  await context.close();
}
{
  const { context, page } = await makePage('palm-camera-none-api', { width: 1440, height: 900 }, 'unavailable');
  await openPalm(page);
  await page.click('.palm-start');
  await waitStage(page, 'error');
  const st = await readState(page);
  ok('摄像头·无 API 环境降级为明确错误与选图出口', st.errTitle === '没有找到可用摄像头' && st.errMsg.includes('不支持调用摄像头'));
  await context.close();
}

// ---------- 6. 移动端：取景、结果、320px 窄屏无溢出 ----------
{
  const { context, page } = await makePage('palm-mobile', { width: 390, height: 844, mobile: true }, 'none');
  await openPalm(page);
  let st = await readState(page);
  ok('移动·全屏面板贴合视口', Math.abs(st.modalRect.width - 390) <= 1 && Math.abs(st.modalRect.height - 844) <= 1 && st.modalRect.left <= 1 && st.modalRect.top <= 1);
  ok('移动·说明页无横向溢出且双入口完整', st.overflow.bodySW <= st.overflow.bodyCW + 1 && await page.$$eval('.palm-intro-actions .btn', (els) => els.length === 2 && els.every((el) => el.getBoundingClientRect().right <= innerWidth + 1)));
  await page.click('.palm-start');
  await waitStage(page, 'camera');
  await page.waitForFunction(() => window.__tracks[0] && window.__tracks[0].readyState === 'live', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('.palm-cam-status').textContent.includes('没有看到手掌'), { timeout: 30000 });
  st = await readState(page);
  const media = await page.$eval('.palm-media', (el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, right: r.right, ratio: r.width / r.height }; });
  ok('移动·取景画面适配且无水平溢出', st.overflow.bodySW <= st.overflow.bodyCW + 1 && media.right <= 390 + 1 && Math.abs(media.ratio - 4 / 3) < 0.03, `${Math.round(media.w)}×${Math.round(media.h)}`);
  await page.screenshot({ path: path.join(SHOTS, 'palm-camera-mobile.png') });
  await page.keyboard.press('Escape');
  await sleep(150);
  await openPalm(page);
  const input = await page.$('.palm-file');
  await input.uploadFile(PALM_FIXTURE);
  await waitStage(page, 'result');
  st = await readState(page);
  const resultOverflow = await page.evaluate(() => {
    const stage = document.querySelector('.palm-stage[data-stage="result"]');
    const body = document.querySelector('.palm-body');
    const bad = [];
    for (const el of stage.querySelectorAll('.btn, .palm-tag, canvas, .palm-trigram, .palm-reading-title, .palm-metrics > div')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.left < -1 || r.right > innerWidth + 1)) bad.push(`${el.className}:${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    return { stageSW: stage.scrollWidth, stageCW: stage.clientWidth, bodySW: body.scrollWidth, bodyCW: body.clientWidth, bad };
  });
  ok('移动·掌象结果与 CV 面板适配 390px 无越界', resultOverflow.stageSW <= resultOverflow.stageCW + 1 && resultOverflow.bodySW <= resultOverflow.bodyCW + 1 && resultOverflow.bad.length === 0, resultOverflow.bad.join(';'));
  const roiM = await canvasPixels(page, '.palm-roi-canvas');
  const normM = await canvasPixels(page, '.palm-norm-canvas');
  const enhM = await canvasPixels(page, '.palm-enh-canvas');
  const maskM = await canvasPixels(page, '.palm-mask-canvas');
  ok('移动·CV 四张流水线图仍真实绘制且互不相同',
    [roiM, normM, enhM, maskM].every((c) => c.nonzero > 100) && new Set([roiM.hash, normM.hash, enhM.hash, maskM.hash]).size === 4);
  const metricsFit = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('.palm-metrics > div'));
    const bad = rows.filter((r) => r.getBoundingClientRect().right > innerWidth + 1).map((r) => r.innerText.split('\n')[0]);
    return { rows: rows.length, bad };
  });
  ok('移动·九项指标行在 390px 内不越界', metricsFit.rows === 9 && metricsFit.bad.length === 0, metricsFit.bad.join(','));
  await page.screenshot({ path: path.join(SHOTS, 'palm-result-mobile.png') });

  await page.setViewport({ width: 320, height: 720, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await sleep(250);
  const narrow = await page.evaluate(() => {
    const stage = document.querySelector('.palm-stage[data-stage="result"]');
    const body = document.querySelector('.palm-body');
    const bad = [];
    for (const el of stage.querySelectorAll('.btn, .palm-tag, canvas, .palm-trigram, .palm-reading-title, .palm-metrics > div')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.left < -1 || r.right > innerWidth + 1)) bad.push(`${el.className}:${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    return {
      innerWidth, docSW: document.documentElement.scrollWidth,
      stageSW: stage.scrollWidth, stageCW: stage.clientWidth,
      bodySW: body.scrollWidth, bodyCW: body.clientWidth, bad,
    };
  });
  ok('移动·320px 窄屏结果无溢出/无越界元素', narrow.docSW <= 321 && narrow.bodySW <= narrow.bodyCW + 1 && narrow.stageSW <= narrow.stageCW + 1 && narrow.bad.length === 0, narrow.bad.join('; '));
  await page.screenshot({ path: path.join(SHOTS, 'palm-result-320.png') });
  await page.click('.palm-done');
  await sleep(120);
  ok('移动·关闭后恢复页面滚动', !(await readState(page)).bodyLocked);
  ok('移动·全程资源无 4xx/5xx', page._badResponses.length === 0, page._badResponses.join('; '));
  await context.close();
}

await browser.close();

// ---------- 7. 原生 getUserMedia 路径：浏览器内置假摄像头（不注入脚本） ----------
{
  const camBrowser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: [
      '--no-sandbox', '--disable-dev-shm-usage', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--enable-webgl',
    ],
  });
  const context = await camBrowser.createIncognitoBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`[palm-real-camera] console: ${msg.text()}`); });
  page.on('pageerror', (e) => errors.push(`[palm-real-camera] pageerror: ${e.message}`));
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.hero-cvlab', { timeout: 30000 });
  await openPalm(page);
  await page.click('.palm-start');
  await waitStage(page, 'camera');
  // headless 下假摄像头要持续合成才出帧，单次截图有时停在 2×2，故边泵边等
  let camFrames = 'no-video';
  for (let i = 0; i < 10; i++) {
    await page.screenshot({ path: path.join(SHOTS, `_fakecam-pump-${i}.png`) });
    await sleep(1500);
    camFrames = await page.evaluate(() => {
      const v = document.querySelector('.palm-video');
      return v ? `${v.videoWidth}×${v.videoHeight}/rs${v.readyState}` : 'no-video';
    });
    if (/^([3-9]\d\d|\d{4,})×/.test(camFrames)) break;
  }
  await page.waitForFunction(() => {
    const v = document.querySelector('.palm-video');
    return !!v && !!v.srcObject && v.videoWidth >= 320 && v.readyState >= 2;
  }, { timeout: 5000 }).catch(() => {});
  // 出帧早于轨道状态从 muted 切到 live，读数前再等一次，避免断言拿到过渡态
  await page.waitForFunction(() => {
    const v = document.querySelector('.palm-video');
    return !!v && !!v.srcObject && v.srcObject.getVideoTracks().every((t) => t.readyState === 'live');
  }, { timeout: 10000 }).catch(() => {});
  const dims = await page.evaluate(() => {
    const v = document.querySelector('.palm-video');
    const tracks = v.srcObject.getVideoTracks();
    window.__realTrack = tracks[0];
    return { w: v.videoWidth, h: v.videoHeight, states: tracks.map((t) => t.readyState) };
  });
  ok('原生API·浏览器假设备成功取流', dims.w === 960 && dims.h === 720 && dims.states.length === 1 && dims.states[0] === 'live', `${dims.w}×${dims.h} tracks=${JSON.stringify(dims.states)} 泵后=${camFrames}`);
  await page.waitForFunction(() => document.querySelector('.palm-cam-status').textContent.includes('没有看到手掌'), { timeout: 30000 });
  const liveStage = await readState(page);
  ok('原生API·非手掌测试源只提示引导不误出结果', liveStage.activeStage === 'camera' && liveStage.errTitle === '');
  await page.keyboard.press('Escape');
  await sleep(200);
  const stopped = await page.evaluate(() => ({
    state: window.__realTrack ? window.__realTrack.readyState : 'missing',
    src: document.querySelector('.palm-video').srcObject === null ? 'null' : 'set',
    hidden: document.querySelector('#palm-modal').hidden,
  }));
  ok('原生API·关闭后摄像头轨道真正停止', stopped.hidden && stopped.state === 'ended' && stopped.src === 'null');
  await camBrowser.close();
}

console.log('\n========== 掌纹看象实测结果 ==========');
for (const line of results) console.log(line);
console.log(`\n通过 ${results.length - fail} 项，失败 ${fail} 项`);
console.log(`截图目录：${SHOTS}`);
console.log(`\n控制台错误：${errors.length ? '\n' + errors.join('\n') : '无'}`);
if (errors.length) fail += 1;
if (fail) process.exitCode = 1;
