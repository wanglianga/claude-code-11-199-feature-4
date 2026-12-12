import { AREA, type Edition, type PositionIndex } from './imaging';

/**
 * 展牌版次与展位数据加载。
 *
 * 随题合成数据中：
 *   panels/A.raw = A 版三份切片：东厅(0) / 弧廊(1) / 北门(2)
 *   panels/B.raw = B 版三份切片
 * 每个切片 192×96 = 18432 字节，一字节一个原生色号。
 */

/** 静态资源前缀：跟随 Vite base（构建为 './'，开发为 '/'）。 */
const PANEL_BASE = `${import.meta.env.BASE_URL}panels/`;

const bundleCache = new Map<Edition, Promise<Uint8Array>>();

/** 读取整份 <edition>.raw（3 × 192×96），带缓存，避免重复网络读回。 */
export function loadEditionBundle(edition: Edition): Promise<Uint8Array> {
  const cached = bundleCache.get(edition);
  if (cached) return cached;
  const promise = fetch(`${PANEL_BASE}${edition}.raw`)
    .then((response) => {
      if (!response.ok) throw new Error(`展牌资料不可用：${edition}.raw (${response.status})`);
      return response.arrayBuffer();
    })
    .then((buffer) => new Uint8Array(buffer));
  bundleCache.set(edition, promise);
  return promise;
}

/** 取某版次某展位的原生色槽切片（拷贝，调用方可自由使用）。 */
export async function loadPanelSlice(
  edition: Edition,
  position: PositionIndex | number,
): Promise<Uint8Array> {
  const bundle = await loadEditionBundle(edition);
  const start = position * AREA;
  if (start + AREA > bundle.length) {
    throw new Error(`展位切片越界：${edition}.raw#${position}`);
  }
  return bundle.slice(start, start + AREA);
}
