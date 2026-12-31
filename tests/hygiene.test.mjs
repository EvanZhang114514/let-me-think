import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BROWSER_PURE_CORE_FILES,
  syncExtensionCore,
} from '../scripts/install-plugin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const PERSONAL_PATH_PATTERNS = [
  /[A-Za-z]:[\\/]Users[\\/]/,
  /\/Users\/[^/\s]+/,
  /\/home\/[^/\s]+/,
];

const TEXT_EXTENSIONS = new Set([
  '.mjs',
  '.js',
  '.json',
  '.md',
  '.html',
  '.css',
  '.yml',
  '.yaml',
  '.svg',
]);

function collectTextFiles(dirPath, excludedRelPaths = new Set()) {
  const files = [];
  if (!fs.existsSync(dirPath)) {
    return files;
  }

  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absPath = path.join(currentDir, entry.name);
      const relPath = path.relative(REPO_ROOT, absPath).replaceAll('\\', '/');
      if (excludedRelPaths.has(relPath)) {
        continue;
      }
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') {
          continue;
        }
        walk(absPath);
      } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        files.push({ absPath, relPath });
      }
    }
  }

  walk(dirPath);
  return files;
}

function normalizeLf(text) {
  return String(text).replaceAll('\r\n', '\n');
}

test('hygiene: zero hardcoded personal usernames or home paths in packages/, scripts/, tests/, and docs', () => {
  const excluded = new Set(['tests/hygiene.test.mjs']);
  const candidates = [
    ...collectTextFiles(path.join(REPO_ROOT, 'packages'), excluded),
    ...collectTextFiles(path.join(REPO_ROOT, 'scripts'), excluded),
    ...collectTextFiles(path.join(REPO_ROOT, 'tests'), excluded),
  ];

  for (const docName of ['README.md', 'README.en.md']) {
    const docPath = path.join(REPO_ROOT, docName);
    if (fs.existsSync(docPath)) {
      candidates.push({ absPath: docPath, relPath: docName });
    }
  }

  const violations = [];
  for (const { absPath, relPath } of candidates) {
    const content = fs.readFileSync(absPath, 'utf8');
    for (const pattern of PERSONAL_PATH_PATTERNS) {
      const match = content.match(pattern);
      if (match) {
        violations.push(`${relPath}: matched ${pattern} (${match[0]})`);
      }
    }
  }

  assert.deepEqual(violations, [], `Found hardcoded personal paths:\n${violations.join('\n')}`);
});

test('hygiene: pure browser core modules contain zero node:* imports', () => {
  for (const fileName of BROWSER_PURE_CORE_FILES) {
    const relPath = `packages/core/${fileName}`;
    const source = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
    assert.doesNotMatch(
      source,
      /(?:^\s*import\s+|from\s+|import\s*\(\s*)['"]node:/m,
      `${relPath} must not import node:* modules`,
    );
    assert.doesNotMatch(
      source,
      /\brequire\s*\(\s*['"](?:node:|fs|path|os|crypto|http)/,
      `${relPath} must not require Node built-ins`,
    );
  }
});

test('hygiene: antigravity-plugin/rules/AGENTS.md is strictly under 2048 UTF-8 bytes', () => {
  const agentsPath = path.join(REPO_ROOT, 'packages', 'antigravity-plugin', 'rules', 'AGENTS.md');
  assert.equal(fs.existsSync(agentsPath), true, 'AGENTS.md must exist');
  const content = fs.readFileSync(agentsPath, 'utf8');
  const byteLength = Buffer.byteLength(content, 'utf8');
  assert.equal(byteLength < 2048, true, `AGENTS.md must be < 2048 bytes, got ${byteLength}`);
});

test('hygiene: committed extension core copies and global bundles match fresh syncExtensionCore output', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-hygiene-sync-'));
  try {
    fs.cpSync(path.join(REPO_ROOT, 'packages', 'core'), path.join(tmpRepo, 'packages', 'core'), {
      recursive: true,
    });
    fs.mkdirSync(path.join(tmpRepo, 'packages', 'extension'), { recursive: true });
    fs.copyFileSync(
      path.join(REPO_ROOT, 'packages', 'extension', 'decision.js'),
      path.join(tmpRepo, 'packages', 'extension', 'decision.js'),
    );

    syncExtensionCore(tmpRepo);

    const committedExtCore = fs.readdirSync(path.join(REPO_ROOT, 'packages', 'extension', 'core')).sort();
    assert.deepEqual(
      committedExtCore,
      [...BROWSER_PURE_CORE_FILES].sort(),
      'packages/extension/core must contain only browser-pure core modules',
    );

    const filesToCompare = [
      ...BROWSER_PURE_CORE_FILES.map((name) => `packages/extension/core/${name}`),
      'packages/extension/dist/core-global.js',
      'packages/extension/decision-global.js',
    ];

    for (const relPath of filesToCompare) {
      const committedPath = path.join(REPO_ROOT, relPath);
      const freshPath = path.join(tmpRepo, relPath);
      assert.equal(fs.existsSync(committedPath), true, `Missing committed generated file: ${relPath}`);
      const committed = normalizeLf(fs.readFileSync(committedPath, 'utf8'));
      const fresh = normalizeLf(fs.readFileSync(freshPath, 'utf8'));
      assert.equal(committed, fresh, `Drift detected in ${relPath}; run "npm run sync"`);
    }
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('hygiene: open-source essentials (CI workflow, bilingual READMEs, MIT LICENSE) are present', () => {
  const ciPath = path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
  const readmeZhPath = path.join(REPO_ROOT, 'README.md');
  const readmeEnPath = path.join(REPO_ROOT, 'README.en.md');
  const licensePath = path.join(REPO_ROOT, 'LICENSE');

  assert.equal(fs.existsSync(ciPath), true, 'Missing .github/workflows/ci.yml');
  assert.equal(fs.existsSync(readmeZhPath), true, 'Missing README.md');
  assert.equal(fs.existsSync(readmeEnPath), true, 'Missing README.en.md');
  assert.equal(fs.existsSync(licensePath), true, 'Missing LICENSE');

  const license = fs.readFileSync(licensePath, 'utf8');
  assert.match(license, /MIT License/);
  assert.match(license, /Copyright \(c\) 2026 Let Me Think Contributors/);

  const ci = fs.readFileSync(ciPath, 'utf8');
  assert.match(ci, /ubuntu-latest/);
  assert.match(ci, /windows-latest/);
  assert.match(ci, /npm test/);
  assert.match(ci, /npm run redteam:offline/);
});
