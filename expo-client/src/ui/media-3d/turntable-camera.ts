import type { Float3 } from 'react-native-filament';

export const ORBIT_LIMIT = Math.PI / 6;
export const FOCAL_MM = 55;
export const NEAR = 0.01;

export function boundsCorners([x, y, z]: Float3, [w, h, d]: Float3): Float3[] {
  const corners: Float3[] = [];
  for (const px of [x - w, x + w]) {
    for (const py of [y - h, y + h]) {
      for (const pz of [z - d, z + d]) corners.push([px, py, pz]);
    }
  }
  return corners;
}

/** Keep one perspective for the entire gesture, including at the two orbit stops. */
export function orbitDistance(
  corners: Float3[], elevation: number, azimuth: number, aspect: number,
): number {
  'worklet';
  // Filament's lens projection uses a 24 mm vertical sensor. Reserve breathing room on each edge.
  const tanY = (12 / FOCAL_MM) * 0.94;
  const tanX = tanY * aspect;
  const sinEl = Math.sin(elevation);
  const cosEl = Math.cos(elevation);
  let distance = NEAR;
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const angle = azimuth + ORBIT_LIMIT * (2 * i / steps - 1);
    const sinAz = Math.sin(angle);
    const cosAz = Math.cos(angle);
    for (const [x, y, z] of corners) {
      const forward = x * sinAz + z * cosAz;
      const depth = forward * cosEl + y * sinEl;
      const right = x * cosAz - z * sinAz;
      const up = y * cosEl - forward * sinEl;
      const clearance = Math.max(NEAR, Math.abs(right) / tanX, Math.abs(up) / tanY);
      distance = Math.max(distance, depth + clearance);
    }
  }
  // Cover the small difference between the sampled angles.
  return distance * 1.02;
}
