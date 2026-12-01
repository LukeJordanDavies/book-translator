#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const serverRoot = fileURLToPath(new URL("../", import.meta.url));
const fixtureDirectory = path.join(serverRoot, "src/tests/fixtures/epub-compatibility");
const manifestPath = path.join(fixtureDirectory, "manifest.json");
const usage = `Usage:
  node scripts/check-epub-compatibility.mjs
  node scripts/check-epub-compatibility.mjs --file "/path/to/export.epub"
  node scripts/check-epub-compatibility.mjs --exports-dir "/path/to/exports"
  node scripts/check-epub-compatibility.mjs --fixtures-only

Default: validate all source fixtures.
With --file/--exports-dir: validate source fixtures AND those exports.
Set EPUBCHECK_BIN to override the epubcheck command name.`;

const args = process.argv.slice(2);
const extraFiles = [];
let includeFixtures = true;
for (let i = 0; i < args.length; i++) {
  const option = args[i];
  if (option === "--help" || option === "-h") {
    console.log(usage);
    process.exit(0);
  }
  if (option === "--fixtures-only") continue;
  if (option === "--file" || option === "--exports-dir") {
    const value = args[++i];
    if (!value) {
      console.error(`Missing path after ${option}\n${usage}`);
      process.exit(2);
    }
    const resolved = path.resolve(value);
    if (!existsSync(resolved)) {
      console.error(`Not found: ${resolved}`);
      process.exit(2);
    }
    if (option === "--file") {
      if (!statSync(resolved).isFile() || !resolved.toLowerCase().endsWith(".epub")) {
        console.error(`Not an EPUB file: ${resolved}`);
        process.exit(2);
      }
      extraFiles.push(resolved);
    } else {
      if (!statSync(resolved).isDirectory()) {
        console.error(`Not a directory: ${resolved}`);
        process.exit(2);
      }
      const exported = readdirSync(resolved)
        .filter((name) => name.toLowerCase().endsWith(".epub"))
        .sort()
        .map((name) => path.join(resolved, name));
      if (exported.length === 0) {
        console.error(`No EPUB files found in ${resolved}`);
        process.exit(2);
      }
      extraFiles.push(...exported);
    }
    continue;
  }
  console.error(`Unknown option: ${option}\n${usage}`);
  process.exit(2);
}

const fixtures = JSON.parse(readFileSync(manifestPath, "utf8"));
const sources = includeFixtures
  ? fixtures.map((entry) => path.join(fixtureDirectory, entry.filename))
  : [];
const paths = [...new Set([...sources, ...extraFiles])];
const program = process.env.EPUBCHECK_BIN || "epubcheck";
let failed = 0;

console.log(`EPUB compatibility check: ${paths.length} books`);
for (const filename of paths) {
  console.log(`\n=== ${path.basename(filename)} ===`);
  const result = spawnSync(program, [filename], {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error) {
    if (result.error.code === "ENOENT") {
      console.error(`Cannot find '${program}'. On macOS: brew install epubcheck`);
      process.exit(2);
    }
    console.error(result.error.message);
    process.exit(2);
  }
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status === 0) {
    console.log(`PASS: ${path.basename(filename)}`);
  } else {
    failed++;
    console.error(`FAIL (exit ${result.status}): ${path.basename(filename)}`);
  }
}
console.log(`\n${paths.length - failed}/${paths.length} EPUBCheck validations passed.`);
process.exitCode = failed === 0 ? 0 : 1;
