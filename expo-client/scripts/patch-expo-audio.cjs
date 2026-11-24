const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const version = '58.0.12';
const directory = path.resolve(__dirname, '../node_modules/expo-audio');
const installed = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')).version;
if (installed !== version) {
  throw new Error(`A captura de áudio precisa ser revisada para expo-audio ${installed}.`);
}

const input = readFileSync(path.resolve(__dirname, `../patches/expo-audio+${version}.patch`));
function patch(...args) {
  return spawnSync('patch', ['--batch', '--fuzz=0', '-p1', ...args], { cwd: directory, input, encoding: 'utf8' });
}

const check = patch('--forward', '--dry-run');
if (check.status !== 0) {
  const alreadyApplied = patch('--reverse', '--forward', '--dry-run');
  if (alreadyApplied.status !== 0) throw new Error(check.error?.message ?? check.stdout + check.stderr);
} else {
  const applied = patch('--forward');
  if (applied.status !== 0) throw new Error(applied.error?.message ?? applied.stdout + applied.stderr);
}
