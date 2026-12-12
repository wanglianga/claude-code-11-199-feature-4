# 电子纸展牌 · 红墨覆盖核查（React + TypeScript + Vite）

馆员在东厅对同一画面进行红墨覆盖核查。展牌为 **192×96** 的三色合成色槽：
**纸白 `0 = #F7F4E7`、黑墨 `1 = #171D1A`、红墨 `2 = #A4242E`**。

## 本次修订解决的问题

| 基线/旧台缺陷 | 后果 | 本修订 |
| --- | --- | --- |
| 每点一个小区都 `getImageData(0,0,192,96)` 把整块画面读回来（见基线 `strategy.ts#sample`），单次 18 432 原生像素 | 题面 7 次核查仅画布读回就需 7×18 432 = 129 024，直接突破 40 000 上限，且读回大量无关像素 | 每次检查只对实际画布 `#screen` 执行**区域级** `getImageData(x,y,64,48)`，单次只读 3 072 原生像素，7 次合计 **21 504 ≤ 40 000** |
| 不确定缩放是否改统计 | 放大看红墨边缘后缩回，同一区域可能出不同数 | 缩放仅改画布 CSS 显示尺寸（384×192 ↔ 576×288），backing store 始终 192×96；读回矩形恒为区域原生矩形，**同版同区域回查同值**（实测 S2=S5=68） |
| 换版后仍可能显示/统计旧版数据 | 留在东厅 A→B 后第 4 区仍出 A 版的数 | 换版重新拉取并绘制新版画面后才允许检查；结果归属带版次/区域身份，同区域 A=66→B=208 由实际画布读回出数并与权威 raw 色槽交叉核验 |

## 五个固定区域（题目给定，原生像素）

| 区域 | 矩形 (x,y,w,h) | 单次读回 |
| --- | --- | --- |
| 第 1 区 | (0,0,64,48) | 3 072 px |
| 第 2 区 | (32,8,64,48) | 3 072 px |
| 第 3 区 | (72,10,64,48) | 3 072 px |
| 第 4 区 | (112,27,64,48) | 3 072 px |
| 第 5 区 | (128,48,64,48) | 3 072 px |

## 目录结构

```
.
├── Dockerfile                 # 多阶段构建：node:22 构建 -> nginx:alpine 托管 dist
├── docker-compose.yml         # 一键启动（宿主机 8080 -> 容器 8）
├── docker/nginx.conf          # 静态资源与 panels/*.raw 托管
├── index.html
├── vite.config.ts             # base './'，可静态托管到任意路径
├── tsconfig.json
├── public/panels/             # 随题合成数据 A.raw / B.raw（各 3 切片）+ history-*.raw
├── scripts/
│   ├── acceptance.mjs         # 800×640 空缓存 Chromium 七步红墨核查验收（Playwright）
│   ├── acceptance-report.json # 最近一次验收的机器可读报告（运行产物，git 忽略）
│   └── shots/                 # 七步 + 重开截图（运行产物，git 忽略）
└── src/
    ├── main.tsx               # 入口，安装 window.__proofReadback 预算钩子
    ├── App.tsx                # 版次/展位/区域选择、放大缩回、检查流程与结果展示
    ├── styles.css
    ├── components/SidePanels.tsx   # 读回预算面板、逐次读回明细、操作轨迹
    └── proof/
        ├── imaging.ts         # 192×96 常量、调色板、色槽画画布
        ├── regions.ts         # 五个固定区域定义（64×48）
        ├── redInk.ts          # 区域 RGBA 红墨计数与结论组装、raw 色槽交叉核验
        ├── panels.ts          # <edition>.raw 加载与缓存、切片取数
        ├── readbackMeter.ts   # 区域级 getImageData 读回记账 + 40000 预算
        └── activity.ts        # 操作轨迹类型
```

## 界面控件与自动化契约

页面保留并沿用基线（`VITE_PANEL_CASE=4` 场景）的控件 id：`#edition`、`#panel`、
`#region`、`#zoom`、`#inspect`、`#screen`、`#status`、`#stats`；其中 `#stats` 的
短结论保持基线格式 `<版次>-<展位>/<区域0起>/<红墨数>`（如 `A-0/3/66`），并附带
`data-key/data-edition/data-position/data-region/data-red/data-zoomed/data-seq`
机器可读属性。新增：

