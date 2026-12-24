export type SpringConfig = {
  /** Friction. Higher values settle faster with less bounce. Default `10`. */
  readonly damping: number;
  /** Weight of the moving object. Heavier springs are slower. Default `1`. */
  readonly mass: number;
  /** Strength of the pull towards the target. Default `100`. */
  readonly stiffness: number;
  /** Never go past the target value. Default `false`. */
  readonly overshootClamping: boolean;
};

export type SpringOptions = {
  readonly frame: number;
  readonly fps: number;
  readonly config?: Partial<SpringConfig>;
  readonly from?: number;
  readonly to?: number;
  /** Frames to wait before starting. */
  readonly delay?: number;
  /**
   * Stretches or shrinks the whole movement so that it settles (stays within 0.5% of the travel
   * from `to`) this many frames after `delay`. By default the physics decides how long it takes.
   */
  readonly durationInFrames?: number;
};

const DEFAULT_CONFIG: SpringConfig = { damping: 10, mass: 1, stiffness: 100, overshootClamping: false };

/** A spring has settled once its offset stays within this fraction of the travel. */
const SETTLED = 0.005;

/** (1 + s) * exp(-s) is below `SETTLED` from here on, and bounds the offset of any spring at s = decay * t. */
const SETTLED_DECAY = 8;

const SETTLING_CACHE_LIMIT = 500;
const settlingTimes = new Map<string, number>();

type Oscillator = {
  /** Exponential decay per second (of the slowest component when over-damped). */
  readonly decay: number;
  /** Angular frequency of the oscillation; 0 unless under-damped. */
  readonly frequency: number;
  /** Offset from the target after `t` seconds, starting at rest from 1. */
  readonly offsetAt: (t: number) => number;
};

function createOscillator({ damping, mass, stiffness }: SpringConfig): Oscillator {
  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  if (zeta < 1) {
    const decay = zeta * omega0;
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    return {
      decay,
      frequency: omegaD,
      offsetAt: t => Math.exp(-decay * t) * (Math.cos(omegaD * t) + (decay / omegaD) * Math.sin(omegaD * t)),
    };
  }
  if (zeta === 1) {
    return { decay: omega0, frequency: 0, offsetAt: t => Math.exp(-omega0 * t) * (1 + omega0 * t) };
  }
  // Two decaying exponentials, exp(-slow * t) and exp(-fast * t). The textbook form with cosh and
  // sinh ends in 0 * Infinity = NaN for large t. Computing `slow` from the product of the roots
  // (slow * fast = ω0²) and the difference with expm1 avoids subtracting nearly equal numbers, at
  // very high damping and close to critical damping respectively.
  const root = Math.sqrt(zeta * zeta - 1);
  const slow = omega0 / (zeta + root);
  const gap = 2 * omega0 * root;
  return {
    decay: slow,
    frequency: 0,
    offsetAt: t => Math.exp(-slow * t) * (1 - (slow * Math.expm1(-gap * t)) / gap),
  };
}

/** Seconds until the spring settles for good. */
function measureSettlingTime({ decay, frequency, offsetAt }: Oscillator, overshootClamping: boolean): number {
  let start = 0;
  let end = SETTLED_DECAY / decay;
  let side = 1;
  if (frequency > 0) {
    // The offset peaks every half cycle, on alternating sides of the target. Find the last peak that
    // is still too far; clamping hides the odd ones, which are past the target.
    const halfCycle = Math.PI / frequency;
    let peak = Math.ceil(-Math.log(SETTLED) / (decay * halfCycle)) - 1;
    if (overshootClamping) {
      peak -= peak % 2;
    }
    side = peak % 2 === 0 ? 1 : -1;
    start = peak * halfCycle;
    end = Math.min(end, start + halfCycle);
  }
  // From `start` to `end` the offset only moves towards the target and crosses the threshold once.
  for (let i = 0; i < 60; i++) {
    const middle = (start + end) / 2;
    if (side * offsetAt(middle) > SETTLED) {
      start = middle;
    } else {
      end = middle;
    }
  }
  return end;
}

/** `measureSettlingTime`, remembered: compositions ask for the same few springs on every frame. */
function getSettlingTime(config: SpringConfig, oscillator: Oscillator): number {
  const { damping, mass, stiffness, overshootClamping } = config;
  const key = `${damping}/${mass}/${stiffness}/${overshootClamping}`;
  let time = settlingTimes.get(key);
  if (time === undefined) {
    time = measureSettlingTime(oscillator, overshootClamping);
    if (settlingTimes.size >= SETTLING_CACHE_LIMIT) {
      settlingTimes.clear();
    }
    settlingTimes.set(key, time);
  }
  return time;
}

/**
 * A damped spring moving from `from` to `to`, at rest on frame 0. It is the closed-form solution of
 * the damped harmonic oscillator evaluated at t = frame / fps, so any frame can be computed on its
 * own, in any order. `durationInFrames` rescales t.
 */
export function spring({ frame, fps, config, from = 0, to = 1, delay = 0, durationInFrames }: SpringOptions): number {
  const springConfig = { ...DEFAULT_CONFIG, ...config };
  const { damping, mass, stiffness, overshootClamping } = springConfig;
  if (!(fps > 0) || !(mass > 0) || !(stiffness > 0) || damping < 0) {
    throw new Error(`freemotion: spring() needs a positive fps, mass and stiffness and a non-negative damping (fps=${fps}, mass=${mass}, stiffness=${stiffness}, damping=${damping}).`);
  }
  if (durationInFrames !== undefined && !(durationInFrames > 0 && Number.isFinite(durationInFrames))) {
    throw new Error(`freemotion: spring() needs a positive, finite durationInFrames (durationInFrames=${durationInFrames}).`);
  }
  const oscillator = createOscillator(springConfig);
  let timeScale = 1;
  if (durationInFrames !== undefined) {
    const naturalDuration = Math.ceil(getSettlingTime(springConfig, oscillator) * fps);
    if (!Number.isFinite(naturalDuration)) {
      throw new Error(`freemotion: spring() cannot fit durationInFrames=${durationInFrames} because this spring never settles (damping=${damping}). Use a damping above 0 or remove durationInFrames.`);
    }
    timeScale = naturalDuration / durationInFrames;
  }
  const elapsed = frame - delay;
  if (elapsed <= 0) {
    return from;
  }

  const value = to + (from - to) * oscillator.offsetAt((elapsed * timeScale) / fps);
  if (overshootClamping) {
    return from < to ? Math.min(value, to) : Math.max(value, to);
  }
  return value;
}
