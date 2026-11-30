/**
 * macOS Dock 风格连续指针距离 + 弹簧物理引擎（零外部依赖）。
 *
 * 设计参考：
 * - React Bits / Magic UI Dock 的连续指针距离放大曲线与弹簧阻尼思路
 * - 仅驱动 GPU 合成属性 `transform: translate3d(dx, dy, 0) scale(s)`，避免每帧触发布局回流
 */

export interface DockSpringConfig {
  /** 基础头像直径（px） */
  baseSize: number;
  /** 悬停中心最大放大倍数 */
  maxScale: number;
  /** 指针影响半径（px），超出此距离目标缩放为 1 */
  influenceRadius: number;
  /** 放大时相邻头像之间的额外呼吸间距（px） */
  extraSpacing: number;
  /** 最大上浮位移（px，正数表示向上抬升） */
  maxLift: number;
  /** 弹簧刚度 */
  stiffness: number;
  /** 弹簧阻尼 */
  damping: number;
  /** 弹簧质量 */
  mass: number;
}

export const DEFAULT_DOCK_SPRING: DockSpringConfig = {
  baseSize: 28,
  maxScale: 1.24,
  influenceRadius: 88,
  extraSpacing: 2,
  maxLift: 2,
  stiffness: 300,
  damping: 30,
  mass: 1,
};

export interface SpringState {
  scale: number;
  velocity: number;
}

export interface DockItemTransform {
  scale: number;
  translateX: number;
  translateY: number;
  zIndex: number;
}

/**
 * Hann 窗（cos²）平滑钟形曲线：
 * 在 distance = 0 和 distance = radius 处一阶导数均为 0，
 * 鼠标移入或离开影响区时完全没有折角或突跳。
 */
export function computeDockTargetScale(
  pointerX: number | null,
  itemCenterX: number,
  config: Pick<DockSpringConfig, "maxScale" | "influenceRadius"> = DEFAULT_DOCK_SPRING,
): number {
  if (pointerX === null || !Number.isFinite(pointerX) || !Number.isFinite(itemCenterX)) {
    return 1;
  }
  const distance = Math.abs(pointerX - itemCenterX);
  if (distance >= config.influenceRadius || config.influenceRadius <= 0) {
    return 1;
  }
  const cos = Math.cos((distance / config.influenceRadius) * (Math.PI / 2));
  const weight = cos * cos;
  return 1 + (config.maxScale - 1) * weight;
}

/**
 * 半隐式欧拉法推进单个弹簧一步（自动限制 dt 防止切后台后数值发散）。
 */
export function stepSpring(
  state: SpringState,
  target: number,
  dtSec: number,
  config: Pick<DockSpringConfig, "stiffness" | "damping" | "mass"> = DEFAULT_DOCK_SPRING,
): boolean {
  const dt = Math.min(Math.max(dtSec, 0.001), 0.032);
  const displacement = state.scale - target;
  const springForce = -config.stiffness * displacement;
  const dampingForce = -config.damping * state.velocity;
  const acceleration = (springForce + dampingForce) / config.mass;

  state.velocity += acceleration * dt;
  state.scale += state.velocity * dt;

  // 防止极端数值下出现负缩放
  if (state.scale < 0.8) {
    state.scale = 0.8;
    state.velocity = 0;
  }

  const settled = Math.abs(state.scale - target) < 0.0008 && Math.abs(state.velocity) < 0.002;
  if (settled) {
    state.scale = target;
    state.velocity = 0;
  }
  return !settled;
}

/**
 * 根据所有节点的当前弹簧缩放值，计算每个节点的 GPU transform（translateX / translateY / scale / zIndex）。
 *
 * 关键细节：
 * - 以放大权重质心作为锚点，使指针正下方的头像保持原地放大、不会在鼠标下“漂移”；
 * - 左移总量受 `maxLeftPull` 限制，确保最左侧头像在 `scrollLeft = 0` 时不会被容器左边缘裁切；
 * - 相邻头像之间的视觉间距严格不重叠。
 */
export function computeDockTransforms(
  scales: readonly number[],
  maxLeftPull: number,
  config: Pick<DockSpringConfig, "baseSize" | "maxScale" | "extraSpacing" | "maxLift"> = DEFAULT_DOCK_SPRING,
): DockItemTransform[] {
  const n = scales.length;
  if (n === 0) return [];

  const extras = new Array<number>(n);
  const cumCenters = new Array<number>(n);
  let running = 0;
  let weightedSum = 0;
  let weightTotal = 0;

  for (let i = 0; i < n; i += 1) {
    const delta = Math.max(0, scales[i] - 1);
    const extra = delta * (config.baseSize + config.extraSpacing);
    extras[i] = extra;
    const centerShift = running + extra / 2;
    cumCenters[i] = centerShift;
    running += extra;

    if (delta > 0.0001) {
      weightedSum += delta * centerShift;
      weightTotal += delta;
    }
  }

  const idealAnchor = weightTotal > 0 ? weightedSum / weightTotal : 0;
  const clampedPull = Math.max(0, maxLeftPull);
  const anchor = Math.min(idealAnchor, clampedPull);
  const scaleSpan = Math.max(0.01, config.maxScale - 1);

  const result = new Array<DockItemTransform>(n);
  for (let i = 0; i < n; i += 1) {
    const scale = scales[i];
    const progress = Math.max(0, Math.min(1.2, (scale - 1) / scaleSpan));
    result[i] = {
      scale,
      translateX: cumCenters[i] - anchor,
      translateY: -config.maxLift * progress,
      zIndex: Math.round(progress * 20),
    };
  }
  return result;
}

/**
 * 点击靠近左右可视边缘的头像时，计算需要自动微调的 scrollLeft，
 * 让后面（或前面）未露出的头像顺滑探出头，提示用户这里可以横向滚动。
 * 若无需滚动则返回 null。
 */
export function computeRevealScrollLeft({
  itemLeft,
  itemWidth,
  scrollLeft,
  clientWidth,
  scrollWidth,
  peekMargin = 48,
}: {
  itemLeft: number;
  itemWidth: number;
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
  peekMargin?: number;
}): number | null {
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  if (maxScroll <= 4 || clientWidth <= 0) return null;

  const effectivePeek = Math.min(peekMargin, Math.max(0, (clientWidth - itemWidth) / 2));
  const itemRight = itemLeft + itemWidth;
  const viewLeft = scrollLeft;
  const viewRight = scrollLeft + clientWidth;

  if (itemRight > viewRight - effectivePeek && scrollLeft < maxScroll - 1) {
    const next = Math.min(maxScroll, itemRight - clientWidth + effectivePeek);
    return Math.abs(next - scrollLeft) > 1 ? Math.round(next) : null;
  }

  if (itemLeft < viewLeft + effectivePeek && scrollLeft > 1) {
    const next = Math.max(0, itemLeft - effectivePeek);
    return Math.abs(next - scrollLeft) > 1 ? Math.round(next) : null;
  }

  return null;
}