- `main[data-ready="A-0"]`：当前版次画面已加载绘制完成、可核查；
- `figure.canvas-figure.zoom` 与按钮 `#zoom`：放大/缩回只切 CSS 类；
- `#readback-meter`（`data-total/data-budget/data-remaining/data-reads`）、
  `#readback-log`、`#activity-log`：读回预算与操作轨迹；
- `window.__proofReadback.snapshot()`：读回账钩子（预算、逐次读回、累计）。

## 本地开发与构建（Node 22）

运行时已预装 Node 22.14.0 / npm 10.9.2（`/opt/node-22/bin`）。依赖源已配置为
`https://registry.npmmirror.com`：

```bash
# 1. 安装依赖（Playwright 浏览器用环境已缓存的 Chromium，跳过下载）
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --registry=https://registry.npmmirror.com

# 2. 本地开发（http://127.0.0.1:5173 ，热更新）
npm run dev

# 3. 严格类型检查 + 生产构建，产物在 dist/（相对路径 base ./）
npm run build

# 4. 本地静态发布版预览（http://127.0.0.1:4173 ）
npm run preview
```

也可以把 `dist/` 交给任意静态服务器 / nginx；`panels/*.raw` 必须与
`index.html` 保持同级的 `panels/` 相对目录。

## Docker 一键启动

```bash
docker compose up --build        # 构建并启动，访问 http://127.0.0.1:8080
# 自定义宿主机端口：PORT=9000 docker compose up --build
```

或不用 Compose：

```bash
docker build -t e-paper-proof-desk:1.2.0 .
docker run --rm -p 8080:80 e-paper-proof-desk:1.2.0
# 打开 http://127.0.0.1:8080
```

镜像为多阶段构建：`node:22-alpine` 内 `npm ci && npm run build`，最终仅用
`nginx:alpine` 托管 `dist/`，并带健康检查。容器内不依赖 PostgreSQL/Redis
（本项目为纯前端，数据仅为随题静态 raw，不写任何本地存储）。

> 说明：本沙箱无 docker/podman 守护进程，镜像未在本次会话实际构建；
> Dockerfile/compose 与容器内构建命令（`npm ci`、`npm run build`）已在宿主用
> 同一 Node 22 工具链实证通过，`package.json` 与 `package-lock.json` 版本已同步。

## 测试账号

**本应用无登录/账号体系，不需要测试账号。**

## 本题验证方式（800×640 空缓存 Chromium 七步脚本）

验收脚本 `scripts/acceptance.mjs` 用 Playwright 启动视口 **800×640、
deviceScaleFactor=1** 的全新 Chromium 上下文（空缓存、空存储的冷开会话），严格按题面
在东厅完成七次核查，并在每一步：

1. 执行换区 / 放大缩回 / 换版，断言这些操作本身**零** `getImageData`；
2. 点击 `#inspect`，等 `#stats` 的 `data-key` 与 `data-red` 完整落定（本次结果
   完整出现），记录等待毫秒数；
3. 用全局钩子断言点击期间恰好 1 次 `getImageData`，对象为 `#screen` 上的
   **区域矩形** `(x,y,64,48)` = 3 072 原生像素（旧台整块 192×96 = 18 432 的缺陷
   不复现）；
4. 读回账（`window.__proofReadback`）单次 3 072、累计 n×3 072，且带
   版次/区域/放大标记；
5. 验收脚本自身按同矩形读回实际画布，与由 `public/panels/A.raw|B.raw` 独立
   计算的期望 RGBA **逐字节比对**，红墨数与原始色槽真值对照；
6. 放大时确认画布 backing store 仍为 192×96、仅 CSS 尺寸增大；
7. 网络层佐证：冷开首拉 `A.raw`，同版换区/回查不重复拉取，换版才拉一次 `B.raw`。

运行：

```bash
# 一键：构建 -> 自动起 vite preview(127.0.0.1:4173) -> 跑七步验收 -> 关闭服务
npm run verify

# 或先启动静态服务，再对其跑验收
npm run preview &
BASE_URL=http://127.0.0.1:4173 npm run acceptance
```

