import { useEffect, useRef, useState } from 'react';
import {
  WIDTH,
  HEIGHT,
  drawSlots,
  positionLabel,
  type Edition,
} from './proof/imaging';
import { loadPanelSlice } from './proof/panels';
import { REGIONS, regionLabel } from './proof/regions';
import { countRedInRgba, countRedInSlots, buildRedInkResult, type RedInkResult } from './proof/redInk';
import {
  readbackMeter,
  READBACK_BUDGET_PIXELS,
  type ReadbackSnapshot,
} from './proof/readbackMeter';
import type { ActivityEntry, ActivityKind } from './proof/activity';
import { ReadbackPanel } from './components/SidePanels';
import './styles.css';

const INITIAL_EDITION: Edition = 'A';
const INITIAL_POSITION = 0; // 东厅

function nowTime(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

export default function App() {
  // —— 核查条件 ——
  const [edition, setEdition] = useState<Edition>(INITIAL_EDITION);
  const [position, setPosition] = useState<number>(INITIAL_POSITION);
  const [regionIndex, setRegionIndex] = useState<number>(0);
  const [zoom, setZoom] = useState<boolean>(false);

  // —— 加载到的当前版次原生色槽 ——
  const [target, setTarget] = useState<{ key: string; slots: Uint8Array } | null>(null);
  const [status, setStatus] = useState<string>('正在准备');
  const [fatal, setFatal] = useState<string | null>(null);

  // —— 最近一次红墨核查结论与读回计量 ——
  const [result, setResult] = useState<RedInkResult | null>(null);
  const [meterSnapshot, setMeterSnapshot] = useState<ReadbackSnapshot>(() => readbackMeter.snapshot());
  const [activity, setActivity] = useState<ActivityEntry[]>(() => [
    {
      id: 0,
      kind: 'system',
      text: `就绪：默认 ${INITIAL_EDITION} 版·${positionLabel(INITIAL_POSITION)}，第 1 区，正常观察倍率。`,
      at: nowTime(),
    },
  ]);

  const activityId = useRef(1);
  const screenRef = useRef<HTMLCanvasElement>(null);

  const targetKey = `${edition}-${position}`;
  const identity = `${targetKey}/r${regionIndex}`;
  const ready = target?.key === targetKey;
  const region = REGIONS[regionIndex];

  function log(kind: ActivityKind, text: string): void {
    const entry: ActivityEntry = { id: activityId.current++, kind, text, at: nowTime() };
    setActivity((prev) => [...prev.slice(-49), entry]);
  }

  // 加载当前版次 + 展位的原生色槽并绘制到实际画布（加载/绘制不产生核查读回）。
  useEffect(() => {
    let live = true;
    setStatus('正在准备');
    setFatal(null);
    loadPanelSlice(edition, position)
      .then((slots) => {
        if (!live) return;
        setTarget({ key: `${edition}-${position}`, slots });
        if (screenRef.current) drawSlots(screenRef.current, slots);
        setStatus('可核对');
      })
      .catch((err: unknown) => {
        if (live) {
          setFatal(`展牌加载失败：${err instanceof Error ? err.message : String(err)}`);
          setStatus('展牌暂不可用');
        }
      });
    return () => {
      live = false;
    };
  }, [edition, position]);

  function handleEditionChange(value: Edition): void {
    if (value === edition) return;
    setEdition(value);
    log('switch', `版次切换：${edition} 版 → ${value} 版（展位仍为${positionLabel(position)}）；统计区域不变，按新版原生色槽核查。`);
  }

  function handlePositionChange(value: number): void {
    if (value === position) return;
    setPosition(value);
    log('switch', `展位切换：${positionLabel(position)}（位置 ${position}）→ ${positionLabel(value)}（位置 ${value}）。`);
  }

  function handleRegionChange(value: number): void {
    if (value === regionIndex) return;
    setRegionIndex(value);
    log('switch', `核查区域切换：${regionLabel(regionIndex)} → ${regionLabel(value)}（固定原生矩形，不触发画布读回）。`);
  }

  function handleZoomChange(): void {
    setZoom((prev) => {
      const next = !prev;
      log('zoom', `观察倍率：${prev ? '放大 → 缩回正常倍率' : '正常 → 放大'}；仅改变显示尺寸，统计区域与红墨数不变。`);
      return next;
    });
  }

  // —— 红墨核查：只从实际 #screen 画布按所选区域读回 64×48，再数红墨 ——
  function inspect(): void {
    if (!ready || !target || !screenRef.current) return;
    try {
      // 唯一的统计路径画布读回：实际渲染的 #screen，区域矩形 getImageData，按次计入预算。
      const { rgba, entry } = readbackMeter.readCanvasRegion(screenRef.current, {
        canvasId: 'screen',
        x: region.x,
        y: region.y,
        width: region.w,
        height: region.h,
        context: {
          identity,
          targetKey,
          edition,
          position: String(position),
          regionIndex: String(regionIndex),
          zoomed: zoom ? '1' : '0',
        },
      });

      // 红墨数只认实际画布读回的区域 RGBA（精确 RGB 识别）。
      const redCount = countRedInRgba(rgba, region);

      // 与权威原生色槽交叉核验（不额外读画布）：不一致说明画布并非当前版次画面。
      const expected = countRedInSlots(target.slots, WIDTH, region);
      if (expected !== redCount) {
        throw new Error(
          `画布读回红墨数 ${redCount} 与当前版次原生色槽 ${expected} 不一致，画面可能未刷新`,
        );
      }

      const conclusion = buildRedInkResult({
        edition,
        position,
        regionIndex,
        redCount,
        zoomed: zoom,
      });
      setResult(conclusion);
      setMeterSnapshot(readbackMeter.snapshot());
      log(
        'check',
        `核查 ${identity}（${edition} 版·${positionLabel(position)}·${regionLabel(regionIndex)}` +
          `${zoom ? '·放大观察' : ''}）：红墨 ${redCount} 个原生像素；` +
          `本次读回 ${entry.pixels} px（区域 ${region.w}×${region.h}），累计 ${entry.cumulative}/${READBACK_BUDGET_PIXELS}。`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setFatal(`红墨核查失败：${message}`);
      log('error', `核查失败：${message}`);
    }
  }

  const statsText = result ? `${result.edition}-${result.position}/${result.regionIndex}/${result.redCount}` : '';
  const stale = result !== null && result.identity !== identity;

  return (
    <main className="desk" data-ready={ready ? targetKey : ''}>
      <header className="masthead">
        <h1>电子纸展牌红墨覆盖核查</h1>
        <p className="subtitle">
          192×96 纸白 / 黑墨 / 红墨三色槽 · 五个固定区域（64×48）按原生坐标读回 ·
          缩放只改观察不改统计 · 同区域红墨数只取决于当前版次原生色槽
        </p>
      </header>

      <section className="controls" aria-label="核查条件">
        <label className="control">
          <span className="control-label">版次</span>
          <select
            id="edition"
            value={edition}
            onChange={(e) => handleEditionChange(e.target.value as Edition)}
          >
            <option value="A">A 版</option>
            <option value="B">B 版</option>
          </select>
        </label>

        <label className="control">
          <span className="control-label">展位</span>
          <select id="panel" value={position} onChange={(e) => handlePositionChange(Number(e.target.value))}>
            {[0, 1, 2].map((i) => (
              <option key={i} value={i}>
                {positionLabel(i)}
              </option>
            ))}
          </select>
        </label>

        <label className="control">
          <span className="control-label">固定区域</span>
          <select id="region" value={regionIndex} onChange={(e) => handleRegionChange(Number(e.target.value))}>
            {REGIONS.map((r, i) => (
              <option key={i} value={i}>
                {regionLabel(i)}（{r.x},{r.y},{r.w},{r.h}）
              </option>
            ))}
          </select>
        </label>

        <button id="zoom" type="button" className="btn" onClick={handleZoomChange}>
          {zoom ? '缩回正常倍率' : '放大观察'}
        </button>
        <button id="inspect" type="button" className="btn primary" onClick={inspect} disabled={!ready}>
          检查红墨
        </button>
      </section>

      {fatal && (
        <p className="alert" role="alert" data-testid="fatal">
          {fatal}
        </p>
      )}

      <section className="board" aria-label="展牌画面">
        <figure className={`canvas-figure${zoom ? ' zoom' : ''}`}>
          <figcaption>
            模拟屏画面
            <span className="canvas-tag" id="screen-tag">
              {targetKey}
            </span>
            {zoom && <span className="canvas-tag zoom-tag">放大观察（统计区域不变）</span>}
          </figcaption>
          <canvas
            id="screen"
            ref={screenRef}
            width={WIDTH}
            height={HEIGHT}
            aria-label={`当前电子纸展牌画布 ${targetKey}`}
          />
          <p className="canvas-note">
            当前区域 {regionLabel(regionIndex)}：原生矩形 ({region.x},{region.y}) 起 {region.w}×{region.h} ={' '}
            {region.w * region.h} 像素
          </p>
        </figure>
      </section>

      <section className="actions" aria-label="核查结果">
        <p id="status" role="status" className={`status status-${ready ? 'ready' : 'busy'}`}>
          {status}
        </p>
        <output
          id="stats"
          className={`stats${result ? (stale ? ' stale' : ' fresh') : ''}`}
          aria-live="polite"
          data-key={result?.identity ?? ''}
          data-edition={result?.edition ?? ''}
          data-position={result?.position ?? ''}
          data-region={result?.regionIndex ?? ''}
          data-red={result?.redCount ?? ''}
          data-zoomed={result ? String(result.zoomed ? 1 : 0) : ''}
          data-seq={meterSnapshot.reads.length}
        >
          {result
            ? `${statsText} ＝ ${result.edition} 版·${positionLabel(result.position)}·${regionLabel(result.regionIndex)}` +
              `红墨 ${result.redCount} 个原生像素（${result.zoomed ? '放大观察下' : '正常倍率下'}核查，读回 ${result.regionPixels} px）` +
              (stale ? '｜该结果属于先前语境，重新检查后更新' : '')
            : '尚未检查'}
        </output>
      </section>

      <section className="side-grid">
        <ReadbackPanel snapshot={meterSnapshot} activity={activity} />
      </section>

      <footer className="footnote">
        读回预算上限 {READBACK_BUDGET_PIXELS.toLocaleString('en-US')} 原生像素：每次检查仅对 #screen 按固定区域
        getImageData({region.w}×{region.h}={region.w * region.h})，不再整块读回 192×96（{WIDTH * HEIGHT}）；
        覆盖、回查与换版重读均照计。验收以 800×640 空缓存 Chromium 逐次比对区域红墨真值、读回量与等待。
      </footer>
    </main>
  );
}
