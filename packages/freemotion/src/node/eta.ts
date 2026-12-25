const WINDOW_MS = 30_000;
const MIN_SPAN_MS = 1000;
const SAMPLE_INTERVAL_MS = 250;

function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${total % 60}s`;
  }
  return `${total}s`;
}

export function createRateTracker() {
  const samples: { time: number; done: number }[] = [];

  return (time: number, done: number, total: number): string | undefined => {
    if (done >= total) {
      return undefined;
    }
    // Keep one sample at or before the window start so slow frames still have a baseline.
    while (samples[1] && time - samples[1].time >= WINDOW_MS) {
      samples.shift();
    }
    const first = samples[0];
    const last = samples.at(-1);
    if (!last || time - last.time >= SAMPLE_INTERVAL_MS) {
      samples.push({ time, done });
    }
    if (!first || time - first.time < MIN_SPAN_MS || done <= first.done) {
      return undefined;
    }

    const fps = (done - first.done) * 1000 / (time - first.time);
    const eta = formatDuration((total - done) / fps);
    const speed = fps < 1 ? `${(1 / fps).toFixed(1)} s/frame` : `${fps.toFixed(fps < 10 ? 1 : 0)} fps`;
    return `${speed} · ETA ${eta}`;
  };
}
