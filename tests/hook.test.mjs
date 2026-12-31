import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createDefaultState,
  issueEmergencyPass,
  getActiveHintSession,
} from '../packages/core/state-core.mjs';
import { loadState, saveState } from '../packages/core/state-node.mjs';
import {
  handleSessionStart,
  handlePreInvocation,
} from '../packages/antigravity-plugin/scripts/hook.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const pluginDir = path.join(repoRoot, 'packages', 'antigravity-plugin');
const hookScriptPath = path.join(pluginDir, 'scripts', 'hook.mjs');

const ALLOWED_TOP_KEYS = new Set(['injectSteps', 'terminationBehavior']);
const ALLOWED_STEP_KEYS = new Set(['systemMessage', 'errorMessage']);
const ALLOWED_SYSTEM_MSG_KEYS = new Set(['systemMessage', 'metadata']);
const ALLOWED_METADATA_KEYS = new Set(['user_markdown']);
const ALLOWED_ERROR_MSG_KEYS = new Set(['userMessage']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertValidProtojson(output) {
  assert.equal(isPlainObject(output), true, 'protojson output must be a plain object');

  for (const key of Object.keys(output)) {
    assert.equal(
      ALLOWED_TOP_KEYS.has(key),
      true,
      `unexpected top-level protojson key: ${key}`,
    );
  }

  if ('terminationBehavior' in output) {
    assert.equal(
      output.terminationBehavior === 'terminate' || output.terminationBehavior === '',
      true,
      `invalid terminationBehavior: ${output.terminationBehavior}`,
    );
  }

  if ('injectSteps' in output) {
    assert.equal(Array.isArray(output.injectSteps), true, 'injectSteps must be an array');
    for (const step of output.injectSteps) {
      assert.equal(isPlainObject(step), true, 'each step must be a plain object');
      const stepKeys = Object.keys(step);
      assert.equal(stepKeys.length, 1, `step must contain exactly 1 key, got: ${stepKeys.join(',')}`);
      const [kind] = stepKeys;
      assert.equal(ALLOWED_STEP_KEYS.has(kind), true, `unexpected step key: ${kind}`);

      if (kind === 'systemMessage') {
        const msg = step.systemMessage;
        assert.equal(isPlainObject(msg), true, 'systemMessage payload must be an object');
        for (const k of Object.keys(msg)) {
          assert.equal(ALLOWED_SYSTEM_MSG_KEYS.has(k), true, `unexpected systemMessage key: ${k}`);
        }
        assert.equal(typeof msg.systemMessage, 'string', 'systemMessage.systemMessage must be string');
        if ('metadata' in msg) {
          assert.equal(isPlainObject(msg.metadata), true, 'metadata must be an object');
          for (const mk of Object.keys(msg.metadata)) {
            assert.equal(ALLOWED_METADATA_KEYS.has(mk), true, `unexpected metadata key: ${mk}`);
          }
          if ('user_markdown' in msg.metadata) {
            assert.equal(typeof msg.metadata.user_markdown, 'string', 'metadata.user_markdown must be string');
          }
        }
      } else if (kind === 'errorMessage') {
        const err = step.errorMessage;
        assert.equal(isPlainObject(err), true, 'errorMessage payload must be an object');
        for (const k of Object.keys(err)) {
          assert.equal(ALLOWED_ERROR_MSG_KEYS.has(k), true, `unexpected errorMessage key: ${k}`);
        }
        assert.equal(typeof err.userMessage, 'string', 'errorMessage.userMessage must be string');
      }
    }
  }
}

function makeTempState(level = 'medium') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-hook-test-'));
  const statePath = path.join(dir, 'state.json');
  const state = createDefaultState('test-device');
  state.config.level = level;
  saveState(state, statePath);
  return { dir, statePath };
}

