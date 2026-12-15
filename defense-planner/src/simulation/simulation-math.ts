export type Quadratic = { a: number; b: number; c: number };
export const framesPerSecond = 25;
export const toFrames = (seconds: number): number => Math.round(seconds * framesPerSecond);
export const poly = ({ a, b, c }: Quadratic, level: number): number => a + b * level + c * level * level;
