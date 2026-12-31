import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

export const GENERATED_CORE_HEADER = '// GENERATED FROM packages/core — DO NOT EDIT DIRECTLY\n';
export const GENERATED_DECISION_HEADER = '// GENERATED FROM packages/extension/decision.js — DO NOT EDIT DIRECTLY\n';

// Strictly browser-pure modules ONLY — NEVER include state-node.mjs in extension/core.
export const BROWSER_PURE_CORE_FILES = Object.freeze([
  'state-core.mjs',
  'copy.mjs',
  'prompts.mjs',
  'classifier.mjs',
]);

// Dependency-ordered modules for the classic-script global bundle.
const CORE_BUNDLE_ORDER = Object.freeze([
  'copy.mjs',
  'state-core.mjs',
  'prompts.mjs',
  'classifier.mjs',
]);

const ALL_CORE_FILES = Object.freeze([
  ...BROWSER_PURE_CORE_FILES,
  'state-node.mjs',
]);

function normalizeLf(text) {
  return String(text).replaceAll('\r\n', '\n');
}

function writeTextIfChanged(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath, 'utf8');
    if (existing === content) {
      return false;
    }
  }
  fs.writeFileSync(filePath, content, 'utf8');
  return true;
}

function parseImportBindings(specifierList) {
  return specifierList
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const asMatch = part.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
      if (asMatch) {
        return `${asMatch[1]}: ${asMatch[2]}`;
      }
      return part;
    });
}

function transformEsmToBody(source, { resolveImport } = {}) {
  const exported = new Map();
  let code = normalizeLf(source);

  // Transform relative ES module imports into module-map destructuring.
  code = code.replace(
    /^import\s*\{([\s\S]*?)\}\s*from\s*['"](\.\/[^'"]+)['"];?\s*$/gm,
    (_match, specifiers, relSpec) => {
      const depName = path.posix.basename(relSpec);
      const bindings = parseImportBindings(specifiers);
      if (typeof resolveImport === 'function') {
        return resolveImport(depName, bindings);
      }
      return `const { ${bindings.join(', ')} } = __modules['${depName}'];`;
    },
  );

  // Collect and strip `export { ... };` re-export/named-export lists.
  code = code.replace(
    /^export\s*\{([\s\S]*?)\};?\s*$/gm,
    (_match, list) => {
      for (const rawItem of list.split(',')) {
        const item = rawItem.trim();
        if (!item) continue;
        const asMatch = item.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
        if (asMatch) {
          exported.set(asMatch[2], asMatch[1]);
        } else {
          exported.set(item, item);
        }
      }
      return '';
    },
  );

  // Strip `export` keyword from function, async function, class, const, let, var declarations.
  code = code.replace(
    /^export\s+(async\s+function|function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
    (_match, declKind, ident) => {
      exported.set(ident, ident);
      return `${declKind} ${ident}`;
    },
  );

  return {
    body: code.trim(),
    exports: exported,
  };
}

function formatExportsObject(exportsMap) {
  const entries = [];
  for (const [exportedName, localName] of exportsMap.entries()) {
    entries.push(exportedName === localName ? exportedName : `${exportedName}: ${localName}`);
  }
  return `{ ${entries.join(', ')} }`;
}

function indentBlock(text, spaces = 2) {
  const prefix = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? `${prefix}${line}` : ''))
    .join('\n');
}

