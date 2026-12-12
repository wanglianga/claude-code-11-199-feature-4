import type { ReadbackSnapshot } from '../proof/readbackMeter';
import type { ActivityEntry } from '../proof/activity';
import { REGIONS, regionLabel } from '../proof/regions';

/** 读回预算与逐次区域读回轨迹 + 操作轨迹（放大/缩回、换区、换版）。 */
export function ReadbackPanel({
  snapshot,
  activity,
}: {
  snapshot: ReadbackSnapshot;
  activity: readonly ActivityEntry[];
}) {
  const over = snapshot.totalPixels > snapshot.budget;
  return (
    <section className="card" aria-labelledby="readback-title">
      <h2 id="readback-title">画布读回预算</h2>
      <output
        id="readback-meter"
        className={over ? 'meter over' : 'meter'}
        data-total={snapshot.totalPixels}
        data-budget={snapshot.budget}
        data-remaining={snapshot.remaining}
        data-reads={snapshot.reads.length}
      >
        累计读回 {snapshot.totalPixels} / {snapshot.budget} 原生像素（{snapshot.reads.length} 次
        × 64×48 = {64 * 48}）
      </output>
      <progress
        id="readback-progress"
        max={snapshot.budget}
        value={Math.min(snapshot.totalPixels, snapshot.budget)}
        aria-label="读回预算使用情况"
      />
      <ol id="readback-log" className="log readback-log" aria-label="画布读回明细">
        {snapshot.reads.length === 0 && <li className="empty">尚未从画布读回（点击「检查红墨」后按区域记账）</li>}
        {snapshot.reads.map((r) => (
          <li
            key={r.seq}
            data-seq={r.seq}
            data-canvas={r.canvasId}
            data-x={r.x}
            data-y={r.y}
            data-pixels={r.pixels}
            data-cumulative={r.cumulative}
            data-region={r.context.regionIndex ?? ''}
            data-zoomed={r.context.zoomed ?? ''}
          >
            <span className="log-seq">#{r.seq}</span>
            <span className="log-body">
              {r.context.identity ? <code>{r.context.identity}</code> : '红墨核查'} → <code>#{r.canvasId}</code>{' '}
              getImageData({r.x},{r.y},{r.width},{r.height})＝{r.pixels} px
              {r.context.regionIndex !== undefined ? `（${regionLabel(Number(r.context.regionIndex))}）` : ''}
              {r.context.zoomed === '1' ? ' · 放大观察' : ''}，累计 {r.cumulative}
            </span>
          </li>
        ))}
      </ol>
      <h2 className="activity-title">操作轨迹（换区 / 放大缩回 / 换版）</h2>
      <ol id="activity-log" className="log activity-log" aria-label="操作轨迹">
        {activity.map((a) => (
          <li key={a.id} data-kind={a.kind} className={`activity-${a.kind}`}>
            <span className="log-time">{a.at}</span>
            <span className="log-body">{a.text}</span>
          </li>
        ))}
      </ol>
      <p className="card-foot">
        五个固定区域（原生像素矩形）：
        {REGIONS.map((r, i) => `${regionLabel(i)} (${r.x},${r.y},${r.w},${r.h})`).join('；')}
      </p>
    </section>
  );
}