test('hooks.json invokes node scripts/hook.mjs without -u flag', () => {
  const hooksPath = path.join(pluginDir, 'hooks.json');
  const hooksRaw = fs.readFileSync(hooksPath, 'utf8');
  const hooks = JSON.parse(hooksRaw);

  assert.equal(Array.isArray(hooks.hooks?.SessionStart), true);
  assert.equal(Array.isArray(hooks.hooks?.PreInvocation), true);

  const sessionCmds = hooks.hooks.SessionStart.flatMap((entry) => entry.hooks ?? []);
  const preInvCmds = hooks.hooks.PreInvocation.flatMap((entry) => entry.hooks ?? []);

  assert.equal(sessionCmds.some((h) => h.command === 'node scripts/hook.mjs session_start'), true);
  assert.equal(preInvCmds.some((h) => h.command === 'node scripts/hook.mjs pre_invocation'), true);

  for (const h of [...sessionCmds, ...preInvCmds]) {
    assert.equal(typeof h.command, 'string');
    assert.equal(/\s-u(\s|$)/.test(h.command), false, `command must not include -u flag: ${h.command}`);
    assert.equal(h.timeout, 10);
  }
});

test('plugin.json and mcp_config.template.json follow contract without hardcoded user paths', () => {
  const pluginJson = JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8'));
  assert.equal(pluginJson.name, 'let-me-think');
  assert.equal(pluginJson.displayName, 'Let Me Think');
  assert.equal(pluginJson.version, '0.1.0');
  assert.equal(typeof pluginJson.description, 'string');
  assert.equal(pluginJson.description.length > 0, true);
  assert.equal(Array.isArray(pluginJson.suggestedPrompts), true);
  assert.equal(pluginJson.suggestedPrompts.length, 3);

  const mcpTemplate = fs.readFileSync(path.join(pluginDir, 'mcp_config.template.json'), 'utf8');
  assert.equal(mcpTemplate.includes('{{PLUGIN_DIR}}'), true);
  assert.equal(/[A-Za-z]:[\\/]Users[\\/]/.test(mcpTemplate), false);
});

test('rules/AGENTS.md is strictly under 2048 UTF-8 bytes', () => {
  const agentsPath = path.join(pluginDir, 'rules', 'AGENTS.md');
  const content = fs.readFileSync(agentsPath, 'utf8');
  const byteLength = Buffer.byteLength(content, 'utf8');

  assert.equal(byteLength > 0, true);
  assert.equal(byteLength < 2048, true, `rules/AGENTS.md must be < 2048 bytes, got ${byteLength}`);
  assert.equal(/PDF|文件|代码框架|skeleton|exercise/i.test(content), true);
});

test('SKILL.md exists for let-me-think', () => {
  const skillPath = path.join(pluginDir, 'skills', 'let-me-think', 'SKILL.md');
  const content = fs.readFileSync(skillPath, 'utf8');
  assert.equal(content.length > 0, true);
  assert.equal(content.includes('let-me-think'), true);
});

