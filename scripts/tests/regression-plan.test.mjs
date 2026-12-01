import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  DEFAULT_REPORT,
  parseRegressionArgs,
  frontendTestFiles,
  makeRegressionPlan,
  summaryFor,
  displayCommand,
} from '../regression-plan.mjs';

const root = '/virtual/book-translator';
function fakeFilesystem({ missing = [], names = ['z.test.ts', 'a.test.ts', 'notes.md'] } = {}) {
  const allowed = [
    join(root, 'server', 'package.json'),
    join(root, 'client', 'package.json'),
    join(root, 'client', 'tests'),
    join(root, 'client', 'tests', 'tsconfig.json'),
    join(root, 'server', 'scripts', 'check-epub-compatibility.mjs'),
  ];
  return {
    existsSync: (file) => allowed.includes(file) && !missing.includes(file),
    readdirSync: (dir) => {
      assert.equal(dir, join(root, 'client', 'tests'));
      return names;
    },
  };
}
function plan(args = [], fs = fakeFilesystem()) {
  return makeRegressionPlan(root, parseRegressionArgs(args), fs);
}

// Command-line contract: explicit flags avoid accidentally running a paid translation.
test('default command is quick and selects the whole project', () => {
  assert.deepEqual(parseRegressionArgs([]), {
    mode: 'quick', only: 'all', report: DEFAULT_REPORT, list: false, help: false,
  });
});
test('--full opts into EPUBCheck', () => {
  assert.equal(parseRegressionArgs(['--full']).mode, 'full');
});
test('--quick overrides --full', () => {
  assert.equal(parseRegressionArgs(['--full', '--quick']).mode, 'quick');
});
test('--only server is accepted', () => {
  assert.equal(parseRegressionArgs(['--only', 'server']).only, 'server');
});
test('--only client is accepted', () => {
  assert.equal(parseRegressionArgs(['--only', 'client']).only, 'client');
});
test('--only epub is accepted', () => {
  assert.equal(parseRegressionArgs(['--only', 'epub']).only, 'epub');
});
test('an invalid --only value is rejected', () => {
  assert.throws(() => parseRegressionArgs(['--only', 'api']), /requires server, client or epub/);
});
test('a missing --only value is rejected', () => {
  assert.throws(() => parseRegressionArgs(['--only']), /requires/);
});
test('a missing report filename is rejected', () => {
  assert.throws(() => parseRegressionArgs(['--report']), /requires a filename/);
});
test('report paths with spaces are preserved', () => {
  assert.equal(parseRegressionArgs(['--report', 'my reports/run.json']).report, 'my reports/run.json');
});
test('unknown switches fail instead of being ignored', () => {
  assert.throws(() => parseRegressionArgs(['--translate']), /Unknown option/);
});
test('--list and --help can be requested', () => {
  assert.equal(parseRegressionArgs(['--list']).list, true);
  assert.equal(parseRegressionArgs(['-h']).help, true);
});

// Discovery: explicit paths avoid shell glob expansion differences.
test('frontend test files are discovered in stable order', () => {
  assert.deepEqual(frontendTestFiles(root, fakeFilesystem()), ['tests/a.test.ts', 'tests/z.test.ts']);
});
test('missing frontend test directory fails early', () => {
  const fs = fakeFilesystem({ missing: [join(root, 'client', 'tests')] });
  assert.throws(() => frontendTestFiles(root, fs), /Missing client\/tests/);
});
test('an empty frontend suite fails rather than passing silently', () => {
  assert.throws(() => frontendTestFiles(root, fakeFilesystem({ names: ['README.md'] })), /No \*\.test\.ts/);
});

// Plan: every check must execute in the intended project directory.
test('quick mode runs six checks without EPUBCheck', () => {
  const ids = plan().map((step) => step.id);
  assert.deepEqual(ids, [
    'runner-tests', 'server-build', 'server-tests',
    'client-build', 'client-test-types', 'client-tests',
  ]);
  assert.equal(ids.includes('epubcheck'), false);
});
test('full mode adds the EPUBCheck suite', () => {
  assert.equal(plan(['--full']).at(-1).id, 'epubcheck');
  assert.equal(plan(['--full']).length, 7);
});
test('server-only runs just build and tests', () => {
  assert.deepEqual(plan(['--only', 'server']).map((s) => s.id), ['server-build', 'server-tests']);
});
test('client-only runs build, test typecheck and tests', () => {
  assert.deepEqual(plan(['--only', 'client']).map((s) => s.id), ['client-build', 'client-test-types', 'client-tests']);
});
test('epub-only runs the seven-book EPUBCheck runner without builds', () => {
  assert.deepEqual(plan(['--only', 'epub']).map((s) => s.id), ['epubcheck']);
});
test('server build uses npm in server/', () => {
  const step = plan(['--only', 'server'])[0];
  assert.equal(step.cwd, join(root, 'server'));
  assert.deepEqual([step.command, ...step.args], ['npm', 'run', 'build']);
});
test('client regression tests are passed as explicit Node CLI arguments', () => {
  const step = plan(['--only', 'client']).find((s) => s.id === 'client-tests');
  assert.deepEqual(step.args, ['--experimental-strip-types', '--test', 'tests/a.test.ts', 'tests/z.test.ts']);
});
test('frontend tests get a separate TypeScript project check', () => {
  const step = plan(['--only', 'client']).find((s) => s.id === 'client-test-types');
  assert.deepEqual(step.args, ['node_modules/typescript/bin/tsc', '--project', 'tests/tsconfig.json', '--noEmit']);
});
test('missing server metadata is diagnosed before running', () => {
  const fs = fakeFilesystem({ missing: [join(root, 'server', 'package.json')] });
  assert.throws(() => plan(['--only', 'server'], fs), /Missing server\/package.json/);
});
test('missing frontend test tsconfig is diagnosed', () => {
  const fs = fakeFilesystem({ missing: [join(root, 'client', 'tests', 'tsconfig.json')] });
  assert.throws(() => plan(['--only', 'client'], fs), /Missing client\/tests\/tsconfig.json/);
});
test('missing EPUB fixture runner is diagnosed', () => {
  const fs = fakeFilesystem({ missing: [join(root, 'server', 'scripts', 'check-epub-compatibility.mjs')] });
  assert.throws(() => plan(['--only', 'epub'], fs), /Missing server\/scripts\/check-epub-compatibility/);
});
test('every planned command has a positive timeout', () => {
  assert.ok(plan(['--full']).every((step) => Number.isInteger(step.timeoutMs) && step.timeoutMs > 0));
});
test('no planned command sends translations or uses credentials', () => {
  const commands = plan(['--full']).map(displayCommand).join('\n');
  assert.doesNotMatch(commands, /openai|translation-jobs|translate-book|api-key|dotenv|\.env/i);
});

test('empty result set is not treated as a successful release', () => {
  assert.deepEqual(summaryFor([]), { passed: 0, failed: 0, total: 0, successful: false });
});
test('a failing check prevents a successful release status', () => {
  const summary = summaryFor([{ status: 'passed' }, { status: 'failed' }]);
  assert.deepEqual(summary, { passed: 1, failed: 1, total: 2, successful: false });
});
test('all passing checks produce a successful status', () => {
  assert.equal(summaryFor([{ status: 'passed' }, { status: 'passed' }]).successful, true);
});
test('displayed commands quote file paths containing spaces', () => {
  assert.match(displayCommand({ command: '/usr/bin/node', args: ['a file.js'] }), /"a file\.js"/);
});
