#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRegressionArgs, makeRegressionPlan, summaryFor, displayCommand } from './regression-plan.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const HELP = `Book Translator — release regression runner

Run from the repository root:
  node scripts/run-regression.mjs              Build and test server + client (no EPUBCheck)
  node scripts/run-regression.mjs --full       Also validate all seven source EPUBs
  node scripts/run-regression.mjs --only server
  node scripts/run-regression.mjs --only client
  node scripts/run-regression.mjs --only epub   Only run the EPUBCheck fixture suite
  node scripts/run-regression.mjs --list       Preview checks without running
  node scripts/run-regression.mjs --report path/to/file.json

Reports are written to release-reports/latest-regression.json by default.
No server is started; no OpenAI API calls are made by this runner.
`;

async function runCheck(check) {
  const started = Date.now();
  const result = await new Promise((finish) => {
    const child = spawn(check.command, check.args, {
      cwd: check.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32' && check.command === 'npm',
      env: process.env,
    });
    let finished = false;
    let timedOut = false;
    const done = (status, exitCode, detail) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      finish({ id: check.id, label: check.label, status, exitCode, durationMs: Date.now() - started, ...(detail && { detail }) });
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      // Always settle even if the child cannot be terminated promptly.
      done('failed', null, `Timed out after ${Math.ceil(check.timeoutMs / 1000)} seconds`);
    }, check.timeoutMs);
    child.stdout.on('data', (chunk) => process.stdout.write(chunk));
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.on('error', (error) => done('failed', null, error.message));
    child.on('close', (code, signal) => {
      if (timedOut) return;
      done(code === 0 ? 'passed' : 'failed', code, signal ? `Ended with signal ${signal}` : undefined);
    });
  });
  return result;
}

async function main() {
  let options;
  let plan;
  try {
    options = parseRegressionArgs(process.argv.slice(2));
    if (options.help) { console.log(HELP); return; }
    plan = makeRegressionPlan(projectRoot, options);
  } catch (error) {
    console.error(`Cannot start checks: ${error.message}`);
    console.error('Run: node scripts/run-regression.mjs --help');
    process.exitCode = 2;
    return;
  }
  console.log(`\nBook Translator — ${options.mode.toUpperCase()} regression checks (${plan.length} commands)\n`);
  if (options.list) {
    for (const check of plan) console.log(`• ${check.label}: ${displayCommand(check)}`);
    return;
  }
  const results = [];
  for (const [index, check] of plan.entries()) {
    console.log(`\n[${index + 1}/${plan.length}] ${check.label}`);
    console.log(`    ${displayCommand(check)}\n`);
    const result = await runCheck(check);
    results.push(result);
    console.log(`\n${result.status === 'passed' ? 'PASS' : 'FAIL'}: ${check.label} (${(result.durationMs / 1000).toFixed(1)}s)${result.detail ? ` — ${result.detail}` : ''}`);
  }
  const summary = summaryFor(results);
  const reportPath = isAbsolute(options.report) ? options.report : resolve(projectRoot, options.report);
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    mode: options.mode,
    selection: options.only,
    summary,
    checks: results,
    note: 'This report covers automated checks, not live OpenAI translation, human literary review, or EPUB reader visual inspection.',
  };
  try {
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
    console.log(`\nJSON report: ${reportPath}`);
  } catch (error) {
    console.error(`Could not write JSON report: ${error.message}`);
    process.exitCode = 1;
  }
  console.log(`\nResult: ${summary.passed}/${summary.total} checks passed${summary.failed ? `, ${summary.failed} failed` : ''}.`);
  if (!summary.successful) process.exitCode = 1;
}

await main();
