# 紫微斗数 ZIWEI DOUSHU

> 把一千年的星象学，转成你指尖的罗盘。
> 2026 Qoder 高校创造力大赛 · **LifeHack（生活娱乐）赛道** 原创前端作品，同时作为上海电力大学《计算机视觉》2026 秋季课程作业提交（刘佳伟）。

紫微斗数是一个**纯静态、零后端依赖**的可交互紫微斗数命盘站点，采用「纸墨编辑排版 × 奶金国风工笔插画」美术体系：首页为编辑刊头与六张原创工笔海报 + 宽幅 CV 实验室入口组成的海报廊；输入出生年月日时与出生地，浏览器内即时排出十二宫命盘；命盘不是表格，而是一面**可拖拽旋转的星象罗盘**——四化飞星沿星盘流动、三方四正连线、宫位聚焦景深；点击宫位与星曜滑出解读抽屉；十二段大限组成可播放的**人生时间轴推演**；最后一键生成可下载分享的**人格化星卡**（原型 + 诗句 + 五维雷达 + 朱砂印章）。

全部排盘与解读计算在浏览器本地完成，**不上传任何生辰数据**；后端以可插拔方式预留（见 [`docs/api.md`](docs/api.md)），未接后端时体验完整不中断。

站点还包含可选的**掌纹看象 · 本地计算机视觉实验**：主动开启摄像头或选择本地掌图后，浏览器在本机完成 MediaPipe 手部关键点检测、掌心朝向与入框质量判断、224×224 掌区仿射归一化（以掌轴和掌宽建立正交基，双线性重采样）、光照校正与带通掌纹增强，结果页把 224² ROI、光照归一图、DoG 带通响应与过阈掩膜四张派生图连同九项实测值/阈值一起展示，再把「掌形、纹路清晰度、纹路疏密」三项特征按公开规则映射为三爻单卦与八卦文化原型。原始画面、视频流与掌区图像只在内存中处理，不上传、不落盘，关闭面板立即停止摄像头；结果仅供课程演示与文化娱乐，不是科学预测。

站点顶部导航、首屏第三入口与海报廊第 07 张宽幅卡统一进入 **CV 实验室**：里面除掌纹看象外，还有一座交互式**算子实验室**——上传任意本地图片，手调参数实时查看灰度化、卷积核（含边界填充）、高斯低通、直方图均衡、Sobel / Canny、阈值分割（手动 + Otsu）、仿射与双线性插值、DoG 带通 8 个经典算子的输入输出、公式与耗时，直接对应课程 N01–N03 的实验观测点；纯本地像素运算，不上传不保存。

---

## 一、核心体验与差异化玩法

