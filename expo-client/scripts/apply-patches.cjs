const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');

/**
 * Local fixes to third-party native/JS packages, pinned to exact versions so a dependency bump
 * forces a review instead of silently shipping without them.
 * - expo-audio: playlist signal capture, lock-screen session race, destroy() stopping playback.
 * - react-native-filament: React Native 0.88 removed InteractionManager.
 */
const patches = [
  { name: 'expo-audio', version: '58.0.12', reason: 'A captura de áudio precisa ser revisada' },
  { name: 'react-native-filament', version: '1.11.0', reason: 'O ajuste do InteractionManager precisa ser revisado' },
];

for (const { name, version, reason } of patches) {
  const directory = path.resolve(__dirname, '../node_modules', name);
  const installed = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')).version;
  if (installed !== version) throw new Error(`${reason} para ${name} ${installed}.`);
  const input = readFileSync(path.resolve(__dirname, `../patches/${name}+${version}.patch`));
  const patch = (...args) => spawnSync('patch', ['--batch', '--fuzz=0', '-p1', ...args], { cwd: directory, input, encoding: 'utf8' });
  const check = patch('--forward', '--dry-run');
  if (check.status !== 0) {
    const alreadyApplied = patch('--reverse', '--forward', '--dry-run');
    if (alreadyApplied.status !== 0) throw new Error(`${name}: ${check.error?.message ?? check.stdout + check.stderr}`);
    continue;
  }
  const applied = patch('--forward');
  if (applied.status !== 0) throw new Error(`${name}: ${applied.error?.message ?? applied.stdout + applied.stderr}`);
}