function buildCoreGlobalBundle(coreDir) {
  const moduleBlocks = [];
  const spreadLines = [];

  for (const fileName of CORE_BUNDLE_ORDER) {
    const raw = fs.readFileSync(path.join(coreDir, fileName), 'utf8');
    if (/from\s+['"]node:/.test(raw)) {
      throw new Error(`Browser-pure module ${fileName} must not import node:*`);
    }
    const { body, exports } = transformEsmToBody(raw);
    const exportObj = formatExportsObject(exports);
    moduleBlocks.push(
      `  __modules['${fileName}'] = (function () {\n${indentBlock(body, 4)}\n    return ${exportObj};\n  })();`,
    );
    spreadLines.push(`    ...__modules['${fileName}'],`);
  }

  return [
    GENERATED_CORE_HEADER.trimEnd(),
    '(function () {',
    '  const __modules = Object.create(null);',
    '',
    moduleBlocks.join('\n\n'),
    '',
    '  globalThis.LetMeThinkCore = Object.freeze({',
    ...spreadLines,
    '  });',
    '})();',
    '',
  ].join('\n');
}

function buildDecisionGlobalBundle(decisionPath) {
  const raw = fs.readFileSync(decisionPath, 'utf8');
  const { body, exports } = transformEsmToBody(raw);
  const entries = [];
  for (const [exportedName, localName] of exports.entries()) {
    entries.push(
      exportedName === localName
        ? `    ${exportedName},`
        : `    ${exportedName}: ${localName},`,
    );
  }

  return [
    GENERATED_DECISION_HEADER.trimEnd(),
    '(function () {',
    indentBlock(body, 2),
    '',
    '  globalThis.LetMeThinkDecision = Object.freeze({',
    ...entries,
    '  });',
    '})();',
    '',
  ].join('\n');
}

export function syncExtensionCore(repoRoot = DEFAULT_REPO_ROOT) {
  const resolvedRoot = path.resolve(repoRoot);
  const coreSrcDir = path.join(resolvedRoot, 'packages', 'core');
  const extDir = path.join(resolvedRoot, 'packages', 'extension');
  const extCoreDir = path.join(extDir, 'core');
  const extDistDir = path.join(extDir, 'dist');
  const decisionPath = path.join(extDir, 'decision.js');

  fs.mkdirSync(extCoreDir, { recursive: true });
  fs.mkdirSync(extDistDir, { recursive: true });

  // Remove any non-browser-pure or stale files (especially state-node.mjs) from extension/core.
  const allowedSet = new Set(BROWSER_PURE_CORE_FILES);
  for (const entry of fs.readdirSync(extCoreDir, { withFileTypes: true })) {
    if (!allowedSet.has(entry.name)) {
      fs.rmSync(path.join(extCoreDir, entry.name), { recursive: true, force: true });
    }
  }

  const copiedFiles = [];
  for (const fileName of BROWSER_PURE_CORE_FILES) {
    const srcPath = path.join(coreSrcDir, fileName);
    const destPath = path.join(extCoreDir, fileName);
    const srcText = normalizeLf(fs.readFileSync(srcPath, 'utf8'));
    if (/from\s+['"]node:/.test(srcText)) {
      throw new Error(`Browser-pure module ${fileName} must not import node:*`);
    }
    const output = `${GENERATED_CORE_HEADER}\n${srcText.trimStart()}`;
    writeTextIfChanged(destPath, output.endsWith('\n') ? output : `${output}\n`);
    copiedFiles.push(destPath);
  }

  const coreGlobalPath = path.join(extDistDir, 'core-global.js');
  const coreGlobalBundle = buildCoreGlobalBundle(coreSrcDir);
  writeTextIfChanged(coreGlobalPath, coreGlobalBundle);

  const decisionGlobalPath = path.join(extDir, 'decision-global.js');
  const decisionGlobalBundle = buildDecisionGlobalBundle(decisionPath);
  writeTextIfChanged(decisionGlobalPath, decisionGlobalBundle);

  return {
    copiedFiles,
    coreGlobalPath,
    decisionGlobalPath,
  };
}

function collectFilesRecursive(baseDir, currentDir = baseDir) {
  const results = [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const absPath = path.join(currentDir, entry.name);
    const relPath = path.relative(baseDir, absPath).replaceAll('\\', '/');
    if (entry.isDirectory()) {
      if (relPath === 'core') {
        continue;
      }
      results.push(...collectFilesRecursive(baseDir, absPath));
    } else if (entry.isFile()) {
      results.push({ absPath, relPath });
    }
  }
  return results;
}

export function installAntigravityPlugin({
  repoRoot = DEFAULT_REPO_ROOT,
  targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'let-me-think'),
  dryRun = false,
  uninstall = false,
} = {}) {
  const resolvedRoot = path.resolve(repoRoot);
  const resolvedTarget = path.resolve(targetDir);

  if (uninstall) {
    const existed = fs.existsSync(resolvedTarget);
    if (!dryRun && existed) {
      fs.rmSync(resolvedTarget, { recursive: true, force: true });
    }
    return {
      action: 'uninstall',
      dryRun: Boolean(dryRun),
      targetDir: resolvedTarget,
      existed,
      removed: !dryRun && existed,
    };
  }

  const pluginSrcDir = path.join(resolvedRoot, 'packages', 'antigravity-plugin');
  const coreSrcDir = path.join(resolvedRoot, 'packages', 'core');
  const templatePath = path.join(pluginSrcDir, 'mcp_config.template.json');

  const plannedWrites = [];
  for (const { absPath, relPath } of collectFilesRecursive(pluginSrcDir)) {
    if (relPath === 'mcp_config.template.json') {
      continue;
    }
    const content = normalizeLf(fs.readFileSync(absPath, 'utf8'));
    plannedWrites.push({
      destPath: path.join(resolvedTarget, relPath),
      content,
    });
  }

  for (const fileName of ALL_CORE_FILES) {
    const srcPath = path.join(coreSrcDir, fileName);
    const content = normalizeLf(fs.readFileSync(srcPath, 'utf8'));
    plannedWrites.push({
      destPath: path.join(resolvedTarget, 'core', fileName),
      content,
    });
  }

  const forwardTargetDir = resolvedTarget.replaceAll('\\', '/');
  const templateRaw = normalizeLf(fs.readFileSync(templatePath, 'utf8'));
  const resolvedMcpConfig = templateRaw.replaceAll('{{PLUGIN_DIR}}', forwardTargetDir);
  const mcpConfigDest = path.join(resolvedTarget, 'mcp_config.json');
  const mcpBackupDest = path.join(resolvedTarget, 'mcp_config.json.bak');

  let existingMcpConfig = null;
  let needsBackup = false;
  if (fs.existsSync(mcpConfigDest)) {
    existingMcpConfig = fs.readFileSync(mcpConfigDest, 'utf8');
    if (existingMcpConfig !== resolvedMcpConfig) {
      needsBackup = true;
    }
  }

  plannedWrites.push({
    destPath: mcpConfigDest,
    content: resolvedMcpConfig,
  });

  if (!dryRun) {
    if (needsBackup && existingMcpConfig !== null) {
      writeTextIfChanged(mcpBackupDest, existingMcpConfig);
    }
    for (const item of plannedWrites) {
      writeTextIfChanged(item.destPath, item.content);
    }
  }

  return {
    action: 'install',
    dryRun: Boolean(dryRun),
    targetDir: resolvedTarget,
    files: plannedWrites.map((item) => item.destPath),
    backedUp: needsBackup,
    mcpConfigPath: mcpConfigDest,
  };
}

function parseInstallerArgs(argv) {
  const opts = {
    syncOnly: false,
    dryRun: false,
    uninstall: false,
    targetDir: undefined,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--sync-only') {
      opts.syncOnly = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--uninstall') {
      opts.uninstall = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--target') {
      if (i + 1 >= argv.length || !argv[i + 1]) {
        throw new Error('Missing value for --target');
      }
      opts.targetDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--target=')) {
      const value = arg.slice('--target='.length);
      if (!value) {
        throw new Error('Missing value for --target');
      }
      opts.targetDir = value;
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }
  return opts;
}

function printHelp() {
  process.stdout.write(
    [
      'Usage: node scripts/install-plugin.mjs [options]',
      '',
      'Options:',
      '  --sync-only      Sync browser-pure core modules and build classic bundles only',
      '  --target <dir>   Override Antigravity plugin installation directory',
      '  --dry-run        Preview install/uninstall without modifying the target directory',
      '  --uninstall      Remove the installed Antigravity plugin directory',
      '  -h, --help       Show this help message',
      '',
    ].join('\n'),
  );
}

const isMain =
  Boolean(process.argv[1])
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  try {
    const opts = parseInstallerArgs(process.argv.slice(2));
    if (opts.help) {
      printHelp();
      process.exit(0);
    }

    if (opts.syncOnly) {
      const synced = syncExtensionCore(DEFAULT_REPO_ROOT);
      process.stdout.write(
        `Synced ${synced.copiedFiles.length} extension core modules and built dist/core-global.js + decision-global.js.\n`,
      );
      process.exit(0);
    }

    if (!opts.dryRun && !opts.uninstall) {
      syncExtensionCore(DEFAULT_REPO_ROOT);
    }

    const result = installAntigravityPlugin({
      repoRoot: DEFAULT_REPO_ROOT,
      targetDir: opts.targetDir,
      dryRun: opts.dryRun,
      uninstall: opts.uninstall,
    });

    if (result.action === 'uninstall') {
      process.stdout.write(
        `${result.dryRun ? '[dry-run] ' : ''}Uninstall ${result.targetDir} (existed=${result.existed}, removed=${result.removed}).\n`,
      );
    } else {
      process.stdout.write(
        `${result.dryRun ? '[dry-run] ' : ''}Installed Let Me Think plugin to ${result.targetDir} (${result.files.length} files, backedUp=${result.backedUp}).\n`,
      );
    }
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