依赖的 Chromium 为 Playwright 1.65.1 对应缓存（本机已存在
`~/.cache/ms-playwright/chromium-1255`）；干净环境先跑 `npx playwright install chromium`。
运行产物：`scripts/acceptance-report.json`（132 项断言明细）与
`scripts/shots/S1..S7.png`、`R-reloaded.png`。

### 实际执行结果（本容器内已真实运行）

环境：Node v22.14.0、Playwright 1.65.1 + 缓存 Chromium、`npm run build` 通过
（`tsc --noEmit` 严格模式零错误，Vite 产出 `dist/`，含 13 个 `.raw`）。
执行 `node scripts/acceptance.mjs`（自起 preview）：**断言 132 项，失败 0 项，
`ALL RED-INK CHECKS + ZOOM/REVISIT/EDITION + BUDGET PASSED`**。

东厅红墨真值（由原始色槽独立计算，画面实际读回逐项一致）：

| 步骤 | 操作（800×640） | 版次·区域 | 红墨真值 | 本次读回 | 累计读回 | 等待 |
| --- | --- | --- | --- | --- | --- | --- |
| S1 | 冷开首查第 1 区 | A·r0 | **0** | 3 072 | 3 072 | 28 ms |
| S2 | 同版换区查第 3 区 | A·r2 | **68** | 3 072 | 6 144 | 37 ms |
| S3 | 进第 4 区**前放大**，放大下查第 4 区 | A·r3 | **66** | 3 072 | 9 216 | 38 ms |
| S4 | 放大下同版换区查第 5 区 | A·r4 | **93** | 3 072 | 12 288 | 31 ms |
| S5 | 返回第 3 区**前缩回**，回查第 3 区 | A·r2 | **68**（=S2） | 3 072 | 15 360 | 47 ms |
| S6 | 留东厅**换 B 版**查第 4 区 | B·r3 | **208**（同区域 A 为 66） | 3 072 | 18 432 | 38 ms |
| S7 | B 版同版换区查第 5 区 | B·r4 | **187** | 3 072 | **21 504** | 40 ms |

关键复核结论：

- **同版换区**（S1→S2、S3→S4、S6→S7）：每次仅 3 072 px 区域读回，按原生矩形
  出数，数量与 raw 真值一致；
- **回查**（S2 vs S5）：放大→缩回一圈后第 3 区仍是 68，证明缩放不改统计；
- **换版**（S3 vs S6，同一第 4 区）：读回矩形完全相同，A 版 66 → B 版 208，
  数量只随当前版次原生色槽变化；
- **读回上限**：七次累计 **21 504 ≤ 40 000**（剩余 18 496），覆盖、回查重复
  读取与换版重读均按次照计；若沿用旧台整块读回将达 129 024，必然超限。
- 每次结果都等本次 `#stats` 完整落定才进入下一步（等待 28–47 ms，已逐项记录）。

> 注：等待为当时环境实测值，会随机器负载波动；确定性的部分是每次检查恰有
> 1 次 3 072 px 的区域读回、七次累计 21 504 与各区域红墨真值。

### 全部区域红墨真值表（东厅，供人工抽检）

| 区域 | A 版东厅 | B 版东厅 |
| --- | --- | --- |
| 第 1 区 | 0 | 0 |
| 第 2 区 | 0 | 0 |
| 第 3 区 | 68 | 68 |
| 第 4 区 | 66 | 208 |
| 第 5 区 | 93 | 187 |
| 全幅合计 | 298 | 440 |

## 判定口径

- 红墨按模拟屏精确 RGB (164,36,46) 识别，不做近似；数据全部由实际画布区域读回产生。
- 应用另用已加载的权威原生色槽对本次结果交叉核验，不一致直接报错，杜绝旧画面误判。
- 读回预算硬上限 40 000 原生像素，超限抛 `ReadbackBudgetExceededError`；
  换区、换版、放大缩回与页面加载绘制均不产生统计路径的画布读回。
- 整会话仅冷开拉取一次 `A.raw`、换版拉取一次 `B.raw`（bundle 缓存）；
  页面重开后读回计量按会话归零。

## 数据说明

- `panels/A.raw`、`panels/B.raw` 各 55 296 字节 = 3 × 192×96 色槽，
  切片顺序 `0=东厅、1=弧廊、2=北门`；色槽值即上述 0/1/2。
- `history-*.raw` 为随题附带的历史帧数据，本核查流程不使用。