| 模块 | 内容 |
| --- | --- |
| 起盘 | 公历/农历、性别、年月日时分、出生地城市或手动经度；**真太阳时**（经度差 + 均时差）、**夏令时**（中国 1986–1991）、**闰月口径**（十五分界/整月）、**晚子时口径**（来日/当日）、**年分界**（正月初一/立春）全部可选；实时历法预览与校正明细；字段级错误标红 + 统一错误码 |
| 星象罗盘 | SVG 罗盘：72 刻度外环、十二宫扇区、主星/辅星/杂耀分层、四化飞星弧线动画、三方四正多边形、宫位聚焦景深；拖拽旋转 + 自动旋转；**12 件常驻控制台工具**（视图切换、5 开关、4 滑杆、重置）实时生效 |
| 传统方盘 | 一键切换经典 4×4 方盘视图（共享细线格 + 中央奶金摘要 tile + 生年四化印章），与罗盘共享同一状态 |
| 解读抽屉 | 宫位解读（原创娱乐化文案）、宫内星曜跳转、宫干飞四化清单、三方四正跳转；单星解读（原型意象 + 亮度 + 四化）；ESC/遮罩/按钮关闭 |
| 格局判定 | 20 条经典格局规则（紫府朝垣、府相朝垣、日月并明、机月同梁等），上格/中格/特殊分级 |
| 大限推演 | 12 段大限时间轴：播放/上一段/下一段、进度与人生进度条、阶段叙事与四化 chips、"在罗盘中定位此宫"联动抽屉 |
| 星卡分享 | 本机 Canvas 绘制 1080×1440 星卡：奶金纸底渐变、确定性金墨浮尘、罗盘环、原型标题、诗句、五维雷达、命盘摘要、朱砂印章；署名即时重绘；PNG 下载 + 判词复制 |
| CV 实验室 · 掌纹看象 | 首屏第三入口“CV 实验室”内进入：21 点手部关键点、掌背/入框/距离/光照/清晰度质量门槛、掌区仿射归一化、光照校正与带通增强；结果页展示 ROI / 光照归一 / DoG 响应 / 过阈掩膜四张派生图与九项实测值（含阈值刻度），三爻成卦映射八个单卦原型；支持摄像头、本地选图、拒绝授权/无摄像头/模糊画面降级；模型与 WASM 按需加载、全程本机处理 |
| CV 实验室 · 算子实验室 | 8 个可调参数的经典算子实验：灰度化（加权 vs 均值）、卷积核（5 种核 × 3 种边界填充）、高斯低通（σ 与核半径）、直方图均衡（输入/输出直方图对照）、Sobel / Canny（双阈值边缘）、阈值分割（滑杆 + Otsu 自动）、仿射与插值（最近邻 vs 双线性）、DoG 带通；支持上传本地图片（长边压到 ≤448 保帧率），逐步显示公式、参数与耗时；纯本地像素运算，不上传不保存 |
| 历史命盘 | localStorage 保存最近 24 盘，一键载入/删除 |
| 氛围 | 纸金浮尘背景、全屏白菜单与左侧竖轨导航、分级入场序列、滚动揭示、合成音效（绑定可见事件，**默认开启**，顶部导航一键静音）、墨金自定义滚动条、`prefers-reduced-motion` 降级 |

主流程：**输入 → 排盘 → 罗盘/抽屉交互探索 → 大限推演 → 星卡导出分享**，桌面与移动端均已实测走通。

## 二、目录结构

```
ziweidoushu/
├─ index.html               # 单页入口
├─ vite.config.ts           # base './' + vendor 分包，纯静态产物
├─ docs/
│  ├─ api.md                # 前后端接口契约唯一规范（/api/v1）
│  └─ examples/             # 由真实引擎生成的响应示例（npm run docs:examples）
├─ scripts/
│  ├─ smoke.mjs             # 引擎级 smoke 测试（npm run test:engine）
│  ├─ uitest.mjs            # 双视口 E2E 实测（npm run test:ui，需本机 Edge）
│  ├─ palm-engine.mjs       # 掌纹几何 + 八单卦规则单测（npm run test:palm）
│  ├─ palm-uitest.mjs       # 掌纹选图/摄像头/隐私/移动端 E2E（npm run test:palm-ui）
│  ├─ lab-engine.mjs        # 算子实验室纯函数单测（npm run test:lab）
│  ├─ cvlab-uitest.mjs      # CV 实验室入口/8 实验/上传/隐私/移动端 E2E（npm run test:cvlab）
│  ├─ fixtures/             # CC0 掌图与模糊测试图（不进入生产包）
│  └─ gen-examples.mjs      # 重新生成 docs/examples/*.json
├─ public/posters/          # 六张原创工笔海报 + 宽幅 CV 实验室入口（首页海报廊）
├─ public/cvlab/            # 算子实验室 CC0 示例掌图与来源说明
├─ public/palm/             # 本地手部模型、WASM 与第三方许可（仅在打开掌纹功能时加载）
├─ src/
│  ├─ main.ts               # 启动入口
│  ├─ engine/               # 排盘引擎（iztro 归一化）+ 历法校正 + 四化 + 格局 + 五维 + 解读 + 掌象规则
│  │  └─ types.ts           # ★ 共享领域模型唯一来源（与 docs/api.md 一一对应）
│  ├─ vision/               # 手部关键点加载、掌区归一化、光照校正、带通增强、质量门槛；ops.ts 为实验室算子纯函数
│  ├─ content/              # 星曜/宫位/古籍原创解读库、城市经度表
│  ├─ services/             # store（单一状态源）/ api（可插拔数据访问层）/ sound（合成音效）
│  ├─ ui/                   # 组件：nav hero form compass board controls drawer patterns timeline share about starfield palm cvlab
│  ├─ styles/               # tokens / base / layout / components / palm / cvlab / animations 设计系统
│  └─ types/                # 第三方库声明补充
└─ shots/                   # E2E 实测截图（gitignore）
```

