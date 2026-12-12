/**
 * 题目规定的 800×640 空缓存 Chromium 红墨核查验收。
 *
 * 操作序列（与题面完全一致，全程停在东厅 position=0）：
 *   S1 A 版·第 1 区（r0），正常倍率                -> 红墨 0    （首次统计，记录读入量与等待）
 *   S2 A 版·第 3 区（r2），正常倍率                -> 红墨 68   （同版换区）
 *   S3 放大观察 -> A 版·第 4 区（r3）              -> 红墨 66   （首次进入第 4 区前放大）
 *   S4 A 版·第 5 区（r4），放大观察                -> 红墨 93   （同版换区，放大下统计不变）
 *   S5 缩回正常倍率 -> A 版·第 3 区（r2）          -> 红墨 68   （回查：与 S2 同值）
 *   S6 留在东厅切 B 版·第 4 区（r3）               -> 红墨 208  （换版：同区域新版真值）
 *   S7 B 版·第 5 区（r4）                          -> 红墨 187  （同版换区，等本次结果完整出现）
 *
 * 每一步都：
 *   - 断言换区 / 放大缩回 / 换版本身不触发任何 getImageData；
 *   - 点击「检查红墨」后等 #stats 的 data-key/data-red 落定（本次结果完整出现），记录等待；
 *   - 全局钩子核对点击期间恰好 1 次 getImageData，且是 #screen 上的区域矩形
 *     getImageData(x,y,64,48) = 3072 原生像素（旧台整块读回 192×96=18432 的缺陷不复现）；
 *   - 应用读回预算账 window.__proofReadback 记录单次 3072、累计 n×3072；
 *   - 用验收脚本自身的区域读回与 public/panels/*.raw 独立计算的期望 RGBA / 红墨数逐项对照；
 *   - 放大时核对画布 backing store 仍为 192×96、仅 CSS 尺寸变化，统计矩形与数量不变。
 * 最终断言 7 次核查应用侧累计读回 = 7×3072 = 21504 ≤ 40000（覆盖/回查/换版重读均照计）。
 *
 * 用法：
 *   npm run verify                 # 先 build，再自动起 vite preview 并验收
 *   BASE_URL=http://127.0.0.1:4173 npm run acceptance
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const W = 192;
const H = 96;
const AREA = W * H;
const REGION_PIXELS = 64 * 48;
const BUDGET = 40_000;
const PORT = process.env.ACCEPT_PORT || '4173';
const BASE_URL = process.env.BASE_URL || `http://127.0.0.1:${PORT}/`;
const SHOT_DIR = join(ROOT, 'scripts', 'shots');
const REPORT_PATH = join(ROOT, 'scripts', 'acceptance-report.json');

const PALETTE = [
  [247, 244, 231, 255],
  [23, 29, 26, 255],
  [164, 36, 46, 255],
];

/** 题目给定的五个固定区域 (x,y,w,h) */
const REGIONS = [
  { x: 0, y: 0, w: 64, h: 48 },
  { x: 32, y: 8, w: 64, h: 48 },
  { x: 72, y: 10, w: 64, h: 48 },
  { x: 112, y: 27, w: 64, h: 48 },
  { x: 128, y: 48, w: 64, h: 48 },
];

const rawCache = new Map();
function rawSlice(file, position) {
  if (!rawCache.has(file)) {
    rawCache.set(file, readFileSync(join(ROOT, 'public', 'panels', `${file}.raw`)));
  }
  const buf = rawCache.get(file);
  return Uint8Array.from(buf.subarray(position * AREA, (position + 1) * AREA));
}

/** Node 侧独立真值：某版东厅五个区域的红墨数 */
function redCountsForEastHall(edition) {
  const slots = rawSlice(edition, 0);
  return REGIONS.map((r) => {
    let red = 0;
    for (let y = r.y; y < r.y + r.h; y += 1) {
      for (let x = r.x; x < r.x + r.w; x += 1) {
        if (slots[y * W + x] === 2) red += 1;
      }
    }
    return red;
  });
}

/** 区域 RGBA 期望（由权威 raw 色槽生成） */
function regionRgba(slots, region) {
  const out = Buffer.alloc(region.w * region.h * 4);
  let i = 0;
  for (let y = region.y; y < region.y + region.h; y += 1) {
    for (let x = region.x; x < region.x + region.w; x += 1) {
      const [r, g, b, a] = PALETTE[slots[y * W + x]] ?? PALETTE[0];
      out[i * 4] = r;
      out[i * 4 + 1] = g;
      out[i * 4 + 2] = b;
      out[i * 4 + 3] = a;
      i += 1;
    }
  }
  return out;
}

