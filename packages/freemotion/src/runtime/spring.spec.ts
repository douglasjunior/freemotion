import { measureSpring, spring, type MeasureSpringOptions, type SpringOptions } from './spring.js';


const fps = 30;

describe('spring', () => {
  // The expected values come from Remotion 4, so compositions moved from it look the same.
  it.each<[Partial<SpringOptions>, number]>([
    [{ frame: 1 }, 0.049415108045],
    [{ frame: 6 }, 0.849425634855],
    [{ frame: 15 }, 1.074590566595],
    [{ frame: 10, config: { damping: 20 } }, 0.845412695495],
    [{ frame: 10, config: { damping: 200 } }, 0.845412695495],
    [{ frame: 20, config: { damping: 12, mass: 2, stiffness: 50 } }, 1.073943422667],
    [{ frame: 15, durationInFrames: 40 }, 1.161649921659],
    [{ frame: 40, durationInFrames: 40 }, 0.996846419473],
    [{ frame: 15, durationInFrames: 40, durationRestThreshold: 0.001 }, 1.085662502175],
    [{ frame: 15, durationInFrames: 60, config: { damping: 200 } }, 0.570968636770],
    [{ frame: 10, reverse: true }, 1.002289494008],
    [{ frame: 10, reverse: true, delay: 5, durationInFrames: 30 }, 0.976425099575],
    [{ frame: 2, fps: 10 }, 0.492353019699],
  ])('matches Remotion with %j', (options, expected) => {
    expect(spring({ frame: 0, fps, ...options })).toBeCloseTo(expected, 10);
  });

  it('rests at `from` until it starts', () => {
    expect(spring({ frame: 0, fps })).toBe(0);
    expect(spring({ frame: -5, fps, from: 3, to: 7 })).toBe(3);
    expect(spring({ frame: 9, fps, delay: 10 })).toBe(0);
  });

  it('settles on `to`', () => {
    expect(spring({ frame: 300, fps })).toBeCloseTo(1, 4);
    expect(spring({ frame: 300, fps, from: 10, to: -10 })).toBeCloseTo(-10, 3);
  });

  it.each([20, 50, 200, 1000])('stays on `to` long after settling with damping %d', (damping) => {
    expect(spring({ frame: 10_000, fps, config: { damping } })).toBe(1);
    expect(spring({ frame: 1_000_000, fps, config: { damping } })).toBe(1);
  });

  it('goes past the target unless it is clamped', () => {
    const peak = (overshootClamping: boolean) => Math.max(
      ...Array.from({ length: 90 }, (_, frame) => spring({ frame, fps, config: { damping: 5, overshootClamping } })),
    );
    expect(peak(false)).toBeGreaterThan(1.1);
    expect(peak(true)).toBe(1);
  });

  it('clamps at the target when moving down', () => {
    const lowest = Math.min(
      ...Array.from({ length: 90 }, (_, frame) => spring({ frame, fps, from: 5, to: -5, config: { damping: 5, overshootClamping: true } })),
    );
    expect(lowest).toBe(-5);
  });

  it('delays the start', () => {
    expect(spring({ frame: 25, fps, delay: 10 })).toBe(spring({ frame: 15, fps }));
    expect(spring({ frame: 25, fps, delay: 10, durationInFrames: 40 })).toBe(spring({ frame: 15, fps, durationInFrames: 40 }));
  });

  it('returns exactly `to` after durationInFrames', () => {
    expect(spring({ frame: 40, fps, durationInFrames: 40, to: 100 })).not.toBe(100);
    expect(spring({ frame: 41, fps, durationInFrames: 40, to: 100 })).toBe(100);
  });

  it('plays from `to` to `from` in reverse', () => {
    expect(spring({ frame: 0, fps, reverse: true })).toBeCloseTo(1, 2);
    expect(spring({ frame: measureSpring({ fps }), fps, reverse: true })).toBe(0);
    expect(spring({ frame: 40, fps, reverse: true, durationInFrames: 40 })).toBe(0);
  });

  it('uses the default of an option set to undefined', () => {
    expect(spring({ frame: 6, fps, config: { damping: undefined } })).toBe(spring({ frame: 6, fps }));
  });

  it.each<[string, Partial<SpringOptions>]>([
    ['frame', { frame: NaN }],
    ['fps', { fps: 0 }],
    ['damping', { config: { damping: 0 } }],
    ['mass', { config: { mass: 0 } }],
    ['stiffness', { config: { stiffness: -1 } }],
    ['durationInFrames', { durationInFrames: 0 }],
    ['durationInFrames', { durationInFrames: Infinity }],
  ])('rejects an invalid %s: %j', (name, options) => {
    expect(() => spring({ frame: 1, fps, ...options })).toThrow(name);
  });
});

describe('measureSpring', () => {
  it.each<[Partial<MeasureSpringOptions>, number]>([
    [{}, 28],
    [{ fps: 60 }, 56],
    [{ threshold: 0.05 }, 16],
    [{ config: { damping: 5 } }, 62],
    [{ config: { damping: 200 } }, 23],
    [{ config: { damping: 1, mass: 3, stiffness: 20 } }, 889],
  ])('matches Remotion with %j', (options, expected) => {
    expect(measureSpring({ fps, ...options })).toBe(expected);
  });

  it('rejects a threshold that is never reached', () => {
    expect(() => measureSpring({ fps, threshold: 0 })).toThrow('threshold');
  });
});
