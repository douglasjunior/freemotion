import { createRateTracker } from './eta.js';


describe('createRateTracker', () => {
  it('shows speed and time left after a second, then drops the estimate at the last frame', () => {
    const rate = createRateTracker();
    expect(rate(0, 1, 300)).toBeUndefined();
    expect(rate(999, 39, 300)).toBeUndefined();
    expect(rate(1000, 39, 300)).toBe('38 fps · ETA 7s');
    expect(rate(2000, 300, 300)).toBeUndefined();
  });

  it('formats fractional speeds and longer waits', () => {
    const rate = createRateTracker();
    rate(0, 0, 33789);
    expect(rate(5000, 21, 33789)).toBe('4.2 fps · ETA 2h 14m');
  });

  it('uses the last 30 seconds to follow changes in speed', () => {
    const rate = createRateTracker();
    rate(0, 0, 1000);
    rate(10_000, 10, 1000);
    expect(rate(30_000, 300, 1000)).toBe('10 fps · ETA 1m 10s');
    expect(rate(40_000, 310, 1000)).toBe('10 fps · ETA 1m 9s');
  });

  it('shows seconds per frame below 1 fps', () => {
    const rate = createRateTracker();
    rate(0, 0, 384);
    expect(rate(21_000, 1, 384)).toBe('21.0 s/frame · ETA 2h 14m');
  });

  it('uses the newest sample outside the window when frames take over 30 seconds', () => {
    const rate = createRateTracker();
    rate(0, 0, 202);
    expect(rate(40_000, 1, 202)).toBe('40.0 s/frame · ETA 2h 14m');
    expect(rate(90_000, 2, 202)).toBe('50.0 s/frame · ETA 2h 46m');
  });

  it('gives no estimate when the frame count has not advanced', () => {
    const rate = createRateTracker();
    rate(0, 4, 100);
    expect(rate(2000, 4, 100)).toBeUndefined();
  });
});