## 三、本地运行

环境：**Node.js ≥ 16**（开发验证于 Node 16.20.2 / npm 8.19.4）。

```bash
npm install        # 运行时依赖 iztro + lunar-javascript + @mediapipe/tasks-vision，vite + typescript（构建）
npm run dev        # 开发服务器 http://localhost:5173
npm run typecheck  # TS 全量检查
npm run test:engine  # 引擎不变量 smoke（23 项断言）
npm run test:palm    # 掌纹几何与八单卦规则单测（63 项断言）
npm run test:lab     # 算子实验室纯函数单测（32 项断言）
npm run build      # 产出纯静态 dist/（含按需加载的本地视觉模型与 WASM）
npm run preview    # 本地预览构建产物 http://localhost:4173
npm run test:ui      # 双视口 E2E（1440×900 / 390×844；需本机安装 Edge，先 build + preview）
npm run test:palm-ui # 掌纹 E2E（54 项：选图、模拟掌纹视频流、原生假摄像头、权限拒绝、隐私、320/390 移动端）
npm run test:cvlab   # CV 实验室 E2E（40 项：入口/hub、8 个算子实验与参数联动、本地图片上传、隐私审计、390/320 移动端）
node scripts/verify-flow.mjs  # 主流程人工式实测（35 项断言：海报入口→起盘→拖拽→抽屉→方盘→菜单→播放→PNG 落盘）
```

`dist/` 为完全自包含静态产物（相对路径 `base: './'`），可直接托管于任意静态服务器，无需 Node 常驻进程。

## 四、打包分享给别人（不部署）

- `npm run pack:share`：生成 `release/紫微斗数-离线体验包/`——单 chunk 构建后将全部 JS/CSS 内联进一个 index.html（file:// 下内联 module 脚本不触发跨域 fetch），附七张海报、`palm/` 本地视觉资源、`cvlab/` 示例掌图、LICENSE 与使用说明。**对方解压后双击 index.html 即可体验排盘、罗盘、大限与星卡全部原功能**：无需联网、无需装软件、无需起服务。掌纹看象需要安全上下文与摄像头，`file://` 下可能无法调用摄像头或加载 WASM，建议通过在线站点或本机静态服务体验。
- `npm run test:offline`：离线包 file:// 双视口实测（26 项断言：起盘/拖拽/抽屉/三方四正/方盘/播放/星卡 PNG 落盘/音效/溢出/控制台/资源零失败）。
- 发送方式：把 `release/紫微斗数-离线体验包/` 目录压缩为 zip 发给对方（约 33 MB，主要为本地手部模型与 WASM）；给开发者另发源码包（src/public/scripts/docs/配置文件/README/LICENSE，不含 node_modules 与构建产物），对方 `npm install && npm run dev` 即可二次开发。
- 注意：常规 `dist/` 为外链 module 脚本，file:// 双击会被浏览器 CORS 拦截；**双击场景请用离线体验包**，托管场景用 `dist/`。

## 五、发布到 Qoder Sites（免费静态托管）

Qoder Sites 个人 Free 版支持静态网页部署，本站产物与其完全兼容。

