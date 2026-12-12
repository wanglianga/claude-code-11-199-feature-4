import { RED_RGB, type Slot, RED } from './imaging';
import { REGIONS, type Region } from './regions';

/**
 * 一次红墨核查的结论。
 *
 * 数量只来自「当前版次原生色槽」在固定区域内的红墨像素：
 * 观察倍率（放大/缩回）只改 CSS 显示，不参与统计，因此同版同区域回查必须得到同值；
 * 换版后区域不变，按新版原生色槽重新核查，数量随版次变化。
 */
export interface RedInkResult {
  /** 核查身份：`<版次>-<展位>/r<区域序号0起>`，与基线 stats 契约对齐 */
  readonly identity: string;
  readonly edition: 'A' | 'B';
  readonly position: number;
  /** 区域序号（0–4，对应第 1–5 区） */
  readonly regionIndex: number;
  readonly region: Region;
  /** 区域内红墨原生像素数（本次核查结论） */
  readonly redCount: number;
  /** 区域原生像素总数（64×48 = 3072） */
  readonly regionPixels: number;
  /** 本次核查时是否处于放大观察（仅记录，不影响数量） */
  readonly zoomed: boolean;
}

/**
 * 在一段区域 RGBA 读回数据中统计红墨像素。
 * 按模拟屏红墨的精确 RGB (164,36,46) 识别；数据来自 getImageData 的区域矩形，
 * 逐行长度为 region.w。
 */
export function countRedInRgba(
  rgba: Uint8ClampedArray,
  region: Region,
): number {
  const expectedLength = region.w * region.h * 4;
  if (rgba.length !== expectedLength) {
    throw new Error(
      `区域读回数据长度 ${rgba.length} 与 ${region.w}×${region.h}×4=${expectedLength} 不一致`,
    );
  }
  let count = 0;
  const total = region.w * region.h;
  for (let i = 0; i < total; i += 1) {
    const offset = i * 4;
    if (
      rgba[offset] === RED_RGB.r &&
      rgba[offset + 1] === RED_RGB.g &&
      rgba[offset + 2] === RED_RGB.b
    ) {
      count += 1;
    }
  }
  return count;
}

/**
 * 直接在权威原生色槽上统计某区域红墨（用于加载阶段预检/交叉核验，
 * 不经过画布，因此不计入画布读回预算）。
 */
export function countRedInSlots(slots: Uint8Array, width: number, region: Region): number {
  let count = 0;
  for (let y = region.y; y < region.y + region.h; y += 1) {
    for (let x = region.x; x < region.x + region.w; x += 1) {
      if (slots[y * width + x] === (RED as Slot)) count += 1;
    }
  }
  return count;
}

export function buildRedInkResult(input: {
  edition: 'A' | 'B';
  position: number;
  regionIndex: number;
  redCount: number;
  zoomed: boolean;
}): RedInkResult {
  const region = REGIONS[input.regionIndex];
  return {
    identity: `${input.edition}-${input.position}/r${input.regionIndex}`,
    edition: input.edition,
    position: input.position,
    regionIndex: input.regionIndex,
    region,
    redCount: input.redCount,
    regionPixels: region.w * region.h,
    zoomed: input.zoomed,
  };
}
