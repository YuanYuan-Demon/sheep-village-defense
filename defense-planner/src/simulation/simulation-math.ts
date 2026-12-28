export type Quadratic = { a: number; b: number; c: number };
export const framesPerSecond = 25;
export const hardFrameLimit = 100000;
export const toFrames = (seconds: number): number => Math.round(seconds * framesPerSecond);
export const poly = ({ a, b, c }: Quadratic, level: number): number => a + b * level + c * level * level;

export const statusInterval = 5;
export const statusTime = .2; // Flash BaseUnit.STATUS_TIME (seconds per decay)
// MapTimer.action decays statuses before tower and projectile hits on frames
// divisible by five. Count the next tick first, even for a mid-period cast.
// Preserve AS3 Number subtraction (e.g. 1 - five 0.2 ticks is still positive).
export function statusFrame(frame: number, seconds: number): number {
  // Even the longest battle cannot observe expiry beyond this horizon.
  if (seconds > hardFrameLimit / framesPerSecond) return Infinity;
  let end = frame - frame % statusInterval;
  for (let time = seconds; time > 0; time -= statusTime) end += statusInterval;
  return Math.max(frame, end);
}
