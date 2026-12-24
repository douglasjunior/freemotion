import { spring } from './spring.js';


const fps = 30;

describe('spring', () => {
  it('rests at `from` until it starts', () => {
    expect(spring({ frame: 0, fps })).toBe(0);
    expect(spring({ frame: -5, fps, from: 3, to: 7 })).toBe(3);
    expect(spring({ frame: 9, fps, delay: 10 })).toBe(0);
  });

  it('settles on `to`', () => {
    expect(spring({ frame: 300, fps })).toBeCloseTo(1, 4);
    expect(spring({ frame: 300, fps, from: 10, to: -10 })).toBeCloseTo(-10, 3);
  });

  it('overshoots when under-damped and not when clamped', () => {
    const frames = Array.from({ length: 90 }, (_, frame) => frame);
    const free = Math.max(...frames.map(frame => spring({ frame, fps, config: { damping: 5 } })));
    const clamped = Math.max(...frames.map(frame => spring({ frame, fps, config: { damping: 5, overshootClamping: true } })));
    expect(free).toBeGreaterThan(1.1);
    expect(clamped).toBeLessThanOrEqual(1);
  });

  it('never overshoots when critically or over-damped', () => {
    // Critical damping: damping = 2 * sqrt(stiffness * mass).
    for (const damping of [20, 40]) {
      let previous = 0;
      for (let frame = 1; frame < 120; frame++) {
        const value = spring({ frame, fps, config: { damping } });
        expect(value).toBeLessThanOrEqual(1 + 1e-9);
        expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = value;
      }
    }
  });

  it('matches the analytic solution of the damped oscillator', () => {
    // m = 1, k = 100, c = 10 → ω0 = 10, ζ = 0.5, ωd = 10·√0.75.
    const t = 0.25;
    const omegaD = 10 * Math.sqrt(0.75);
    const expected = 1 - Math.exp(-5 * t) * (Math.cos(omegaD * t) + (5 / omegaD) * Math.sin(omegaD * t));
    expect(spring({ frame: t * fps, fps })).toBeCloseTo(expected, 10);
  });

  it('stays finite and on target long after an over-damped spring has settled', () => {
    for (const damping of [50, 100, 200, 1000]) {
      for (const frame of [448, 895, 1859, 10_000, 1_000_000]) {
        const value = spring({ frame, fps: 60, config: { damping } });
        expect(Number.isFinite(value), `damping ${damping}, frame ${frame}: ${value}`).toBe(true);
      }
      expect(spring({ frame: 10_000, fps: 60, config: { damping } })).toBeCloseTo(1, 6);
      expect(spring({ frame: 1_000_000, fps: 60, from: 10, to: -10, config: { damping } })).toBe(-10);
    }
  });

  it('matches the cosh/sinh form of the over-damped solution while that form is finite', () => {
    for (const damping of [21, 30, 50, 200, 1000]) {
      // m = 1, k = 100 → ω0 = 10, ζω0 = c / 2.
      const decay = damping / 2;
      const omegaD = Math.sqrt(decay * decay - 100);
      for (let frame = 1; frame <= 60; frame++) {
        const t = frame / 60;
        const expected = 1 - Math.exp(-decay * t) * (Math.cosh(omegaD * t) + (decay / omegaD) * Math.sinh(omegaD * t));
        expect(Math.abs(spring({ frame, fps: 60, config: { damping } }) - expected)).toBeLessThan(1e-9);
      }
    }
  });

  it('is continuous around critical damping', () => {
    for (let frame = 1; frame <= 120; frame++) {
      const critical = spring({ frame, fps, config: { damping: 20 } });
      for (const damping of [20 - 1e-10, 20 + 1e-14, 20 + 1e-10]) {
        expect(Math.abs(spring({ frame, fps, config: { damping } }) - critical)).toBeLessThan(1e-9);
      }
    }
  });

  it('keeps moving with extreme damping', () => {
    // Without inertia worth mentioning, the offset decays as exp(-(k / c) * t): here, exp(-1).
    expect(spring({ frame: 1e10 * fps, fps, config: { damping: 1e12 } })).toBeCloseTo(1 - Math.exp(-1), 9);
  });

  it('delays the start', () => {
    expect(spring({ frame: 25, fps, delay: 10 })).toBe(spring({ frame: 15, fps }));
  });

  describe('durationInFrames', () => {
    const configs = [
      { damping: 10 }, { damping: 1 }, { damping: 5, overshootClamping: true }, { damping: 20 },
      { damping: 200 }, { damping: 1000 }, { damping: 15, mass: 3, stiffness: 40 },
    ];

    it('settles on the requested frame', () => {
      for (const config of configs) {
        for (const durationInFrames of [10, 45, 600]) {
          const offsetAt = (frame: number) => Math.abs(spring({ frame, fps, config, durationInFrames }) - 1);
          // In steps of 0.1% of the duration, so that no wobble falls between two samples.
          const before = Array.from({ length: 200 }, (_, i) => offsetAt(durationInFrames * (0.8 + i / 1000)));
          const after = Array.from({ length: 2000 }, (_, i) => offsetAt(durationInFrames * (1 + i / 1000)));
          const label = `${JSON.stringify(config)} in ${durationInFrames}`;
          expect(offsetAt(0), label).toBe(1);
          expect(Math.max(...before), label).toBeGreaterThan(0.005);
          expect(Math.max(...after), label).toBeLessThanOrEqual(0.005);
        }
      }
    });

    it('measures the natural duration from the first frame that stays within 0.5% of the travel', () => {
      for (const config of configs) {
        const frames = Array.from({ length: 6000 }, (_, frame) => spring({ frame, fps, config }));
        const natural = frames.findLastIndex(value => Math.abs(value - 1) > 0.005) + 1;
        // Asking for the natural duration changes nothing.
        for (const frame of [1, 7, natural]) {
          expect(spring({ frame, fps, config, durationInFrames: natural })).toBeCloseTo(spring({ frame, fps, config }), 12);
        }
      }
    });

    it('does not depend on the size or the direction of the travel', () => {
      for (const frame of [1, 12, 30, 80]) {
        const progress = spring({ frame, fps, durationInFrames: 30 });
        expect(spring({ frame, fps, durationInFrames: 30, from: 500, to: -500 })).toBeCloseTo(500 - 1000 * progress, 9);
      }
    });

    it('starts counting after the delay', () => {
      expect(spring({ frame: 10, fps, delay: 10, durationInFrames: 30 })).toBe(0);
      expect(spring({ frame: 25, fps, delay: 10, durationInFrames: 30 })).toBe(spring({ frame: 15, fps, durationInFrames: 30 }));
    });

    it('never passes the target when clamped', () => {
      for (let frame = 0; frame < 120; frame++) {
        expect(spring({ frame, fps, config: { damping: 3, overshootClamping: true }, durationInFrames: 40 })).toBeLessThanOrEqual(1);
      }
    });

    it('gives the same value for a frame in any order', () => {
      const at = (frame: number) => spring({ frame, fps, config: { damping: 7 }, durationInFrames: 50 });
      const forwards = Array.from({ length: 80 }, (_, frame) => at(frame));
      const backwards = Array.from({ length: 80 }, (_, i) => at(79 - i)).reverse();
      expect(backwards).toEqual(forwards);
    });

    it('rejects durations that are not positive and finite', () => {
      for (const durationInFrames of [0, -1, NaN, Infinity]) {
        expect(() => spring({ frame: 0, fps, durationInFrames })).toThrow(/durationInFrames/);
      }
    });

    it('rejects a spring that never settles', () => {
      for (const overshootClamping of [false, true]) {
        expect(() => spring({ frame: 0, fps, config: { damping: 0, overshootClamping }, durationInFrames: 30 })).toThrow(/never settles/);
      }
      expect(Number.isFinite(spring({ frame: 1000, fps, config: { damping: 0 } }))).toBe(true);
    });
  });

  it('rejects impossible configs', () => {
    expect(() => spring({ frame: 1, fps: 0 })).toThrow();
    expect(() => spring({ frame: 1, fps, config: { mass: 0 } })).toThrow();
    expect(() => spring({ frame: 1, fps, config: { damping: -1 } })).toThrow();
  });
});
