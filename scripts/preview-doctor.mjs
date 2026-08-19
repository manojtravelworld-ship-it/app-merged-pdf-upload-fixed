import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const required = [
  'package.json',
  'package-lock.json',
  'next.config.mjs',
  'app/layout.tsx',
  'app/cinematic-demo/page.tsx',
];
const missing = required.filter((file) => !fs.existsSync(path.join(root, file)));
if (missing.length) {
  console.error('AI Guru preview doctor: missing required files:');
  for (const file of missing) console.error(`  - ${file}`);
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const lockRoot = lock.packages?.[''] ?? {};
const declared = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
const locked = { ...(lockRoot.dependencies ?? {}), ...(lockRoot.devDependencies ?? {}) };
const missingLock = Object.keys(declared).filter((name) => !locked[name]);
if (missingLock.length) {
  console.error('AI Guru preview doctor: package-lock is missing declared dependencies:');
  for (const name of missingLock) console.error(`  - ${name}`);
  process.exit(1);
}

console.log('AI Guru preview doctor: OK');
console.log(`  Node requirement: ${pkg.engines?.node ?? 'not specified'}`);
console.log(`  Next.js: ${pkg.dependencies?.next ?? 'missing'}`);
console.log(`  Cinematic route: /cinematic-demo`);
console.log('  Visual Learning Engine: browser-native, no Python/LEAP service required');
