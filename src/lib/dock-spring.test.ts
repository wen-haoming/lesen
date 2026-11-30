import { describe, expect, it } from "vitest";
import {
  DEFAULT_DOCK_SPRING,
  computeDockTargetScale,
  computeDockTransforms,
  computeRevealScrollLeft,
  stepSpring,
} from "./dock-spring";

describe("dock-spring", () => {
  it("computes smooth bell-curve target scale centered at pointer", () => {
    const center = computeDockTargetScale(100, 100);
    const near = computeDockTargetScale(100, 130);
    const far = computeDockTargetScale(100, 165);
    const outside = computeDockTargetScale(100, 210);

    expect(center).toBeCloseTo(DEFAULT_DOCK_SPRING.maxScale, 4);
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(1);
    expect(outside).toBe(1);
    expect(computeDockTargetScale(null, 100)).toBe(1);
  });

  it("converges spring smoothly to target without diverging on large dt", () => {
    const state = { scale: 1, velocity: 0 };
    let active = true;
    for (let i = 0; i < 180 && active; i += 1) {
      active = stepSpring(state, DEFAULT_DOCK_SPRING.maxScale, 1 / 60);
    }
    expect(active).toBe(false);
    expect(state.scale).toBeCloseTo(DEFAULT_DOCK_SPRING.maxScale, 3);
    expect(state.velocity).toBe(0);

    // 模拟切后台回来超大 dt（1 秒）时仍保持稳定
    const spike = { scale: 1, velocity: 0 };
    stepSpring(spike, DEFAULT_DOCK_SPRING.maxScale, 1.0);
    expect(Number.isFinite(spike.scale)).toBe(true);
    expect(spike.scale).toBeGreaterThan(1);
    expect(spike.scale).toBeLessThan(1.4);
  });

  it("keeps hovered middle item anchored and pushes neighbors symmetrically without overlap", () => {
    const scales = [1, 1.1, DEFAULT_DOCK_SPRING.maxScale, 1.1, 1];
    const transforms = computeDockTransforms(scales, 100);

    // 中心项几乎不动，左右邻项对称向两侧让位
    expect(Math.abs(transforms[2].translateX)).toBeLessThan(0.01);
    expect(transforms[0].translateX).toBeLessThan(0);
    expect(transforms[4].translateX).toBeGreaterThan(0);
    expect(transforms[0].translateX).toBeCloseTo(-transforms[4].translateX, 4);
    expect(transforms[2].translateY).toBeCloseTo(-DEFAULT_DOCK_SPRING.maxLift, 3);
    expect(transforms[2].zIndex).toBeGreaterThan(transforms[1].zIndex);
  });

  it("clamps left shift so the first item never clips past the left edge", () => {
    const scales = [DEFAULT_DOCK_SPRING.maxScale, 1.12, 1, 1];
    const transforms = computeDockTransforms(scales, 4);
    const firstHalfExtra =
      ((scales[0] - 1) * (DEFAULT_DOCK_SPRING.baseSize + DEFAULT_DOCK_SPRING.extraSpacing)) / 2;
    expect(transforms[0].translateX - firstHalfExtra).toBeGreaterThanOrEqual(-4.001);
  });

  it("nudges scroll forward when clicking near the right edge with more items ahead", () => {
    const next = computeRevealScrollLeft({
      itemLeft: 170,
      itemWidth: 28,
      scrollLeft: 0,
      clientWidth: 200,
      scrollWidth: 400,
      peekMargin: 48,
    });
    expect(next).toBe(46);

    // 居中项无需滚动
    expect(
      computeRevealScrollLeft({
        itemLeft: 86,
        itemWidth: 28,
        scrollLeft: 0,
        clientWidth: 200,
        scrollWidth: 400,
        peekMargin: 48,
      }),
    ).toBeNull();

    // 靠近左边缘且左侧仍有隐藏项时自动往回探出
    const prev = computeRevealScrollLeft({
      itemLeft: 110,
      itemWidth: 28,
      scrollLeft: 100,
      clientWidth: 200,
      scrollWidth: 400,
      peekMargin: 48,
    });
    expect(prev).toBe(62);
  });
});
