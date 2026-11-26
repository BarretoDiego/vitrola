export const coverDistances = [-3, -1, -0.5, 0, 0.5, 1, 3];
export const coverAngles = ['-62deg', '-56deg', '-35deg', '0deg', '35deg', '56deg', '62deg'];
export const coverSpread = [0.35, 0.34, 0.14, 0, -0.14, -0.34, -0.35];
export const coverScale = [0.73, 0.84, 0.94, 1, 0.94, 0.84, 0.73];
export const coverShade = [0.39, 0.83, 0.94, 1, 0.94, 0.83, 0.39];

export function coverIndex(offset: number, pitch: number, count: number) {
  return Math.max(0, Math.min(count - 1, Math.round(offset / pitch)));
}

export function coverDimensions(width: number, height: number, still: boolean) {
  const side = Math.max(1, Math.floor(Math.min(height / (still ? 1 : 1.23), width * 0.51, 340)));
  return { side, pitch: Math.max(1, Math.round(still ? side + 16 : side * 0.32)) };
}
