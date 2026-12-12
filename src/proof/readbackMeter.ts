import { REGION_PIXELS } from './regions';

/**
 * 画布读回预算计量（红墨核查版）。
 *
 * 题目约束：从导航到最后一个结果，为统计而从「实际画布」累计读回的原生像素
 * 最多 40000 个，覆盖与重复读取都计入（同一区域回查、换版后重读都照常累计）。
 *
 * 旧台缺陷：每点一个小区都 getImageData(0,0,192,96) 把整块画面读回来，
 * 单次 18432 原生像素；本修订只对实际的 #screen 画布按所选固定区域执行
 * getImageData(x,y,64,48)，单次 3072 原生像素。
 * 题面 7 次核查合计 7 × 3072 = 21504，低于 40000 上限并保留余量。
 * 切换区域 / 版次 / 放大缩回本身不触发任何画布读回。
 */
export const READBACK_BUDGET_PIXELS = 40_000;
export const READBACK_READ_PIXELS = REGION_PIXELS; // 单次区域读回 64×48

export interface ReadbackContext {
  /** 核查身份，如 A-0/r0 */
  readonly identity?: string;
  readonly targetKey?: string;
  readonly edition?: string;
  readonly position?: string;
  /** 区域序号 0–4 */
  readonly regionIndex?: string;
  /** 本次核查时是否处于放大观察 */
  readonly zoomed?: string;
}

export interface ReadbackEntry {
  readonly seq: number;
  readonly purpose: 'red-ink-inspect';
  readonly canvasId: string;
  /** 本次 getImageData 的源矩形（原生坐标） */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** 本次读回的原生像素数（= width*height，覆盖/重复也按此累计） */
  readonly pixels: number;
  /** 计入本次后的累计像素 */
  readonly cumulative: number;
  readonly context: ReadbackContext;
  readonly at: string;
}

export interface ReadbackSnapshot {
  readonly budget: number;
  readonly totalPixels: number;
  readonly remaining: number;
  readonly reads: ReadbackEntry[];
}

export class ReadbackBudgetExceededError extends Error {
  constructor(readonly attempted: number, readonly limit: number) {
    super(`画布读回预算超限：本次后累计 ${attempted} > ${limit}`);
    this.name = 'ReadbackBudgetExceededError';
  }
}

class ReadbackMeter {
  private total = 0;
  private entries: ReadbackEntry[] = [];
  private seq = 0;

  /**
   * 从真实画布按区域矩形读回原生像素。所有红墨统计用的回读都必须经过这里，
   * 以便预算与读回轨迹可审计。缩放不改读回矩形：始终使用区域的原生坐标与尺寸。
   */
  readCanvasRegion(
    canvas: HTMLCanvasElement,
    options: {
      canvasId: string;
      x: number;
      y: number;
      width: number;
      height: number;
      context?: ReadbackContext;
    },
  ): { rgba: Uint8ClampedArray; entry: ReadbackEntry } {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error(`无法读取画布 #${options.canvasId} 的 2D 上下文`);
    const image = ctx.getImageData(options.x, options.y, options.width, options.height);
    const pixels = options.width * options.height;
    const cumulative = this.total + pixels;
    if (cumulative > READBACK_BUDGET_PIXELS) {
      throw new ReadbackBudgetExceededError(cumulative, READBACK_BUDGET_PIXELS);
    }
    this.total = cumulative;
    this.seq += 1;
    const entry: ReadbackEntry = {
      seq: this.seq,
      purpose: 'red-ink-inspect',
      canvasId: options.canvasId,
      x: options.x,
      y: options.y,
      width: options.width,
      height: options.height,
      pixels,
      cumulative,
      context: options.context ?? {},
      at: new Date().toISOString(),
    };
    this.entries.push(entry);
    return { rgba: image.data, entry };
  }

  snapshot(): ReadbackSnapshot {
    return {
      budget: READBACK_BUDGET_PIXELS,
      totalPixels: this.total,
      remaining: READBACK_BUDGET_PIXELS - this.total,
      reads: this.entries.map((e) => ({ ...e, context: { ...e.context } })),
    };
  }

  /** 仅用于测试/重开场景重置计量（页面刷新本来就会重建）。 */
  reset(): void {
    this.total = 0;
    this.entries = [];
    this.seq = 0;
  }

  get totalPixels(): number {
    return this.total;
  }

  get readCount(): number {
    return this.entries.length;
  }
}

/** 应用级单例：整个页面会话共享同一份读回预算账。 */
export const readbackMeter = new ReadbackMeter();

/** 挂到 window 上，供 800×640 Chromium 验收脚本与外部检查读取。 */
export interface ProofReadbackHook {
  readonly budget: number;
  readonly snapshot: () => ReadbackSnapshot;
  readonly reset: () => void;
}

export function installReadbackHook(): ProofReadbackHook {
  const hook: ProofReadbackHook = {
    budget: READBACK_BUDGET_PIXELS,
    snapshot: () => readbackMeter.snapshot(),
    reset: () => readbackMeter.reset(),
  };
  (window as unknown as { __proofReadback?: ProofReadbackHook }).__proofReadback = hook;
  return hook;
}
