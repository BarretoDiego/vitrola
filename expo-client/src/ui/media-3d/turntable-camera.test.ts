import assert from 'node:assert/strict';
import test from 'node:test';
import { boundsCorners, FOCAL_MM, NEAR, ORBIT_LIMIT, orbitDistance } from './turntable-camera.ts';

test('one camera distance fits each silhouette at every angle and viewport proportion', () => {
  const subjects = [
    { corners: boundsCorners([0, 0, 0], [0.227, 0.079, 0.18]), elevation: 0.67, azimuth: 0.25 },
    { corners: boundsCorners([0, 0, 0], [0.069, 0.077, 0.09]), elevation: 0.7, azimuth: 0.26 },
    { corners: boundsCorners([0, 0, 0], [0.093, 0.067, 0.032]), elevation: 0.15, azimuth: -0.18 },
    { corners: boundsCorners([0, 0, 0], [0.031, 0.053, 0.008]), elevation: 0.18, azimuth: 0.4 },
    { corners: boundsCorners([0, 0, 0], [0.04, 0.01, 0.016]), elevation: 0.8, azimuth: 0.16 },
  ];
  const tanY = 12 / FOCAL_MM;
  for (const aspect of [0.65, 1, 1.35, 1.8]) {
    for (const { corners, elevation, azimuth } of subjects) {
      const distance = orbitDistance(corners, elevation, azimuth, aspect);
      let largest = 0;
      for (let i = 0; i <= 120; i++) {
        const yaw = azimuth + ORBIT_LIMIT * (i / 60 - 1);
        for (const [x, y, z] of corners) {
          const away = x * Math.sin(yaw) + z * Math.cos(yaw);
          const depth = distance - (away * Math.cos(elevation) + y * Math.sin(elevation));
          const horizontal = (x * Math.cos(yaw) - z * Math.sin(yaw)) / (depth * tanY * aspect);
          const vertical = (y * Math.cos(elevation) - away * Math.sin(elevation)) / (depth * tanY);
          assert.ok(depth > NEAR);
          const edge = Math.max(Math.abs(horizontal), Math.abs(vertical));
          assert.ok(edge < 0.97);
          largest = Math.max(largest, edge);
        }
      }
      assert.ok(largest > 0.89);
    }
  }
});