**方式 A · Qoder IDE（推荐）**
1. `npm run build` 生成 `dist/`；
2. 在 Qoder IDE 中打开本项目，左侧栏选择 **站点**（或在会话中 `@sites`），向 Agent 表达意图：「把本项目的 `dist` 目录发布成静态站点」；
3. Agent 经 `sites-building` / `sites-hosting` 技能打包并准备部署，本地预览确认后执行发布（写操作会先复述影响并征得确认）；
4. 在站点设置中将可见范围切换为 **公开（任何人都可访问）**，获得 `*.qoder.website` 分享链接。

**方式 B · Qoder CLI**
1. 安装并登录 Qoder CLI（≥ v1.1.54）；
2. 交互式会话中输入 `/sites` 打开面板，或直接说「帮我把 dist 发布成站点」，由内置 Sites Skills 驱动构建与发布流水线；
3. 面板中完成 **发布** 与 **共享 → 公开**；自动化场景可用 `qoder sites list_sites` 等只读子命令查询状态（操作入参以 `qoder sites describe <operation>` 的 JSON Schema 为准）。

发布后无需任何环境变量：默认即纯本地计算模式。若未来接入自建后端，构建期注入 `VITE_API_BASE` 即可（见 `docs/api.md` §6）。

## 六、许可与数据来源声明

- **本项目代码与原创解读文案**：MIT License（见 [`LICENSE`](LICENSE)）。解读、格局判词、大限叙事、星卡诗句均为本项目原创娱乐化表述。
- **排盘算法内核**：[iztro](https://github.com/SylarLong/iztro)（MIT License），浏览器端安星/排盘/大限计算；本项目对其输出做归一化封装，未复制其界面或断语库。
- **历法转换**：[lunar-javascript](https://github.com/6tail/lunar-javascript)（MIT License），公农历互转、闰月与节气支持。
- **掌纹计算机视觉**：[MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) `0.10.21` 与官方 Hand Landmarker 模型（float16, v1）；WASM、JS 与模型均随站点托管在 `public/palm/`，仅在打开掌纹看象时按需加载，许可与来源见 [`public/palm/THIRD_PARTY_NOTICES.txt`](public/palm/THIRD_PARTY_NOTICES.txt) 与 [`public/palm/LICENSE-Apache-2.0.txt`](public/palm/LICENSE-Apache-2.0.txt)。掌区仿射归一化、光照校正、带通掌纹增强、质量门槛与三爻成卦规则为本项目原创；测试用 CC0 掌图来源见 [`scripts/fixtures/NOTICE.txt`](scripts/fixtures/NOTICE.txt)。
- **算子实验室**：[`src/vision/ops.ts`](src/vision/ops.ts) 中的灰度、卷积、高斯、直方图均衡、Sobel / Canny、Otsu、仿射插值与 DoG 均为本项目手写 TypeScript，未调用 OpenCV 等第三方视觉库；默认示例掌图 `public/cvlab/demo.jpg` 为同一张 CC0 掌图副本，来源见 [`public/cvlab/NOTICE.txt`](public/cvlab/NOTICE.txt)。
- **知识参考**：倪海厦《天纪》紫微斗数体系的公开讲义框架（宫位/星曜/四化/格局知识结构），参考开源仓库 [Renhuai123/ziwei-doushu](https://github.com/Renhuai123/ziwei-doushu) 的 MIT 部分作为算法与知识地基；**未使用**其 CC BY-NC-SA 内容、未开源断语库、AI prompt 与后端接口，界面与产品形态为完全原创。
- **古籍引文**：《紫微斗数全书》《骨髓赋》《太微赋》等公有领域古籍原文短句（首页轮播与关于页），属公有领域文本。
- **真太阳时均时差**：采用公开天文近似公式（NOAA 太阳位置近似式）自行实现。
- **字体**：系统字体栈（ serif 中文衬线 + 无衬线正文），无外部字体资源。
- **音效**：Web Audio 实时合成，无外部音频素材。

### 免责声明

紫微斗数属传统民俗文化，本站全部内容仅供**文化体验与娱乐参考**，不构成任何决策建议；五维指标为确定性趣味算法，同一命盘恒得同一结果，与真实人生无关。生辰数据默认仅存于你的浏览器本地。