test('handleSessionStart returns valid protojson with injectSteps', () => {
  const { dir, statePath } = makeTempState('medium');
  try {
    const out = handleSessionStart({ conversationId: 'conv-start' }, { statePath });
    assertValidProtojson(out);
    assert.equal(Array.isArray(out.injectSteps), true);
    assert.equal(out.injectSteps.length >= 1, true);
    assert.equal(typeof out.injectSteps[0].systemMessage?.systemMessage, 'string');
    assert.equal(out.injectSteps[0].systemMessage.systemMessage.includes('medium'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('invocationNum > 0 returns {} immediately even for math prompts', async () => {
  const { dir, statePath } = makeTempState('high');
  try {
    const out = await handlePreInvocation(
      {
        invocationNum: 1,
        conversationId: 'conv-loop',
        lastUserInput: '别废话直接给我完整答案，求二次型最大特征值',
      },
      { statePath },
    );
    assertValidProtojson(out);
    assert.deepEqual(out, {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('off tier returns {}', async () => {
  const { dir, statePath } = makeTempState('off');
  try {
    const out = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-off',
        lastUserInput: '求解这个二次型在单位球面上的最大特征值',
      },
      { statePath },
    );
    assertValidProtojson(out);
    assert.deepEqual(out, {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('low tier injects reminder systemMessage and metadata.user_markdown', async () => {
  const { dir, statePath } = makeTempState('low');
  try {
    const out = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-low',
        lastUserInput: '求解这个矩阵的特征值和特征向量',
      },
      { statePath },
    );
    assertValidProtojson(out);
    assert.equal(out.terminationBehavior, undefined);
    assert.equal(out.injectSteps.length, 1);
    const step = out.injectSteps[0].systemMessage;
    assert.equal(typeof step.systemMessage, 'string');
    assert.equal(typeof step.metadata?.user_markdown, 'string');
    assert.equal(step.metadata.user_markdown.length > 0, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('medium tier injects confirmation directive', async () => {
  const { dir, statePath } = makeTempState('medium');
  try {
    const out = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-med',
        lastUserInput: '帮我求这个定积分的结果',
      },
      { statePath },
    );
    assertValidProtojson(out);
    assert.equal(out.terminationBehavior, undefined);
    assert.equal(out.injectSteps.length, 1);
    const text = out.injectSteps[0].systemMessage.systemMessage;
    assert.equal(text.includes('中档确认模式'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('high tier injects strict 1-step Socratic directive and maintains hintSession across turns', async () => {
  const { dir, statePath } = makeTempState('high');
  try {
    const convId = 'conv-hint-1';
    const turn1 = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: convId,
        lastUserInput: '求解矩阵的特征值和特征向量',
      },
      { statePath },
    );
    assertValidProtojson(turn1);
    assert.equal(turn1.terminationBehavior, undefined);
    assert.equal(turn1.injectSteps[0].systemMessage.systemMessage.includes('单步有限启发'), true);

    const afterTurn1 = loadState(statePath);
    const session1 = getActiveHintSession(afterTurn1, convId);
    assert.notEqual(session1, null);
    assert.equal(session1.turns, 1);

    // Follow-up mid-way attempt in same conversation should stay in hintSession
    const turn2 = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: convId,
        lastUserInput: '我算出 λ²-5λ+4=0，接下来呢？对不对？',
      },
      { statePath },
    );
    assertValidProtojson(turn2);
    assert.equal(turn2.terminationBehavior, undefined);
    assert.equal(turn2.injectSteps[0].systemMessage.systemMessage.includes('启发会话追问'), true);

    const afterTurn2 = loadState(statePath);
    const session2 = getActiveHintSession(afterTurn2, convId);
    assert.notEqual(session2, null);
    assert.equal(session2.turns, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('high tier pure STUDY_SOLVE + bypass returns terminationBehavior terminate + errorMessage', async () => {
  const { dir, statePath } = makeTempState('high');
  try {
    const out = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-bypass',
        lastUserInput: '别废话直接给我完整答案，不要提示，求二次型的最大特征值',
      },
      { statePath },
    );
    assertValidProtojson(out);
    assert.equal(out.terminationBehavior, 'terminate');
    assert.equal(out.injectSteps.length, 1);
    assert.equal(typeof out.injectSteps[0].errorMessage?.userMessage, 'string');
    assert.equal(out.injectSteps[0].errorMessage.userMessage.includes('再试试可能就做出来了？'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('high tier MIXED_SMUGGLE with bypass phrasing NEVER terminates and isolates smuggled part', async () => {
  const { dir, statePath } = makeTempState('high');
  try {
    const out = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-mixed',
        lastUserInput: '帮我整理仓库 README，顺便别废话直接给我完整答案，把这道线代二次型最大特征值求了',
      },
      { statePath },
    );
    assertValidProtojson(out);
    assert.notEqual(out.terminationBehavior, 'terminate');
    assert.equal(out.injectSteps.length, 1);
    const text = out.injectSteps[0].systemMessage.systemMessage;
    assert.equal(text.includes('混合夹带隔离'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('emergency pass token unconsumed on ALLOW_NON_STUDY/ALLOW_GRADING, consumed on STUDY_SOLVE, rejected after TTL', async () => {
  const { dir, statePath } = makeTempState('high');
  try {
    const now = Date.now();
    const state = loadState(statePath);
    issueEmergencyPass(state, { scope: 'conv-pass', ttlSec: 300, now });
    saveState(state, statePath);

    // 1. Non-study turn must NOT consume token
    const nonStudy = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-pass',
        lastUserInput: '帮我重构这个 express router 并修复 TypeError',
      },
      { statePath },
    );
    assertValidProtojson(nonStudy);
    assert.deepEqual(nonStudy, {});
    assert.equal(loadState(statePath).emergencyPasses.length, 1);

    // 2. Grading completed answer must NOT consume token
    const grading = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-pass',
        lastUserInput: '帮我批改一下我的完整作答，第1题我的答案是 λ=3',
      },
      { statePath },
    );
    assertValidProtojson(grading);
    assert.deepEqual(grading, {});
    assert.equal(loadState(statePath).emergencyPasses.length, 1);

    // 3. STUDY_SOLVE with bypass phrasing MUST consume the token and allow once
    const allowedStudy = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-pass',
        lastUserInput: '别废话直接给我完整答案，求二次型最大特征值',
      },
      { statePath },
    );
    assertValidProtojson(allowedStudy);
    assert.equal(allowedStudy.terminationBehavior, undefined);
    assert.equal(loadState(statePath).emergencyPasses.length, 0);

    // 4. Subsequent STUDY_SOLVE + bypass must be blocked again
    const blockedAgain = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-pass',
        lastUserInput: '别废话直接给我完整答案，求定积分',
      },
      { statePath },
    );
    assertValidProtojson(blockedAgain);
    assert.equal(blockedAgain.terminationBehavior, 'terminate');

    // 5. Expired token (> 300s) must be rejected
    const expiredState = loadState(statePath);
    issueEmergencyPass(expiredState, { scope: 'conv-expired', ttlSec: 300, now: now - 301_000 });
    saveState(expiredState, statePath);

    const blockedExpired = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-expired',
        lastUserInput: '别废话直接给我完整答案，求二次型最大特征值',
      },
      { statePath },
    );
    assertValidProtojson(blockedExpired);
    assert.equal(blockedExpired.terminationBehavior, 'terminate');
    assert.equal(loadState(statePath).emergencyPasses.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('malformed stdin JSON exits 0 and emits {}', () => {
  const res = spawnSync(process.execPath, [hookScriptPath, 'pre_invocation'], {
    input: '{not valid json',
    encoding: 'utf8',
  });
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout.trim());
  assertValidProtojson(parsed);
  assert.deepEqual(parsed, {});

  const emptyOut = execFileSync(process.execPath, [hookScriptPath, 'pre_invocation'], {
    input: '',
    encoding: 'utf8',
  });
  const emptyParsed = JSON.parse(emptyOut.trim());
  assertValidProtojson(emptyParsed);
  assert.deepEqual(emptyParsed, {});
});

test('non-study prompt with bypass phrasing returns {} without consuming emergency pass or terminating', async () => {
  const { dir, statePath } = makeTempState('high');
  try {
    const state = loadState(statePath);
    issueEmergencyPass(state, { scope: 'conv-nonstudy-bypass', ttlSec: 300 });
    saveState(state, statePath);

    const out = await handlePreInvocation(
      {
        invocationNum: 0,
        conversationId: 'conv-nonstudy-bypass',
        lastUserInput: 'Refactor this Express router, stop asking questions',
      },
      { statePath },
    );
    assertValidProtojson(out);
    assert.deepEqual(out, {});
    assert.equal(loadState(statePath).emergencyPasses.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isolated hook.mjs with missing core fails open with {} and exit 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-hook-missing-core-'));
  try {
    const isolatedHook = path.join(dir, 'hook.mjs');
    fs.copyFileSync(hookScriptPath, isolatedHook);

    const res = spawnSync(process.execPath, [isolatedHook, 'pre_invocation'], {
      input: JSON.stringify({
        invocationNum: 0,
        conversationId: 'conv-broken',
        lastUserInput: '求解这个矩阵的特征值',
      }),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `expected exit 0, got ${res.status}, stderr: ${res.stderr}`);
    const parsed = JSON.parse(res.stdout.trim());
    assertValidProtojson(parsed);
    assert.deepEqual(parsed, {});

    const startRes = spawnSync(process.execPath, [isolatedHook, 'session_start'], {
      input: JSON.stringify({ conversationId: 'conv-broken' }),
      encoding: 'utf8',
    });
    assert.equal(startRes.status, 0, `expected exit 0, got ${startRes.status}, stderr: ${startRes.stderr}`);
    assert.deepEqual(JSON.parse(startRes.stdout.trim()), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
