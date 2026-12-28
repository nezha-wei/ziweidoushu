/**
 * CV 实验室 E2E：入口与 hub、8 个算子实验、本地图片、隐私与移动端（node scripts/cvlab-uitest.mjs）。
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE_URL = process.env.TEST_URL || 'http://127.0.0.1:4173/';
const ORIGIN = new URL(BASE_URL).origin;
const SHOTS = path.resolve('shots');
fs.mkdirSync(SHOTS, { recursive: true });
const FIXTURE = path.resolve('public/posters/compass.png');
const BAD_FILE = path.join(SHOTS, '_cvlab-not-image.txt');
fs.writeFileSync(BAD_FILE, 'not an image', 'utf8');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let fail = 0;
const errors = [];
function ok(name, cond, extra = '') {
  results.push(`${cond ? 'PASS' : 'FAIL'} | ${name}${extra ? ' | ' + extra : ''}`);
  if (!cond) fail++;
}

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist'],
});

async function makePage(label, viewport) {
  const context = await browser.createIncognitoBrowserContext();
  const page = await context.newPage();
  await page.setViewport(viewport);
  page._requests = [];
  page._bad = [];
  page.on('request', (r) => page._requests.push({ url: r.url(), method: r.method() }));
  page.on('response', (r) => { if (r.status() >= 400) page._bad.push(`${r.status()} ${r.url()}`); });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${label}] console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.hero-cvlab', { timeout: 30000 });
  return { context, page };
}

async function openHub(page) {
  await page.click('.hero-cvlab');
  await page.waitForSelector('#cvlab-modal:not([hidden])', { timeout: 5000 });
  await sleep(120);
}
async function openOps(page) {
  await openHub(page);
  await page.click('.cvlab-card-ops');
  await page.waitForSelector('.cvlab-workbench:not([hidden])', { timeout: 5000 });
  await page.waitForFunction(() => {
    const c = document.querySelector('.cvlab-output-canvas');
    return c && c.width > 10 && c.height > 10;
  }, { timeout: 15000 });
  await sleep(160);
}
async function canvasInfo(page, sel) {
  return page.$eval(sel, (c) => {
    const ctx = c.getContext('2d');
    if (!c.width || !c.height) return { w: c.width, h: c.height, nonzero: 0, hash: 0, colors: 0 };
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let nonzero = 0;
    let hash = 0;
    const colors = new Set();
    for (let i = 0; i < d.length; i += 16) {
      if (d[i + 3] > 0) nonzero++;
      if (colors.size < 40) colors.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
      hash = (hash * 33 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) >>> 0;
    }
    return { w: c.width, h: c.height, nonzero, hash, colors: colors.size };
  });
}
async function stats(page) {
  return page.evaluate(() => ({
    time: document.querySelector('[data-stat="time"]').textContent,
    param: document.querySelector('[data-stat="param"]').textContent,
    note: document.querySelector('[data-stat="note"]').textContent,
    source: document.querySelector('.cvlab-source-info').textContent,
    title: document.querySelector('.cvlab-lab-title').textContent,
    menuActive: document.querySelector('.cvlab-menu-btn.active')?.dataset.lab || '',
  }));
}
async function storageSnapshot(page) {
  return page.evaluate(() => ({
    keys: Object.keys(localStorage).sort(),
    history: localStorage.getItem('ziwei.orbit.history.v1'),
    session: sessionStorage.length,
  }));
}
async function clickLab(page, id) {
  await page.click(`.cvlab-menu-btn[data-lab="${id}"]`);
  await sleep(200);
  await page.waitForFunction(() => {
    const c = document.querySelector('.cvlab-output-canvas');
    return c && c.width > 10;
  }, { timeout: 10000 });
  await sleep(160);
}
async function setRangeByIndex(page, index, value) {
  await page.$$eval('.cvlab-range', (els, i, v) => {
    els[i].value = String(v);
    els[i].dispatchEvent(new Event('input', { bubbles: true }));
  }, index, value);
  await sleep(200);
}

// ---------- 1. 入口、hub、导航、海报、隐私 ----------
{
  const { context, page } = await makePage('cvlab-entry', { width: 1440, height: 900 });
  const before = await storageSnapshot(page);
  const entry = await page.evaluate(() => ({
    buttons: Array.from(document.querySelectorAll('.hero-actions .btn')).map((e) => e.textContent),
    navLab: !!document.querySelector('.nav-links [data-target="cvlab"]'),
    railLab: !!document.querySelector('.rail-link[data-target="cvlab"]'),
    poster: !!document.querySelector('.poster-card-wide[data-cvlab]'),
    posterImg: (() => { const i = document.querySelector('.poster-card-wide img'); return i ? i.getAttribute('src') : ''; })(),
  }));
  ok('入口·首屏第三入口为 CV 实验室', entry.buttons.length === 3 && entry.buttons[2].includes('CV 实验室'), entry.buttons.join(' / '));
  ok('入口·导航与竖轨含 CV 实验室分区', entry.navLab && entry.railLab);
  ok('入口·海报廊含第 07 张宽幅 CV 实验室卡', entry.poster && entry.posterImg === 'posters/cvlab.png');

  await openHub(page);
  const hub = await page.evaluate(() => ({
    title: document.querySelector('.cvlab-title')?.textContent || '',
    cards: document.querySelectorAll('.cvlab-card').length,
    mapItems: document.querySelectorAll('.cvlab-map li').length,
    hubVisible: !document.querySelector('.cvlab-hub').hidden,
    workHidden: document.querySelector('.cvlab-workbench').hidden,
    locked: document.body.classList.contains('cvlab-open'),
    focus: document.activeElement?.className || '',
  }));
  ok('hub·标题、双卡片、课程对照齐全', hub.title.includes('计算机视觉') && hub.cards === 2 && hub.mapItems === 3 && hub.hubVisible && hub.workHidden);
  ok('hub·打开后锁定页面滚动且焦点在关闭按钮', hub.locked && hub.focus.includes('cvlab-close'));
  ok('hub·打开面板尚未请求示例图或视觉模型',
    !page._requests.some((r) => /cvlab\/demo|hand_landmarker|vision_bundle|face_landmarker/.test(r.url)));
  await page.keyboard.press('Escape');
  await sleep(150);
  const closed = await page.evaluate(() => ({
    hidden: document.querySelector('#cvlab-modal').hidden,
    locked: document.body.classList.contains('cvlab-open'),
    focus: document.activeElement?.className || '',
  }));
  ok('hub·ESC 关闭、解锁滚动并恢复焦点', closed.hidden && !closed.locked && closed.focus.includes('hero-cvlab'));

  // 导航入口
  await page.click('.nav-links [data-target="cvlab"]');
  await page.waitForSelector('#cvlab-modal:not([hidden])', { timeout: 5000 });
  ok('入口·顶部导航可打开 CV 实验室', await page.evaluate(() => !document.querySelector('#cvlab-modal').hidden));
  await page.mouse.click(8, 8);
  await sleep(150);
  ok('hub·点击遮罩关闭', await page.evaluate(() => document.querySelector('#cvlab-modal').hidden));

  // 海报入口（先滚到海报）
  await page.evaluate(() => document.querySelector('.poster-card-wide').scrollIntoView({ behavior: 'instant', block: 'center' }));
  await sleep(200);
  await page.screenshot({ path: path.join(SHOTS, 'cvlab-poster.png') });
  await page.click('.poster-card-wide');
  await page.waitForSelector('#cvlab-modal:not([hidden])', { timeout: 5000 });
  ok('入口·海报廊宽幅卡可打开 CV 实验室', await page.evaluate(() => !document.querySelector('#cvlab-modal').hidden));
  await page.keyboard.press('Escape');
  await sleep(150);
  const after = await storageSnapshot(page);
  ok('隐私·仅开关面板不写入 localStorage/sessionStorage', JSON.stringify(before) === JSON.stringify(after) && after.history === null);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await context.close();
}

// ---------- 2. 8 个算子实验 + 参数联动 + 请求/存储审计 ----------
{
  const { context, page } = await makePage('cvlab-labs', { width: 1440, height: 900 });
  const before = await storageSnapshot(page);
  const mark = page._requests.length;
  await openOps(page);
  const menu = await page.$$eval('.cvlab-menu-btn', (els) => els.map((e) => e.dataset.lab));
  ok('实验台·8 个实验入口齐全', menu.length === 8 && menu.join(',') === 'gray,conv,gauss,histeq,edges,threshold,affine,dog', menu.join(','));

  const input = await canvasInfo(page, '.cvlab-input-canvas');
  const out0 = await canvasInfo(page, '.cvlab-output-canvas');
  const st0 = await stats(page);
  ok('实验台·示例图自动载入且输入/输出画布均真实绘制', input.w > 100 && input.nonzero > 1000 && out0.w === input.w && out0.nonzero > 1000 && input.hash !== out0.hash, `${input.w}×${input.h}`);
  ok('实验台·默认进入灰度化且参数/耗时/说明齐全',
    st0.title === '灰度化' && st0.menuActive === 'gray' && /^\d+\.\d$/.test(st0.time) && Number(st0.time) >= 0 && st0.source.includes('示例') && st0.note.includes('两式最大像素差'), st0.note);
  const grayWeighted = out0.hash;
  await page.click('.cvlab-seg-btn:nth-child(2)');
  await sleep(200);
  const outMean = await canvasInfo(page, '.cvlab-output-canvas');
  ok('灰度化·切到均值公式后输出变化', outMean.hash !== grayWeighted);
  await page.click('.cvlab-seg-btn:nth-child(1)');
  await sleep(150);

  // 卷积
  await clickLab(page, 'conv');
  const conv0 = await canvasInfo(page, '.cvlab-output-canvas');
  const convSt = await stats(page);
  const sels = await page.$$('.cvlab-select');
  await sels[0].select('laplacian');
  await sleep(220);
  const conv1 = await canvasInfo(page, '.cvlab-output-canvas');
  await sels[1].select('zero');
  await sleep(220);
  const conv2 = await canvasInfo(page, '.cvlab-output-canvas');
  ok('卷积·默认锐化核输出非空且参数可读', conv0.nonzero > 1000 && convSt.param.includes('核：') && convSt.note.includes('边界填充'), `${convSt.param} | ${convSt.note}`);
  ok('卷积·切换核与边界填充都会改变输出', conv1.hash !== conv0.hash && conv2.hash !== conv1.hash);

  // 高斯
  await clickLab(page, 'gauss');
  const gauss0 = await canvasInfo(page, '.cvlab-output-canvas');
  const gaussSt0 = await stats(page);
  await setRangeByIndex(page, 0, 6);
  const gauss1 = await canvasInfo(page, '.cvlab-output-canvas');
  const gaussSt1 = await stats(page);
  ok('高斯·σ 滑杆改变输出与核半径说明', gauss0.nonzero > 1000 && gauss1.hash !== gauss0.hash && gaussSt0.param.includes('r=8') && gaussSt1.param.includes('r=18'), `${gaussSt0.param} -> ${gaussSt1.param}`);

  // 直方图均衡
  await clickLab(page, 'histeq');
  const histSt = await stats(page);
  const histVis = await page.evaluate(() => !document.querySelector('.cvlab-figure-hist').hidden);
  const hist = await canvasInfo(page, '.cvlab-hist-canvas');
  ok('直方图均衡·输出重绘且直方图对照可见且有像素', histVis && hist.nonzero > 100 && histSt.param.includes('LUT') && histSt.note.includes('直方图'));

  // 边缘
  await clickLab(page, 'edges');
  const cannyOut = await canvasInfo(page, '.cvlab-output-canvas');
  const cannySt = await stats(page);
  await setRangeByIndex(page, 0, 80);
  const cannyOut2 = await canvasInfo(page, '.cvlab-output-canvas');
  await page.click('.cvlab-seg-btn:nth-child(2)');
  await sleep(260);
  const sobelOut = await canvasInfo(page, '.cvlab-output-canvas');
  const sobelSt = await stats(page);
  ok('Canny·默认输出为二值边缘（≤2 色）且阈值说明齐全', cannyOut.colors <= 2 && cannySt.param.includes('low=30') && cannySt.note.includes('边缘像素'));
  ok('Canny·调低阈值后边缘像素数变化', cannyOut2.hash !== cannyOut.hash);
  ok('Sobel·切到幅值图后为连续灰度且说明变化', sobelOut.colors > 3 && sobelOut.hash !== cannyOut.hash && sobelSt.param.includes('Sobel'));

  // 阈值
  await clickLab(page, 'threshold');
  const thSt0 = await stats(page);
  const th0 = await canvasInfo(page, '.cvlab-output-canvas');
  await setRangeByIndex(page, 0, 10);
  const thSt1 = await stats(page);
  const th1 = await canvasInfo(page, '.cvlab-output-canvas');
  await page.click('.cvlab-otsu');
  await sleep(240);
  const thSt2 = await stats(page);
  const th2 = await canvasInfo(page, '.cvlab-output-canvas');
  ok('阈值·默认 T 等于 Otsu 建议且输出二值', thSt0.param.includes('Otsu 建议') && th0.colors <= 2 && thSt0.param.includes(`T=${thSt0.param.match(/Otsu 建议 T=(\d+)/)[1]}`), thSt0.param);
  ok('阈值·手动改 T 后前景占比变化，点 Otsu 可回到自动值', th1.hash !== th0.hash && thSt1.param.startsWith('T=10') && thSt2.param === thSt0.param && th2.hash === th0.hash, `${thSt0.param} -> ${thSt1.param}`);

  // 仿射
  await clickLab(page, 'affine');
  const aff0 = await canvasInfo(page, '.cvlab-output-canvas');
  const affSt = await stats(page);
  await page.click('.cvlab-seg-btn:nth-child(1)');
  await sleep(240);
  const affNearest = await canvasInfo(page, '.cvlab-output-canvas');
  await setRangeByIndex(page, 0, 45);
  const aff45 = await canvasInfo(page, '.cvlab-output-canvas');
  ok('仿射·默认双线性且非空', aff0.nonzero > 1000 && affSt.param.includes('双线性') && affSt.param.includes('θ=20°'));
  ok('仿射·切换最近邻与改角度都改变输出', affNearest.hash !== aff0.hash && aff45.hash !== aff0.hash);

  // DoG
  await clickLab(page, 'dog');
  const dog0 = await canvasInfo(page, '.cvlab-output-canvas');
  const dogSt0 = await stats(page);
  await setRangeByIndex(page, 1, 6.4);
  const dog1 = await canvasInfo(page, '.cvlab-output-canvas');
  const dogSt1 = await stats(page);
  ok('DoG·默认 σ1/σ2 与响应图非空', dogSt0.param.includes('σ₁=1.2') && dogSt0.param.includes('σ₂=4.5') && dog0.nonzero > 1000);
  ok('DoG·改 σ₂ 后输出与说明变化', dog1.hash !== dog0.hash && dogSt1.param.includes('σ₂=6.4'), `${dogSt0.param} -> ${dogSt1.param}`);

  const reqs = page._requests.slice(mark).filter((r) => !r.url.startsWith('data:') && !r.url.startsWith('blob:'));
  ok('隐私·全部实验只 GET 同源静态资源（示例图与站点资源）', reqs.every((r) => {
    try {
      const u = new URL(r.url);
      return r.method === 'GET' && u.origin === ORIGIN;
    } catch { return false; }
  }) && reqs.some((r) => r.url.endsWith('/cvlab/demo.jpg')), `${reqs.length} reqs`);
  ok('隐私·跑完全部实验后不写任何存储', JSON.stringify(before) === JSON.stringify(await storageSnapshot(page)));
  await context.close();
}

// ---------- 3. 本地图片上传 / 拒绝非图片 / 恢复示例 ----------
{
  const { context, page } = await makePage('cvlab-upload', { width: 1440, height: 900 });
  await openOps(page);
  await clickLab(page, 'gauss');
  const before = await canvasInfo(page, '.cvlab-output-canvas');
  const file = await page.$('.cvlab-file');
  await file.uploadFile(FIXTURE);
  await page.waitForFunction(() => document.querySelector('.cvlab-source-info').textContent.includes('本地图片'), { timeout: 10000 });
  await sleep(220);
  const upSt = await stats(page);
  const upOut = await canvasInfo(page, '.cvlab-output-canvas');
  ok('上传·本地图片替换为输入并重算输出', upSt.source.includes('本地图片：compass.png') && upSt.source.includes('×') && upOut.hash !== before.hash, upSt.source);
  const dims = upSt.source.match(/(\d+)×(\d+)/);
  ok('上传·长边被压到 ≤448 保证帧率', !!dims && Math.max(Number(dims[1]), Number(dims[2])) <= 448, dims ? dims[0] : '');

  await file.uploadFile(BAD_FILE);
  await sleep(250);
  const badSt = await stats(page);
  ok('上传·非图片文件给出明确提示且保留原图', badSt.source.includes('不是可读取的图片') && (await canvasInfo(page, '.cvlab-input-canvas')).nonzero > 100);

  await file.uploadFile(FIXTURE);
  await page.waitForFunction(() => document.querySelector('.cvlab-source-info').textContent.includes('本地图片'), { timeout: 10000 });
  await sleep(200);
  await page.click('.cvlab-reset');
  await page.waitForFunction(() => document.querySelector('.cvlab-source-info').textContent.includes('示例'), { timeout: 15000 });
  await sleep(220);
  ok('上传·恢复示例图后回到 CC0 掌图', (await stats(page)).source.includes('示例：CC0 掌图'));
  ok('资源·上传与恢复全程无 4xx/5xx', page._bad.length === 0, page._bad.join('; '));
  await context.close();
}

// ---------- 4. 桌面截图（hub / 实验台） ----------
{
  const { context, page } = await makePage('cvlab-shots', { width: 1440, height: 900 });
  await openHub(page);
  await sleep(200);
  await page.screenshot({ path: path.join(SHOTS, 'cvlab-hub-desktop.png') });
  await page.click('.cvlab-card-ops');
  await page.waitForFunction(() => {
    const c = document.querySelector('.cvlab-output-canvas');
    return c && c.width > 10;
  }, { timeout: 15000 });
  await sleep(300);
  await page.screenshot({ path: path.join(SHOTS, 'cvlab-lab-gray.png') });
  await clickLab(page, 'edges');
  await sleep(300);
  await page.screenshot({ path: path.join(SHOTS, 'cvlab-lab-edges.png') });
  await clickLab(page, 'histeq');
  await sleep(300);
  await page.screenshot({ path: path.join(SHOTS, 'cvlab-lab-histeq.png') });
  await page.keyboard.press('Escape');
  await sleep(150);
  await openHub(page);
  ok('视图·重新打开回到 hub 而非上次实验', await page.evaluate(() => !document.querySelector('.cvlab-hub').hidden && document.querySelector('.cvlab-workbench').hidden));
  await context.close();
}

// ---------- 5. 移动端 390 与 320 ----------
{
  const { context, page } = await makePage('cvlab-mobile', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await openHub(page);
  await sleep(200);
  const hubM = await page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll('.cvlab-card, .cvlab-map, .cvlab-title, .cvlab-lead')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.left < -1 || r.right > innerWidth + 1)) bad.push(el.className);
    }
    return { sw: document.documentElement.scrollWidth, iw: innerWidth, bad };
  });
  ok('移动·hub 在 390px 无横向溢出/越界', hubM.sw <= 391 && hubM.bad.length === 0, `${hubM.sw}/${hubM.iw}`);
  await page.screenshot({ path: path.join(SHOTS, 'cvlab-hub-mobile.png') });
  await page.click('.cvlab-card-ops');
  await page.waitForFunction(() => {
    const c = document.querySelector('.cvlab-output-canvas');
    return c && c.width > 10;
  }, { timeout: 15000 });
  await sleep(250);
  await clickLab(page, 'edges');
  await sleep(300);
  const labM = await page.evaluate(() => {
    const dlg = document.querySelector('.cvlab-dialog');
    const c = document.querySelector('.cvlab-output-canvas');
    const r = c.getBoundingClientRect();
    const bad = [];
    for (const el of document.querySelectorAll('.cvlab-figure, .cvlab-control, .cvlab-stats span')) {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && (b.left < -1 || b.right > innerWidth + 1)) bad.push(el.className);
    }
    return { sw: dlg.scrollWidth, cw: dlg.clientWidth, docSW: document.documentElement.scrollWidth, canvasRight: r.right, bad };
  });
  ok('移动·实验台在 390px 无横向溢出，画布在视口内', labM.docSW <= 391 && labM.sw <= labM.cw + 1 && labM.canvasRight <= 391 && labM.bad.length === 0, labM.bad.join(';'));
  await page.screenshot({ path: path.join(SHOTS, 'cvlab-lab-mobile.png') });

  await page.setViewport({ width: 320, height: 720, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await sleep(250);
  const narrow = await page.evaluate(() => {
    const dlg = document.querySelector('.cvlab-dialog');
    const bad = [];
    for (const el of document.querySelectorAll('.cvlab-control, .cvlab-stats span, .cvlab-source-row .btn, .cvlab-figure')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.left < -1 || r.right > innerWidth + 1)) bad.push(`${el.className}:${Math.round(r.left)}-${Math.round(r.right)}`);
    }
    const menu = document.querySelector('.cvlab-menu');
    return {
      docSW: document.documentElement.scrollWidth, dlgSW: dlg.scrollWidth, dlgCW: dlg.clientWidth, bad,
      menuScrollable: menu.scrollWidth > menu.clientWidth && getComputedStyle(menu).overflowX === 'auto',
    };
  });
  ok('移动·320px 窄屏无页面溢出/越界控件，实验列表可横向滑动', narrow.docSW <= 321 && narrow.dlgSW <= narrow.dlgCW + 1 && narrow.bad.length === 0 && narrow.menuScrollable, narrow.bad.join('; '));
  await page.screenshot({ path: path.join(SHOTS, 'cvlab-lab-320.png') });
  ok('移动·全程资源无 4xx/5xx', page._bad.length === 0, page._bad.join('; '));
  await context.close();
}

await browser.close();

console.log('\n========== CV 实验室实测结果 ==========');
for (const line of results) console.log(line);
console.log(`\n通过 ${results.length - fail} 项，失败 ${fail} 项`);
console.log(`截图目录：${SHOTS}`);
console.log(`\n控制台错误：${errors.length ? '\n' + errors.join('\n') : '无'}`);
if (errors.length) fail += 1;
if (fail) process.exitCode = 1;
