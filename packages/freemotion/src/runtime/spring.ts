export type SpringConfig = {
  /** Friction. Higher values bounce less, until the spring no longer bounces. Default `10`. */
  readonly damping: number;
  /** Weight of the moving object. Heavier springs are slower. Default `1`. */
  readonly mass: number;
  /** Strength of the pull towards the target. Default `100`. */
  readonly stiffness: number;
  /** Never go past the target value. Default `false`. */
  readonly overshootClamping: boolean;
};

export type MeasureSpringOptions = {
  readonly fps: number;
  readonly config?: Partial<SpringConfig>;
  /** How close to the target, as a fraction of the travel, counts as settled. Default `0.005`. */
  readonly threshold?: number;
};

export type SpringOptions = {
  readonly frame: number;
  readonly fps: number;
  readonly config?: Partial<SpringConfig>;
  readonly from?: number;
  readonly to?: number;
  /** Frames to wait before starting. */
  readonly delay?: number;
  /** Stretches or shrinks the movement to last this many frames. By default the physics decides. */
  readonly durationInFrames?: number;
  /** The `threshold` of `measureSpring()` that tells where the movement ends, for `durationInFrames`. */
  readonly durationRestThreshold?: number;
  /** Plays the movement backwards, from `to` to `from`. */
  readonly reverse?: boolean;
};

/** Longest time one frame can advance a spring, so below 15.625 fps springs run slower. Same as Remotion. */
const MAX_SECONDS_PER_FRAME = 0.064;

/** How many frames `measureSpring()` looks ahead to see if the spring leaves the target again. Same as Remotion. */
const FRAMES_TO_LOOK_AHEAD = 20;

function assertPositive(name: string, value: number) {
  if (!(value > 0 && Number.isFinite(value))) {
    throw new Error(`freemotion: a spring needs a positive, finite ${name}, got ${value}.`);
  }
}

function resolveConfig({ damping = 10, mass = 1, stiffness = 100, overshootClamping = false }: Partial<SpringConfig> = {}): SpringConfig {
  assertPositive('damping', damping);
  assertPositive('mass', mass);
  assertPositive('stiffness', stiffness);
  return { damping, mass, stiffness, overshootClamping };
}

function secondsAt(frame: number, fps: number): number {
  const wholeFrames = Math.floor(frame);
  const partialFrame = frame - wholeFrames;
  return wholeFrames * Math.min(1 / fps, MAX_SECONDS_PER_FRAME) + Math.min(partialFrame / fps, MAX_SECONDS_PER_FRAME);
}

/** How far the spring has moved, from 0 (start) to 1 (target). Bouncing takes it past 1. */
function progressAt(seconds: number, { damping, mass, stiffness }: SpringConfig): number {
  const speed = Math.sqrt(stiffness / mass);
  const dampingRatio = damping / (2 * Math.sqrt(stiffness * mass));

  // From a ratio of 1 on, the spring does not bounce. More damping does not slow it down, as in Remotion.
  if (dampingRatio >= 1) {
    return 1 - Math.exp(-speed * seconds) * (1 + speed * seconds);
  }

  // Below 1, it swings around the target, less and less.
  const decay = dampingRatio * speed;
  const swing = speed * Math.sqrt(1 - dampingRatio ** 2);
  return 1 - Math.exp(-decay * seconds) * (Math.cos(swing * seconds) + (decay / swing) * Math.sin(swing * seconds));
}

/** How many frames a spring takes to settle on its target. */
export function measureSpring({ fps, config, threshold = 0.005 }: MeasureSpringOptions): number {
  assertPositive('fps', fps);
  assertPositive('threshold', threshold);
  const resolvedConfig = resolveConfig(config);

  const isClose = (frame: number) => Math.abs(1 - progressAt(secondsAt(frame, fps), resolvedConfig)) < threshold;

  let settledAt = 0;
  while (!isClose(settledAt)) {
    settledAt++;
  }

  // A bouncing spring can leave the target again. Each time it does, look further ahead.
  let lastFrame = settledAt + FRAMES_TO_LOOK_AHEAD;
  for (let frame = settledAt + 1; frame <= lastFrame; frame++) {
    if (!isClose(frame)) {
      settledAt = frame + 1;
      lastFrame = frame + FRAMES_TO_LOOK_AHEAD - 1;
    }
  }
  return settledAt;
}

/**
 * A spring moving from `from` to `to`, at rest on frame 0. The value depends only on the options, so
 * any frame can be computed on its own, in any order.
 */
export function spring({
  frame,
  fps,
  config,
  from = 0,
  to = 1,
  delay = 0,
  durationInFrames,
  durationRestThreshold,
  reverse = false,
}: SpringOptions): number {
  if (!Number.isFinite(frame)) {
    throw new Error(`freemotion: spring() needs a finite frame, got ${frame}.`);
  }
  assertPositive('fps', fps);
  const resolvedConfig = resolveConfig(config);
  if (durationInFrames !== undefined) {
    assertPositive('durationInFrames', durationInFrames);
  }

  let springFrame = frame - delay;
  if (reverse || durationInFrames !== undefined) {
    const naturalDuration = measureSpring({ fps, config, threshold: durationRestThreshold });
    if (reverse) {
      springFrame = (durationInFrames ?? naturalDuration) - springFrame;
    }
    if (durationInFrames !== undefined) {
      if (springFrame > durationInFrames) {
        return to;
      }
      springFrame *= naturalDuration / durationInFrames;
    }
  }

  const progress = progressAt(secondsAt(Math.max(0, springFrame), fps), resolvedConfig);
  return from + (to - from) * (resolvedConfig.overshootClamping ? Math.min(progress, 1) : progress);
}