/** 题面七步脚本（position 始终为 0=东厅） */
const STEPS = [
  {
    id: 'S1', edition: 'A', region: 0, zoom: false, expect: 0,
    transition: 'initial',
    note: '首次统计：A 版东厅·第 1 区，记录首次读入量与等待',
  },
  {
    id: 'S2', edition: 'A', region: 2, zoom: false, expect: 68,
    transition: 'same-edition-region',
    note: '同版换区：A 版第 1 区 → 第 3 区',
  },
  {
    id: 'S3', edition: 'A', region: 3, zoom: true, expect: 66,
    transition: 'zoom-then-region',
    note: '首次进入第 4 区前放大；放大观察下核查第 4 区',
  },
  {
    id: 'S4', edition: 'A', region: 4, zoom: true, expect: 93,
    transition: 'same-edition-region',
    note: '放大观察下同版换区：第 4 区 → 第 5 区',
  },
  {
    id: 'S5', edition: 'A', region: 2, zoom: false, expect: 68,
    transition: 'revisit-after-unzoom',
    note: '返回第 3 区前缩回；回查第 3 区，数量须与 S2 完全一致',
  },
  {
    id: 'S6', edition: 'B', region: 3, zoom: false, expect: 208,
    transition: 'edition-switch',
    note: '留在东厅切到 B 版，查第 4 区；同区域按 B 版原生色槽出数',
  },
  {
    id: 'S7', edition: 'B', region: 4, zoom: false, expect: 187,
    transition: 'same-edition-region',
    note: 'B 版同版换区查第 5 区，等本次结果完整出现再继续',
  },
];

const failures = [];
const checks = [];
function assert(cond, message, details) {
  checks.push({ ok: Boolean(cond), message, details: details ?? null });
  if (!cond) failures.push(`${message}${details ? ` :: ${JSON.stringify(details)}` : ''}`);
}

async function waitForServer() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(BASE_URL, { signal: AbortSignal.timeout(1500) });
      if (res.ok || res.status === 404) return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error(`预览服务未在 ${BASE_URL} 就绪`);
}

