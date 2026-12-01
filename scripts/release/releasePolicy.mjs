// Pure helpers used by the release preflight and its tests.
export const VERSION = '1.0.0';
export const TAG = `v${VERSION}`;

export function unsafeTrackedReason(filePath) {
  const p = filePath.replaceAll('\\', '/').replace(/^\.\//, '');
  const base = p.split('/').at(-1);
  if (/^\.env(?:\..*)?$/i.test(base) && base !== '.env.example') {
    return 'environment file (possible API keys)';
  }
  if (/\.(?:sqlite|sqlite3|db)(?:-(?:shm|wal|journal))?$/i.test(base)) {
    return 'SQLite database or journal';
  }
  if (/(?:^|\/)(?:uploads|translated-books|release-reports)\//i.test(p)) {
    return 'local generated/user data';
  }
  if (/\.(?:pem|p12|pfx|key)$/i.test(base)) return 'possible private key';
  return null;
}

export function readableReadme(markdown) {
  // Detect a placeholder README without presuming exact language/headings.
  return typeof markdown === 'string' && markdown.trim().length >= 300 && /^#\s+/m.test(markdown)
    && /^##\s+/m.test(markdown);
}

export function versionIssues(clientPkg, serverPkg, clientLock = null) {
  const issues = [];
  if (clientPkg?.version !== VERSION) issues.push(`client/package.json must have version ${VERSION}`);
  if (serverPkg?.version !== VERSION) issues.push(`server/package.json must have version ${VERSION}`);
  const lockVersion = clientLock?.packages?.['']?.version;
  if (clientLock && lockVersion && lockVersion !== VERSION) {
    issues.push(`client/package-lock.json root version is ${lockVersion}, expected ${VERSION}`);
  }
  return issues;
}

export function likelyOpenAiKey(text) {
  // Do not display matching tokens in preflight output.
  return /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/.test(text);
}
