#!/usr/bin/env node
// Read-only checks. No files changed, no builds run, no tags or pushes made.
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TAG, unsafeTrackedReason, readableReadme, versionIssues, likelyOpenAiKey } from './releasePolicy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const failures = [];
const warnings = [];
const passed = [];

function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 5 * 1024 * 1024 });
  if (result.error) return { ok: false, value: result.error.message };
  return { ok: result.status === 0, value: result.stdout ?? '', error: result.stderr ?? '' };
}
function read(rel) {
  return readFileSync(join(root, rel), 'utf8');
}
function json(rel) {
  try { return JSON.parse(read(rel)); } catch { return null; }
}
function check(condition, message) {
  (condition ? passed : failures).push(message);
}
function warn(message) { warnings.push(message); }

console.log(`Book Translator ${TAG} — release preflight (read-only)\n`);
const repo = git(['rev-parse', '--show-toplevel']);
if (!repo.ok || resolve(repo.value.trim()) !== root) {
  console.error('FAIL: Run inside the intended Git repository with scripts/release installed at the root.');
  process.exitCode = 1;
} else {
  passed.push('Running against the correct repository root');
  const branch = git(['branch', '--show-current']);
  check(branch.ok && branch.value.trim() === 'main', 'Current branch is main');

  const dirty = git(['status', '--porcelain', '--untracked-files=normal']);
  check(dirty.ok && dirty.value.trim() === '', 'Git working tree is clean (release files committed)');

  const origin = git(['remote', 'get-url', 'origin']);
  check(origin.ok && origin.value.trim().length > 0, 'Git remote origin exists');

  const tracked = git(['ls-files', '-z']);
  if (!tracked.ok) failures.push('Could not examine tracked Git files');
  else {
    const paths = tracked.value.split('\0').filter(Boolean);
    const unsafe = paths.map(p => [p, unsafeTrackedReason(p)]).filter(([, reason]) => reason);
    check(unsafe.length === 0, 'No local databases, .env files, generated books or private key files tracked');
    for (const [path, reason] of unsafe) failures.push(`TRACKED: ${path} — ${reason}`);

    const possibleKeys = [];
    for (const p of paths) {
      if (/\.(?:epub|zip|png|jpe?g|gif|webp|pdf|sqlite)$/i.test(p)) continue;
      const file = join(root, p);
      if (!existsSync(file) || statSync(file).size > 1024 * 1024) continue;
      try { if (likelyOpenAiKey(read(p))) possibleKeys.push(p); } catch { /* binary or unreadable */ }
    }
    check(possibleKeys.length === 0, 'No obvious OpenAI secret key patterns in current tracked text files');
    for (const p of possibleKeys) failures.push(`POSSIBLE SECRET: ${p} (not displaying value)`);
  }

  check(readableReadme(existsSync(join(root, 'README.md')) ? read('README.md') : ''),
    'README.md is a substantive project guide, not a placeholder');
  check(existsSync(join(root, 'CHANGELOG.md')), 'CHANGELOG.md is present');
  check(existsSync(join(root, 'docs/RELEASE_NOTES_v1.0.0.md')), 'Release notes are present');
  check(existsSync(join(root, 'docs/RELEASE_CHECKLIST.md')), 'Earlier release checklist is present');
  for (const issue of versionIssues(json('client/package.json'), json('server/package.json'), json('client/package-lock.json'))) {
    failures.push(issue);
  }
  if (versionIssues(json('client/package.json'), json('server/package.json'), json('client/package-lock.json')).length === 0) {
    passed.push('Frontend and backend package versions are 1.0.0');
  }

  const tags = git(['tag', '-l', TAG]);
  if (tags.ok && tags.value.trim()) warn(`${TAG} tag already exists; inspect it before creating another`);
  else if (tags.ok) passed.push(`${TAG} tag has not been created yet`);

  const oldDb = git(['log', '--all', '--format=', '--name-only', '--', 'server/data/book-translator.sqlite']);
  if (oldDb.ok && oldDb.value.trim()) warn('SQLite database appears in Git history; removing it from current tracking does not erase history. Review for private content.');
  const oldEnv = git(['log', '--all', '--format=', '--name-only', '--', 'server/.env', 'client/.env']);
  if (oldEnv.ok && oldEnv.value.trim()) warn('.env file appears in Git history; treat any contained keys as exposed and rotate them.');
}

for (const s of passed) console.log(`PASS  ${s}`);
for (const s of warnings) console.log(`WARN  ${s}`);
for (const s of failures) console.log(`FAIL  ${s}`);
console.log(`\n${passed.length} passed, ${warnings.length} warning(s), ${failures.length} failure(s)`);
if (warnings.length) console.log('Review warnings manually before publishing.');
if (failures.length) {
  console.log('Fix failures, commit any changes, and rerun preflight. No release was created.');
  process.exitCode = 1;
} else if (!process.exitCode) {
  console.log('Preflight checks passed. Run the full regression and manual release checklist before tagging.');
}
