import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { GENTLE_NUDGE_COPY } from '../packages/core/copy.mjs';
import { createDefaultState, recordStatEvent } from '../packages/core/state-core.mjs';
import { loadState, saveState } from '../packages/core/state-node.mjs';
import {
  installAntigravityPlugin,
  syncExtensionCore,
} from '../scripts/install-plugin.mjs';
import { runCli } from '../scripts/cli.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMemoryStream() {
  let buffer = '';
  return {
    write(chunk) {
      buffer += String(chunk);
      return true;
    },
    toString() {
      return buffer;
    },
  };
}

function snapshotFiles(rootDir) {
  const result = {};
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(rootDir, fullPath).replaceAll('\\', '/');
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        result[relPath] = fs.readFileSync(fullPath, 'utf8');
      }
    }
  }
  if (fs.existsSync(rootDir)) {
    walk(rootDir);
  }
  return result;
}

test('syncExtensionCore copies only browser-pure modules (excludes state-node.mjs) and builds core-global.js and decision-global.js', () => {
  const tmpRepo = makeTempDir('lmt-sync-repo-');
  try {
    fs.cpSync(path.join(REPO_ROOT, 'packages', 'core'), path.join(tmpRepo, 'packages', 'core'), {
      recursive: true,
    });
    fs.mkdirSync(path.join(tmpRepo, 'packages', 'extension', 'core'), { recursive: true });
    fs.copyFileSync(
      path.join(REPO_ROOT, 'packages', 'extension', 'decision.js'),
      path.join(tmpRepo, 'packages', 'extension', 'decision.js'),
    );
    // Simulate a stray state-node.mjs left in extension/core to ensure sync cleans it up.
    fs.writeFileSync(
      path.join(tmpRepo, 'packages', 'extension', 'core', 'state-node.mjs'),
      '// stale',
      'utf8',
    );

    syncExtensionCore(tmpRepo);

    const extCoreDir = path.join(tmpRepo, 'packages', 'extension', 'core');
    const copiedNames = fs.readdirSync(extCoreDir).sort();
    assert.deepEqual(copiedNames, [
      'classifier.mjs',
      'copy.mjs',
      'prompts.mjs',
      'state-core.mjs',
    ]);
    assert.equal(fs.existsSync(path.join(extCoreDir, 'state-node.mjs')), false);

    for (const fileName of copiedNames) {
      const content = fs.readFileSync(path.join(extCoreDir, fileName), 'utf8');
      assert.equal(
        content.startsWith('// GENERATED FROM packages/core — DO NOT EDIT DIRECTLY\n'),
        true,
        `${fileName} must start with generated header`,
      );
      assert.equal(/['"]node:/.test(content), false, `${fileName} must not import node:*`);
    }

    const coreGlobalPath = path.join(tmpRepo, 'packages', 'extension', 'dist', 'core-global.js');
    assert.equal(fs.existsSync(coreGlobalPath), true);
    const coreGlobalSrc = fs.readFileSync(coreGlobalPath, 'utf8');
    assert.equal(
      coreGlobalSrc.startsWith('// GENERATED FROM packages/core — DO NOT EDIT DIRECTLY\n'),
      true,
    );

    const coreSandbox = {
      console,
      Promise,
      Set,
      Map,
      Object,
      Array,
      String,
      Boolean,
      Number,
      JSON,
      Math,
      Date,
      RegExp,
      Error,
      TypeError,
      AbortController,
      setTimeout,
      clearTimeout,
    };
    coreSandbox.globalThis = coreSandbox;
    vm.runInNewContext(coreGlobalSrc, coreSandbox, { filename: coreGlobalPath });

    const core = coreSandbox.globalThis.LetMeThinkCore;
    assert.ok(core, 'LetMeThinkCore global must be defined');
    assert.equal(typeof core.getCopy, 'function');
    assert.equal(core.GENTLE_NUDGE_COPY, GENTLE_NUDGE_COPY);
    assert.deepEqual([...core.TIERS], ['off', 'low', 'medium', 'high']);
    assert.equal(typeof core.classifyPrompt, 'function');
    assert.equal(typeof core.wrapWebPromptForSingleStepHint, 'function');
    assert.equal(typeof core.mergeConfig, 'function');
    assert.equal(core.getCopy('zh').gentleNudge, GENTLE_NUDGE_COPY);
    assert.equal(core.classifyPrompt({ text: '求矩阵特征值' }).intent, 'STUDY_SOLVE');

    const decisionGlobalPath = path.join(tmpRepo, 'packages', 'extension', 'decision-global.js');
    assert.equal(fs.existsSync(decisionGlobalPath), true);
    const decisionGlobalSrc = fs.readFileSync(decisionGlobalPath, 'utf8');
    assert.equal(
      decisionGlobalSrc.startsWith('// GENERATED FROM packages/extension/decision.js — DO NOT EDIT DIRECTLY\n'),
      true,
    );

    const decisionSandbox = { queueMicrotask };
    decisionSandbox.globalThis = decisionSandbox;
    vm.runInNewContext(decisionGlobalSrc, decisionSandbox, { filename: decisionGlobalPath });

    const decision = decisionSandbox.globalThis.LetMeThinkDecision;
    assert.ok(decision, 'LetMeThinkDecision global must be defined');
    assert.equal(typeof decision.shouldInterceptKeydown, 'function');
    assert.equal(typeof decision.createSendGuard, 'function');
    assert.equal(typeof decision.decideWebSubmission, 'function');
    assert.equal(typeof decision.needsGentleNudgeForTierChange, 'function');
    assert.equal(decision.shouldInterceptKeydown({ key: 'Enter', isComposing: true }), false);
    assert.equal(decision.needsGentleNudgeForTierChange('high', 'medium'), true);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('installAntigravityPlugin is idempotent across two consecutive installs, supports --dry-run, backup, and --uninstall', () => {
  const tmpBase = makeTempDir('lmt-install-test-');
  const targetDir = path.join(tmpBase, 'plugin-target');
  try {
    // 1. Dry-run must not write anything to targetDir.
    const dryRes = installAntigravityPlugin({
      repoRoot: REPO_ROOT,
      targetDir,
      dryRun: true,
    });
    assert.equal(dryRes.dryRun, true);
    assert.equal(fs.existsSync(targetDir), false);

    // 2. First install writes plugin files, all 5 core files, and resolved mcp_config.json.
    installAntigravityPlugin({
      repoRoot: REPO_ROOT,
      targetDir,
    });

    const firstSnap = snapshotFiles(targetDir);
    assert.equal(Object.hasOwn(firstSnap, 'mcp_config.template.json'), false);
    assert.equal(Object.hasOwn(firstSnap, 'mcp_config.json'), true);
    assert.equal(Object.hasOwn(firstSnap, 'mcp_config.json.bak'), false);

    const expectedForwardDir = targetDir.replaceAll('\\', '/');
    const mcpConfig = JSON.parse(firstSnap['mcp_config.json']);
    assert.deepEqual(mcpConfig.mcpServers['let-me-think'].args, [
      `${expectedForwardDir}/scripts/mcp_server.mjs`,
    ]);
    assert.equal(firstSnap['mcp_config.json'].includes('{{PLUGIN_DIR}}'), false);
    assert.equal(firstSnap['mcp_config.json'].includes('\\'), false);

    const installedCoreFiles = fs.readdirSync(path.join(targetDir, 'core')).sort();
    assert.deepEqual(installedCoreFiles, [
      'classifier.mjs',
      'copy.mjs',
      'prompts.mjs',
      'state-core.mjs',
      'state-node.mjs',
    ]);

    // 3. Second consecutive install is completely idempotent (no .bak, identical snapshot).
    installAntigravityPlugin({
      repoRoot: REPO_ROOT,
      targetDir,
    });
    const secondSnap = snapshotFiles(targetDir);
    assert.deepEqual(secondSnap, firstSnap);
    assert.equal(Object.hasOwn(secondSnap, 'mcp_config.json.bak'), false);

    // 4. Differing existing mcp_config.json triggers backup to mcp_config.json.bak.
    const customConfig = '{"mcpServers":{"custom":true}}\n';
    fs.writeFileSync(path.join(targetDir, 'mcp_config.json'), customConfig, 'utf8');
    installAntigravityPlugin({
      repoRoot: REPO_ROOT,
      targetDir,
    });
    assert.equal(fs.readFileSync(path.join(targetDir, 'mcp_config.json.bak'), 'utf8'), customConfig);
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(targetDir, 'mcp_config.json'), 'utf8')).mcpServers['let-me-think'].args[0],
      `${expectedForwardDir}/scripts/mcp_server.mjs`,
    );

    // 5. Dry-run uninstall preserves targetDir; real uninstall removes it.
    installAntigravityPlugin({
      repoRoot: REPO_ROOT,
      targetDir,
      dryRun: true,
      uninstall: true,
    });
    assert.equal(fs.existsSync(targetDir), true);

    const cliUninstall = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'install-plugin.mjs'), '--target', targetDir, '--uninstall'],
      { encoding: 'utf8' },
    );
    assert.equal(cliUninstall.status, 0);
    assert.equal(fs.existsSync(targetDir), false);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('cli status, set (gentle nudge when lowering from high), pass (gentle nudge), and stats work against isolated statePath', async () => {
  const tmpDir = makeTempDir('lmt-cli-test-');
  const statePath = path.join(tmpDir, 'state.json');
  try {
    const initial = createDefaultState('cli-test-device');
    initial.config.level = 'medium';
    recordStatEvent(initial, { source: 'web', eventType: 'hinted', dateKey: '2026-12-31', eventId: 'w1' });
    recordStatEvent(initial, { source: 'antigravity', eventType: 'blocked', dateKey: '2026-12-31', eventId: 'a1' });
    saveState(initial, statePath);

    // status
    {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const code = await runCli(['status'], { statePath, stdout, stderr });
      assert.equal(code, 0);
      assert.equal(stderr.toString(), '');
      assert.equal(stdout.toString().includes('medium'), true);
    }

    // set high (raising from medium does NOT require --confirm)
    {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const code = await runCli(['set', 'high'], { statePath, stdout, stderr });
      assert.equal(code, 0);
      assert.equal(loadState(statePath).config.level, 'high');
    }

    // set low from high WITHOUT --confirm -> gentle nudge, state stays high, non-zero exit code
    {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const code = await runCli(['set', 'low'], { statePath, stdout, stderr });
      assert.notEqual(code, 0);
      assert.equal(stdout.toString().includes(GENTLE_NUDGE_COPY), true);
      assert.equal(loadState(statePath).config.level, 'high');
    }

    // set low from high WITH --confirm -> applies immediately
    {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const code = await runCli(['set', 'low', '--confirm'], { statePath, stdout, stderr });
      assert.equal(code, 0);
      assert.equal(loadState(statePath).config.level, 'low');
    }

    // pass WITHOUT --confirm -> gentle nudge, no pass issued
    {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const code = await runCli(['pass'], { statePath, stdout, stderr });
      assert.notEqual(code, 0);
      assert.equal(stdout.toString().includes(GENTLE_NUDGE_COPY), true);
      assert.equal(loadState(statePath).emergencyPasses.length, 0);
    }

    // pass WITH --confirm --conversation conv-99 -> issues 300s scoped pass
    {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const code = await runCli(['pass', '--confirm', '--conversation', 'conv-99'], {
        statePath,
        stdout,
        stderr,
      });
      assert.equal(code, 0);
      const saved = loadState(statePath);
      assert.equal(saved.emergencyPasses.length, 1);
      assert.equal(saved.emergencyPasses[0].scope, 'conv-99');
      assert.equal(saved.emergencyPasses[0].expiresAt - saved.emergencyPasses[0].issuedAt, 300_000);
    }

    // stats -> shows web, antigravity, and merged totals
    {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const code = await runCli(['stats'], { statePath, stdout, stderr });
      assert.equal(code, 0);
      const out = stdout.toString();
      assert.equal(out.includes('web'), true);
      assert.equal(out.includes('antigravity'), true);
      assert.equal(out.includes('hinted'), true);
      assert.equal(out.includes('blocked'), true);
    }

    // invalid tier -> exit 1 + stderr
    {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const code = await runCli(['set', 'invalid-tier'], { statePath, stdout, stderr });
      assert.equal(code, 1);
      assert.equal(stderr.toString().length > 0, true);
    }

    // bridge --port validation and startBridge delegation
    {
      const stdout = createMemoryStream();
      const stderr = createMemoryStream();
      const badPortCode = await runCli(['bridge', '--port', '99999'], { statePath, stdout, stderr });
      assert.equal(badPortCode, 1);
      assert.equal(stderr.toString().includes('Invalid --port'), true);

      for (const badArgs of [
        ['bridge', '--port', ''],
        ['bridge', '--port', '   '],
        ['bridge', '--port='],
        ['bridge', '--port=   '],
      ]) {
        const sOut = createMemoryStream();
        const sErr = createMemoryStream();
        const code = await runCli(badArgs, {
          statePath,
          stdout: sOut,
          stderr: sErr,
          startBridge: async () => {
            throw new Error('startBridge must not be called for empty --port');
          },
        });
        assert.equal(code, 1, `Expected exit 1 for ${JSON.stringify(badArgs)}`);
        assert.equal(sErr.toString().includes('Invalid --port'), true);
      }

      let calledWith = null;
      const okCode = await runCli(['bridge', '--port', '47832'], {
        statePath,
        stdout,
        stderr,
        startBridge: async (opts) => {
          calledWith = opts;
          return {
            server: { close(cb) { if (cb) cb(); } },
            port: opts.port,
            url: `http://127.0.0.1:${opts.port}`,
          };
        },
      });
      assert.equal(okCode, 0);
      assert.deepEqual(calledWith, { port: 47832, statePath });
      assert.equal(stdout.toString().includes('http://127.0.0.1:47832'), true);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('committed extension core ESM files and classic bundles load and expose expected APIs', async () => {
  const extDir = path.join(REPO_ROOT, 'packages', 'extension');
  assert.equal(fs.existsSync(path.join(extDir, 'core', 'state-node.mjs')), false);

  const [copyMod, stateCoreMod, promptsMod, classifierMod] = await Promise.all([
    import(new URL('../packages/extension/core/copy.mjs', import.meta.url)),
    import(new URL('../packages/extension/core/state-core.mjs', import.meta.url)),
    import(new URL('../packages/extension/core/prompts.mjs', import.meta.url)),
    import(new URL('../packages/extension/core/classifier.mjs', import.meta.url)),
  ]);

  assert.equal(copyMod.GENTLE_NUDGE_COPY, GENTLE_NUDGE_COPY);
  assert.equal(promptsMod.GENTLE_NUDGE_COPY, GENTLE_NUDGE_COPY);
  assert.deepEqual([...stateCoreMod.TIERS], ['off', 'low', 'medium', 'high']);
  assert.equal(typeof classifierMod.classifyPrompt, 'function');

  const coreGlobalSrc = fs.readFileSync(path.join(extDir, 'dist', 'core-global.js'), 'utf8');
  const decisionGlobalSrc = fs.readFileSync(path.join(extDir, 'decision-global.js'), 'utf8');

  const sandbox = {
    console,
    Promise,
    Set,
    Map,
    Object,
    Array,
    String,
    Boolean,
    Number,
    JSON,
    Math,
    Date,
    RegExp,
    Error,
    TypeError,
    AbortController,
    setTimeout,
    clearTimeout,
    queueMicrotask,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(coreGlobalSrc, sandbox, { filename: 'dist/core-global.js' });
  vm.runInNewContext(decisionGlobalSrc, sandbox, { filename: 'decision-global.js' });

  for (const key of [
    ...Object.keys(copyMod),
    ...Object.keys(stateCoreMod),
    ...Object.keys(promptsMod),
    ...Object.keys(classifierMod),
  ]) {
    assert.notEqual(
      sandbox.globalThis.LetMeThinkCore[key],
      undefined,
      `LetMeThinkCore must expose ${key}`,
    );
  }
  assert.equal(sandbox.globalThis.LetMeThinkCore.getCopy('zh').gentleNudge, GENTLE_NUDGE_COPY);
  assert.equal(typeof sandbox.globalThis.LetMeThinkDecision.decideWebSubmission, 'function');
  assert.equal(typeof sandbox.globalThis.LetMeThinkDecision.createSendGuard, 'function');
  assert.equal(typeof sandbox.globalThis.LetMeThinkDecision.shouldInterceptKeydown, 'function');
  assert.equal(typeof sandbox.globalThis.LetMeThinkDecision.needsGentleNudgeForTierChange, 'function');
});

