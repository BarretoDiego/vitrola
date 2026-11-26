export type Tap = { x: number; y: number; time: number };

export function isDoubleTap(previous: Tap | null, current: Tap): boolean {
  return previous !== null
    && current.time >= previous.time
    && current.time - previous.time < 300
    && Math.hypot(current.x - previous.x, current.y - previous.y) <= 28;
}
