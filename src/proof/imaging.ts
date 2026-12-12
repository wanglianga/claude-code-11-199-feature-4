/**
 * 电子纸屏原生几何与色槽定义。
 *
 * 展牌为 192×96 的三色合成色槽：
 *   0 = 纸白（paper）
 *   1 = 黑墨（black ink）
 *   2 = 红墨（red ink）
 *
 * 画布 backing store 与色槽一一对应（1 个色槽 = 1 个原生像素）。
 * 红墨核查只从实际画布按固定区域读回，缩放仅改变 CSS 观察尺寸，不改变统计区域。
 */
export const WIDTH = 192;
export const HEIGHT = 96;
export const AREA = WIDTH * HEIGHT;

/** 色槽值 */
export type Slot = 0 | 1 | 2;
export const PAPER: Slot = 0;
export const BLACK: Slot = 1;
export const RED: Slot = 2;

/** 色槽 -> 画布 RGBA 调色板（与随题合成数据的渲染一致） */
export const PALETTE: ReadonlyArray<readonly [number, number, number, number]> = [
  [247, 244, 231, 255], // 纸白
  [23, 29, 26, 255], // 黑墨
  [164, 36, 46, 255], // 红墨
];

/** 红墨在模拟屏上的精确 RGB（核查按精确色值识别，非近似） */
export const RED_RGB = { r: PALETTE[RED][0], g: PALETTE[RED][1], b: PALETTE[RED][2] } as const;

/** 版次 */
export type Edition = 'A' | 'B';

/** 展位索引：与 panels/<edition>.raw 中每 18432 字节一切片对应 */
export type PositionIndex = 0 | 1 | 2;

export interface PositionMeta {
  readonly value: PositionIndex;
  readonly label: string;
  readonly short: string;
}

/** 0 东厅 / 1 弧廊 / 2 北门 */
export const POSITIONS: readonly PositionMeta[] = [
  { value: 0, label: '东厅', short: '东厅' },
  { value: 1, label: '弧廊', short: '弧廊' },
  { value: 2, label: '北门', short: '北门' },
];

export function positionLabel(index: number): string {
  return POSITIONS.find((p) => p.value === index)?.label ?? `位置${index}`;
}

/**
 * 把色槽数组绘制到 192×96 画布（按原生坐标，不做任何观察倍率变换）。
 */
export function drawSlots(canvas: HTMLCanvasElement, slots: Uint8Array): void {
  if (slots.length !== AREA) {
    throw new Error(`色槽长度 ${slots.length} 与画布像素数 ${AREA} 不一致`);
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('无法获取 2D 画布上下文');
  const image = ctx.createImageData(WIDTH, HEIGHT);
  for (let i = 0; i < AREA; i += 1) {
    const color = PALETTE[slots[i] as Slot] ?? PALETTE[PAPER];
    image.data[i * 4] = color[0];
    image.data[i * 4 + 1] = color[1];
    image.data[i * 4 + 2] = color[2];
    image.data[i * 4 + 3] = color[3];
  }
  ctx.putImageData(image, 0, 0);
}
