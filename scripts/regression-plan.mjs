import { existsSync, readdirSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';

export const DEFAULT_REPORT = 'release-reports/latest-regression.json';

export function parseRegressionArgs(args) {
  const options = { mode: 'quick', only: 'all', report: DEFAULT_REPORT, list: false, help: false };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--quick') options.mode = 'quick';
    else if (arg === '--full') options.mode = 'full';
    else if (arg === '--list') options.list = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--only') {
      const value = args[++index];
      if (!['server', 'client', 'epub'].includes(value)) {
        throw new Error('--only requires server, client or epub');
      }
      options.only = value;
    } else if (arg === '--report') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error('--report requires a filename');
      options.report = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

export function frontendTestFiles(root, fs = { existsSync, readdirSync }) {
  const dir = join(root, 'client', 'tests');
  if (!fs.existsSync(dir)) {
    throw new Error('Missing client/tests directory. Install the Milestone 16 frontend tests first.');
  }
  const files = fs.readdirSync(dir)
    .filter((name) => name.endsWith('.test.ts'))
    .sort();
  if (files.length === 0) {
    throw new Error('No *.test.ts files found in client/tests.');
  }
  return files.map((name) => `tests/${name}`);
}

export function makeRegressionPlan(root, options, fs = { existsSync, readdirSync }) {
  const projectRoot = resolve(root);
  const checks = [];
  const needsServer = options.only === 'all' || options.only === 'server';
  const needsClient = options.only === 'all' || options.only === 'client';
  const needsEpub = options.only === 'epub' || (options.only === 'all' && options.mode === 'full');

  if (needsServer && !fs.existsSync(join(projectRoot, 'server', 'package.json')))
    throw new Error('Missing server/package.json. Run this script from the book-translator repository.');
  if (needsClient && !fs.existsSync(join(projectRoot, 'client', 'package.json')))
    throw new Error('Missing client/package.json. Run this script from the book-translator repository.');

  if (options.only === 'all') {
    checks.push({ id: 'runner-tests', label: 'Release-runner self-tests',
      command: process.execPath, args: ['--test', 'scripts/tests/regression-plan.test.mjs'], cwd: projectRoot, timeoutMs: 60_000 });
  }
  if (needsServer) {
    checks.push({ id: 'server-build', label: 'Server TypeScript build',
      command: 'npm', args: ['run', 'build'], cwd: join(projectRoot, 'server'), timeoutMs: 300_000 });
    checks.push({ id: 'server-tests', label: 'Server regression tests',
      command: 'npm', args: ['test'], cwd: join(projectRoot, 'server'), timeoutMs: 600_000 });
  }
  if (needsClient) {
    checks.push({ id: 'client-build', label: 'Client TypeScript and Vite build',
      command: 'npm', args: ['run', 'build'], cwd: join(projectRoot, 'client'), timeoutMs: 300_000 });
    if (!fs.existsSync(join(projectRoot, 'client', 'tests', 'tsconfig.json')))
      throw new Error('Missing client/tests/tsconfig.json. This file was created in Milestone 16 Step 2.');
    checks.push({ id: 'client-test-types', label: 'Frontend test TypeScript check',
      command: process.execPath, args: ['node_modules/typescript/bin/tsc', '--project', 'tests/tsconfig.json', '--noEmit'],
      cwd: join(projectRoot, 'client'), timeoutMs: 120_000 });
    checks.push({ id: 'client-tests', label: 'Frontend regression tests',
      command: process.execPath, args: ['--experimental-strip-types', '--test', ...frontendTestFiles(projectRoot, fs)],
      cwd: join(projectRoot, 'client'), timeoutMs: 300_000 });
  }
  if (needsEpub) {
    const script = join(projectRoot, 'server', 'scripts', 'check-epub-compatibility.mjs');
    if (!fs.existsSync(script))
      throw new Error('Missing server/scripts/check-epub-compatibility.mjs (Milestone 14 Step 5).');
    checks.push({ id: 'epubcheck', label: 'EPUBCheck on all seven source EPUBs',
      command: process.execPath, args: ['scripts/check-epub-compatibility.mjs'],
      cwd: join(projectRoot, 'server'), timeoutMs: 600_000 });
  }
  return checks;
}

export function summaryFor(results) {
  return {
    passed: results.filter((r) => r.status === 'passed').length,
    failed: results.filter((r) => r.status !== 'passed').length,
    total: results.length,
    successful: results.length > 0 && results.every((r) => r.status === 'passed'),
  };
}

export function displayCommand(check) {
  return [basename(check.command), ...check.args]
    .map((part) => /\s/.test(part) ? JSON.stringify(part) : part)
    .join(' ');
}