async function main() {
  mkdirSync(SHOT_DIR, { recursive: true });

  // —— Node 侧完整真值表（五区 × A/B，东厅）——
  const truth = { A: redCountsForEastHall('A'), B: redCountsForEastHall('B') };
  console.log('[truth] 东厅五区红墨真值（由 public/panels/*.raw 独立计算）：');
  console.log('  A 版', truth.A);
  console.log('  B 版', truth.B);
  for (const step of STEPS) {
    assert(truth[step.edition][step.region] === step.expect,
      `${step.id} 真值表自洽：${step.edition} 版 r${step.region} = ${step.expect}`,
      { computed: truth[step.edition][step.region] });
  }

  let server = null;
  if (!process.env.BASE_URL) {
    const viteBin = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    server = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', PORT], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    server.stdout.on('data', () => {});
    server.stderr.on('data', () => {});
    await waitForServer();
    await new Promise((r) => setTimeout(r, 400));
    console.log(`[acceptance] preview server up at ${BASE_URL}`);
  } else {
    await waitForServer();
    console.log(`[acceptance] using external BASE_URL=${BASE_URL}`);
  }

  // 800×640 空缓存：newContext 自带空缓存/空存储的全新会话
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 800, height: 640 }, deviceScaleFactor: 1 });
  const page = await context.newPage();

  // 记录网络请求：佐证空缓存冷开 + 换区不重复拉取 raw
  const requests = [];
  page.on('request', (req) => {
    if (req.url().includes('/panels/')) requests.push({ at: performance.now(), url: req.url().split('/panels/')[1] });
  });

  // 全局记录页面内所有 getImageData 调用（含验收脚本自身的区域比对读取）
  await context.addInitScript(() => {
    window.__gidLog = [];
    const proto = CanvasRenderingContext2D.prototype;
    const original = proto.getImageData;
    proto.getImageData = function patchedGetImageData(x, y, w, h) {
      try {
        window.__gidLog.push({
          canvasId: this.canvas && this.canvas.id ? this.canvas.id : '(unlabeled)',
          x, y, w, h, pixels: w * h, ts: performance.now(),
        });
      } catch {
        /* ignore */
      }
      return original.call(this, x, y, w, h);
    };
  });

  const stepReports = [];
  try {
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__proofReadback), { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('main')?.getAttribute('data-ready') === 'A-0',
      null, { timeout: 8000 });

    let currentEdition = 'A';
    let currentZoom = false;
    let gidBaseline = await page.evaluate(() => window.__gidLog.length);
    const meterAtStart = await page.evaluate(() => window.__proofReadback.snapshot());
    assert(meterAtStart.reads.length === 0 && meterAtStart.totalPixels === 0,
      '冷开后尚未核查，读回账为 0', meterAtStart);

    for (const step of STEPS) {
      const region = REGIONS[step.region];
      const identity = `${step.edition}-0/r${step.region}`;
      console.log(`\n=== ${step.id} ${step.note} ===`);

      // 1) 语境切换（换版 / 换区 / 放大缩回）——切换本身不得产生任何画布读回
      if (step.edition !== currentEdition) {
        await page.selectOption('#edition', step.edition);
        currentEdition = step.edition;
      }
      await page.selectOption('#region', String(step.region));
      if (step.zoom !== currentZoom) {
        await page.click('#zoom');
        currentZoom = step.zoom;
      }
      await page.waitForFunction(
        (ed) => document.querySelector('main')?.getAttribute('data-ready') === `${ed}-0`,
        step.edition, { timeout: 8000 },
      );
      // 放大态：figure 带 zoom 类，画布 backing store 不变、CSS 尺寸变大
      const zoomView = await page.locator('figure.canvas-figure').evaluate((el) => ({
        zoomed: el.classList.contains('zoom'),
        backing: { w: el.querySelector('canvas').width, h: el.querySelector('canvas').height },
        css: { w: Math.round(el.querySelector('canvas').getBoundingClientRect().width) },
      }));
      assert(zoomView.zoomed === step.zoom, `${step.id} 观察倍率界面态与脚本一致（zoom=${step.zoom}）`, zoomView);
      assert(zoomView.backing.w === W && zoomView.backing.h === H,
        `${step.id} 缩放不改 backing store（仍 192×96）`, zoomView);
      if (step.zoom) assert(zoomView.css.w > 384, `${step.id} 放大后 CSS 显示尺寸变大`, zoomView);

      const gidAfterTransitions = await page.evaluate(() => window.__gidLog.length);
      assert(gidAfterTransitions === gidBaseline,
        `${step.id} 换区/放大缩回/换版期间零 getImageData`,
        { baseline: gidBaseline, now: gidAfterTransitions });

      const meterBefore = await page.evaluate(() => window.__proofReadback.snapshot());

      // 2) 点击检查，等本次结果完整出现，并计量等待
      const t0 = Date.now();
      await page.click('#inspect');
      await page.waitForFunction(
        ({ id, red }) => {
          const el = document.querySelector('#stats');
          return el && el.dataset.key === id && el.dataset.red === String(red) && el.dataset.seq !== '';
        },
        { id: identity, red: step.expect }, { timeout: 8000 },
      );
      const waitMs = Date.now() - t0;

      // 3) 点击期间的全局 getImageData 增量：恰好 1 次、#screen、区域矩形 3072
      const gidDuring = await page.evaluate((n) => window.__gidLog.slice(n), gidBaseline);
      const meterAfter = await page.evaluate(() => window.__proofReadback.snapshot());
      const newReads = meterAfter.reads.slice(meterBefore.reads.length);

      assert(gidDuring.length === 1, `${step.id} 点击检查期间全局 getImageData 恰好 1 次`, gidDuring);
      const call = gidDuring[0];
      if (call) {
        assert(call.canvasId === 'screen', `${step.id} 读回对象为实际画布 #screen`, call);
        assert(call.x === region.x && call.y === region.y && call.w === region.w && call.h === region.h,
          `${step.id} 读回矩形为固定区域 (${region.x},${region.y},${region.w},${region.h})，不再整块 192×96`, call);
        assert(call.pixels === REGION_PIXELS, `${step.id} 单次读回 ${REGION_PIXELS} 原生像素`, call);
      }
      assert(newReads.length === 1, `${step.id} 应用 meter 记录恰好 1 次读回`, { count: newReads.length });
      if (newReads[0]) {
        const e = newReads[0];
        assert(e.canvasId === 'screen' && e.pixels === REGION_PIXELS,
          `${step.id} meter 条目 #screen/${REGION_PIXELS}`, e);
        assert(e.cumulative === meterAfter.totalPixels && e.cumulative === STEPS.indexOf(step) * REGION_PIXELS + REGION_PIXELS,
          `${step.id} 累计读回 = ${(STEPS.indexOf(step) + 1) * REGION_PIXELS}`, e);
        assert(e.context.identity === identity && e.context.regionIndex === String(step.region)
          && e.context.zoomed === (step.zoom ? '1' : '0'),
          `${step.id} 读回语境（身份/区域/放大标记）正确`, e.context);
      }

      // 4) #stats 结果属性与文案
      const statsAttrs = await page.locator('#stats').evaluate((el) => ({
        key: el.getAttribute('data-key'),
        edition: el.getAttribute('data-edition'),
        position: el.getAttribute('data-position'),
        region: el.getAttribute('data-region'),
        red: el.getAttribute('data-red'),
        zoomed: el.getAttribute('data-zoomed'),
        seq: el.getAttribute('data-seq'),
      }));
      const statsText = (await page.locator('#stats').textContent()) ?? '';
      assert(statsAttrs.key === identity, `${step.id} data-key=${identity}`, statsAttrs);
      assert(Number(statsAttrs.red) === step.expect, `${step.id} data-red=${step.expect}`, statsAttrs);
      assert(Number(statsAttrs.region) === step.region && statsAttrs.edition === step.edition
        && Number(statsAttrs.position) === 0,
        `${step.id} 结果归属 ${step.edition} 版东厅第 ${step.region + 1} 区`, statsAttrs);
      assert(statsText.includes(`红墨 ${step.expect} 个原生像素`),
        `${step.id} 结果文案含红墨数 ${step.expect}`, { text: statsText });

      // 5) 逐项对照画面上的原生区域：验收脚本自身读 #screen 区域矩形，与 raw 期望 RGBA 逐字节比对
      const expectedBuffer = regionRgba(rawSlice(step.edition, 0), region);
      const cmp = await page.evaluate(({ x, y, w, h, b64 }) => {
        const bin = atob(b64);
        const expected = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) expected[i] = bin.charCodeAt(i);
        const canvas = document.getElementById('screen');
        const got = canvas.getContext('2d', { willReadFrequently: true }).getImageData(x, y, w, h).data;
        let mismatchedBytes = 0;
        let firstIndex = -1;
        for (let i = 0; i < expected.length; i += 1) {
          if (got[i] !== expected[i]) {
            mismatchedBytes += 1;
            if (firstIndex < 0) firstIndex = i;
          }
        }
        return { ok: mismatchedBytes === 0 && got.length === expected.length, mismatchedBytes, firstIndex };
      }, { x: region.x, y: region.y, w: region.w, h: region.h, b64: expectedBuffer.toString('base64') });
      assert(cmp.ok, `${step.id} #screen 该区域实际像素与 ${step.edition}.raw 原生色槽逐字节一致`, cmp);

      await page.screenshot({ path: join(SHOT_DIR, `${step.id}.png`) });

      stepReports.push({
        id: step.id,
        transition: step.transition,
        note: step.note,
        identity,
        edition: step.edition,
        regionIndex: step.region,
        region,
        zoomed: step.zoom,
        expectedRed: step.expect,
        actualRed: Number(statsAttrs.red),
        readPixels: REGION_PIXELS,
        cumulative: meterAfter.totalPixels,
        waitMs,
        gidCall: call,
        canvasRegionMatch: cmp.ok,
      });
      console.log(
        `  结果：红墨 ${statsAttrs.red}（真值 ${step.expect}）| 读回 ${REGION_PIXELS} px，累计 ${meterAfter.totalPixels} | 等待 ${waitMs} ms | zoom=${step.zoom}`,
      );

      // 后续步骤的基线：包含本步验收脚本自身的比对读取
      gidBaseline = await page.evaluate(() => window.__gidLog.length);
    }

    // —— 回查一致性：S2 与 S5 同版同区域，放大缩回一圈后数量必须相同 ——
    const s2 = stepReports.find((r) => r.id === 'S2');
    const s5 = stepReports.find((r) => r.id === 'S5');
    assert(s2.actualRed === s5.actualRed && s5.actualRed === 68,
      '回查复核：缩回后第 3 区红墨数与首次（S2）一致 = 68', { s2: s2.actualRed, s5: s5.actualRed });

    // —— 换版正确性：同 r3 区域 A=66 vs B=208，读回矩形完全相同 ——
    const s3 = stepReports.find((r) => r.id === 'S3');
    const s6 = stepReports.find((r) => r.id === 'S6');
    assert(s3.actualRed === 66 && s6.actualRed === 208,
      '换版：第 4 区 A 版 66 → B 版 208，区域不变数量随版次变化', { A: s3.actualRed, B: s6.actualRed });
    assert(JSON.stringify(s3.region) === JSON.stringify(s6.region),
      '换版前后读回矩形一致（缩放/换版不改统计区域）', { A: s3.region, B: s6.region });

    // —— 预算总断言 ——
    const finalMeter = await page.evaluate(() => window.__proofReadback.snapshot());
    const expectedTotal = STEPS.length * REGION_PIXELS;
    assert(finalMeter.reads.length === STEPS.length,
      `七次核查共 ${STEPS.length} 次应用画布读回`, { reads: finalMeter.reads.length });
    assert(finalMeter.totalPixels === expectedTotal,
      `累计读回恰为 ${STEPS.length}×${REGION_PIXELS}=${expectedTotal}`, { total: finalMeter.totalPixels });
    assert(finalMeter.totalPixels <= BUDGET, `读回预算 ${BUDGET} 不被突破`, finalMeter);
    console.log(`\n[budget] 应用侧累计读回 ${finalMeter.totalPixels}/${BUDGET}（剩余 ${finalMeter.remaining}），明细：`);
    for (const r of finalMeter.reads) {
      console.log(`  #${r.seq} ${r.canvasId} (${r.x},${r.y},${r.width},${r.height}) ${r.pixels}px cumulative=${r.cumulative} ${r.context.identity} zoom=${r.context.zoomed}`);
    }

    // —— 网络佐证：空缓存冷开仅拉 A.raw；同版换区/放大不重复拉取；切 B 版才拉 B.raw ——
    const panelFetches = requests.map((r) => r.url);
    console.log('\n[network] panels 资源请求顺序：', panelFetches);
    assert(panelFetches[0] === 'A.raw', '空缓存冷开首个展牌请求为 A.raw', panelFetches);
    assert(panelFetches.filter((u) => u === 'A.raw').length === 1,
      'A.raw 整会话仅拉取一次（同版换区/回查不重复网络读回）', panelFetches);
    assert(panelFetches.filter((u) => u === 'B.raw').length === 1,
      '切 B 版时拉取一次 B.raw', panelFetches);

    // —— 重开：读回计量按会话归零 ——
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('main')?.getAttribute('data-ready') === 'A-0',
      null, { timeout: 8000 });
    const meterAfterReload = await page.evaluate(() => window.__proofReadback.snapshot());
    assert(meterAfterReload.totalPixels === 0 && meterAfterReload.reads.length === 0,
      '重开后读回计量会话归零', meterAfterReload);
    await page.screenshot({ path: join(SHOT_DIR, 'R-reloaded.png'), fullPage: true });

    const report = {
      generatedAt: new Date().toISOString(),
      viewport: { width: 800, height: 640 },
      coldCache: true,
      truthTable: { eastHall: truth, regions: REGIONS },
      budget: { limit: BUDGET, perRead: REGION_PIXELS, checks: STEPS.length, expectedTotal, actual: finalMeter.totalPixels },
      allPassed: failures.length === 0,
      assertionCount: checks.length,
      failures,
      steps: stepReports,
      readbackEvents: finalMeter.reads.map((r) => ({
        seq: r.seq, canvasId: r.canvasId, rect: { x: r.x, y: r.y, w: r.width, h: r.height },
        pixels: r.pixels, cumulative: r.cumulative, context: r.context,
      })),
      panelFetches,
    };
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');

    console.log(`\n[acceptance] 断言 ${checks.length} 项，失败 ${failures.length} 项`);
    if (failures.length) {
      console.error('[acceptance] FAILURES:\n - ' + failures.join('\n - '));
      process.exitCode = 1;
    } else {
      console.log('[acceptance] ALL RED-INK CHECKS + ZOOM/REVISIT/EDITION + BUDGET PASSED');
    }
  } finally {
    await browser.close();
    if (server) {
      server.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
      try {
        process.kill(server.pid, 'SIGKILL');
      } catch {
        /* already exited */
      }
    }
  }
}

main().catch((err) => {
  console.error('[acceptance] 运行异常：', err);
  process.exit(2);
});
