/**
 * 红墨核查使用的五个固定区域（题目给定，原生像素坐标）。
 *
 * 四项依次为 x、y、宽、高；五个矩形均为 64×48 = 3072 原生像素。
 * 缩放只改变观察（CSS 显示尺寸），不改变这些统计区域：
 * 同一个区域的红墨数只与当前版次的原生色槽有关，放大或缩回都不能改它。
 */
export interface Region {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export const REGIONS: readonly Region[] = [
  { x: 0, y: 0, w: 64, h: 48 },
  { x: 32, y: 8, w: 64, h: 48 },
  { x: 72, y: 10, w: 64, h: 48 },
  { x: 112, y: 27, w: 64, h: 48 },
  { x: 128, y: 48, w: 64, h: 48 },
];

/** 每个区域的原生像素数（单次区域读回的记账量） */
export const REGION_PIXELS = REGIONS[0].w * REGIONS[0].h;

export function regionLabel(index: number): string {
  return `第 ${index + 1} 区`;
}
