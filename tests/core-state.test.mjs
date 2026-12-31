import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  TIERS,
  EVENT_TYPES,
  SOURCES,
  localDateKey,
  createDefaultState,
  sanitizeConfigPatch,
  mergeConfig,
  recordStatEvent,
  issueEmergencyPass,
  consumeEmergencyPass,
  startHintSession,
  getActiveHintSession,
  clearHintSession,
} from '../packages/core/state-core.mjs';
import {
  defaultStatePath,
  loadState,
  saveState,
} from '../packages/core/state-node.mjs';
import {
  DEFAULT_LOCALE,
  GENTLE_NUDGE_COPY,
  getCopy,
} from '../packages/core/copy.mjs';
import {
  GENTLE_NUDGE_COPY as PROMPTS_GENTLE_NUDGE_COPY,
  buildLowReminder,
  buildMediumConfirmDirective,
  buildHighSocraticDirective,
  buildHighBypassBlockMessage,
  wrapWebPromptForSingleStepHint,
} from '../packages/core/prompts.mjs';

const PURE_CORE_FILES = [
  'packages/core/state-core.mjs',
  'packages/core/copy.mjs',
  'packages/core/prompts.mjs',
  'packages/core/classifier.mjs',
];

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-core-test-'));
}

test('pure core modules contain zero node:* imports', () => {
  for (const relPath of PURE_CORE_FILES) {
    const absPath = path.resolve(relPath);
    const source = fs.readFileSync(absPath, 'utf8');
    assert.doesNotMatch(
      source,
      /(?:from\s+|import\s*\(\s*)['"]node:/,
      `${relPath} must not import node:* modules`,
    );
    assert.doesNotMatch(
      source,
      /\brequire\s*\(\s*['"](?:node:|fs|path|os|crypto|http)/,
      `${relPath} must not require Node built-ins`,
    );
  }
});

test('createDefaultState uses medium tier and ollama disabled', () => {
  assert.deepEqual(TIERS, ['off', 'low', 'medium', 'high']);
  assert.deepEqual(EVENT_TYPES, [
    'reminded',
    'prompted',
    'blocked',
    'hinted',
    'emergencyPass',
    'mixedIsolated',
    'notStudyOverride',
  ]);
  assert.deepEqual(SOURCES, ['web', 'antigravity']);

  const state = createDefaultState('device-alpha');
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.config.level, 'medium');
  assert.equal(state.config.ollamaEnabled, false);
  assert.equal(state.config.ollamaModel, 'qwen3.5:9b');
  assert.equal(state.config.updatedAt, 0);
  assert.equal(state.config.deviceId, 'device-alpha');
  assert.deepEqual(state.statsBySource, { web: {}, antigravity: {} });
  assert.deepEqual(state.seenEventIds, []);
  assert.deepEqual(state.emergencyPasses, []);
  assert.deepEqual(state.hintSessions, {});

  const key = localDateKey(new Date(2026, 0, 5, 12, 0, 0).getTime());
  assert.equal(key, '2026-01-05');
});

test('saveState and loadState round-trip atomically, handle concurrent writes, and leave no temp files', () => {
  const tmpDir = makeTempDir();
  try {
    assert.equal(
      defaultStatePath(),
      path.join(os.homedir(), '.let-me-think', 'state.json'),
    );

    const statePath = path.join(tmpDir, 'nested', 'state.json');

    // Missing file returns default state
    const missing = loadState(statePath);
    assert.equal(missing.config.level, 'medium');
    assert.equal(missing.schemaVersion, 1);

    // Round-trip save & load
    const state = createDefaultState('dev-1');
    state.config.level = 'high';
    state.config.updatedAt = 12345;
    recordStatEvent(state, {
      source: 'antigravity',
      eventType: 'blocked',
      dateKey: '2026-12-31',
      eventId: 'evt-roundtrip',
    });
    saveState(state, statePath);

    const loaded = loadState(statePath);
    assert.deepEqual(loaded, state);

    // Concurrent-style repeated saves leave valid JSON and no .tmp files
    for (let i = 0; i < 20; i++) {
      const s = createDefaultState(`dev-${i}`);
      s.config.updatedAt = i;
      s.config.level = TIERS[i % TIERS.length];
      saveState(s, statePath);
    }
    const finalLoaded = loadState(statePath);
    assert.equal(finalLoaded.config.updatedAt, 19);

    const files = fs.readdirSync(path.dirname(statePath));
    assert.deepEqual(files, ['state.json']);

    // Corrupt JSON returns default state instead of throwing
    fs.writeFileSync(statePath, '{not valid json', 'utf8');
    const recovered = loadState(statePath);
    assert.equal(recovered.config.level, 'medium');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('mergeConfig resolves updatedAt LWW and breaks ties deterministically with deviceId', () => {
  const a = { level: 'high', ollamaEnabled: false, ollamaModel: 'qwen3.5:9b', updatedAt: 1000, deviceId: 'dev-a' };
  const b = { level: 'low', ollamaEnabled: true, ollamaModel: 'qwen3.5:9b', updatedAt: 2000, deviceId: 'dev-b' };

  assert.equal(mergeConfig(a, b).level, 'low');
  assert.equal(mergeConfig(b, a).level, 'low');

  const tieA = { level: 'medium', ollamaEnabled: false, ollamaModel: 'qwen3.5:9b', updatedAt: 5000, deviceId: 'alpha' };
  const tieB = { level: 'high', ollamaEnabled: true, ollamaModel: 'qwen3.5:9b', updatedAt: 5000, deviceId: 'beta' };

  // Same result regardless of argument order
  const mergedAB = mergeConfig(tieA, tieB);
  const mergedBA = mergeConfig(tieB, tieA);
  assert.deepEqual(mergedAB, mergedBA);
  assert.equal(mergedAB.deviceId, 'beta');
  assert.equal(mergedAB.level, 'high');

  // sanitizeConfigPatch strips unknown and prototype-pollution keys
  const malicious = JSON.parse(
    '{"level":"high","ollamaEnabled":true,"ollamaModel":"llama3","updatedAt":99,"deviceId":"d1","extra":"bad","__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2}}',
  );
  const clean = sanitizeConfigPatch(malicious);
  assert.deepEqual(clean, {
    level: 'high',
    ollamaEnabled: true,
    ollamaModel: 'llama3',
    updatedAt: 99,
    deviceId: 'd1',
  });
  assert.equal(Object.hasOwn(clean, '__proto__'), false);
  assert.equal(Object.hasOwn(clean, 'constructor'), false);
  assert.equal(Object.hasOwn(clean, 'prototype'), false);
  assert.equal(({}).polluted, undefined);

  // Invalid values are ignored
  assert.deepEqual(
    sanitizeConfigPatch({ level: 'extreme', ollamaEnabled: 'yes', ollamaModel: '', updatedAt: -1 }),
    {},
  );
});

test('recordStatEvent validates dateKey/eventType, blocks __proto__/constructor, and dedups eventId', () => {
  const state = createDefaultState('dev-stats');

  // Valid record
  assert.equal(
    recordStatEvent(state, {
      source: 'web',
      eventType: 'hinted',
      dateKey: '2026-12-31',
      eventId: 'id-1',
    }),
    true,
  );
  assert.equal(state.statsBySource.web['2026-12-31'].hinted, 1);

  // Duplicate eventId rejected
  assert.equal(
    recordStatEvent(state, {
      source: 'web',
      eventType: 'hinted',
      dateKey: '2026-12-31',
      eventId: 'id-1',
    }),
    false,
  );
  assert.equal(state.statsBySource.web['2026-12-31'].hinted, 1);

  // Invalid source, eventType, dateKey, and prototype-pollution keys rejected
  assert.equal(recordStatEvent(state, { source: '__proto__', eventType: 'hinted', dateKey: '2026-12-31' }), false);
  assert.equal(recordStatEvent(state, { source: 'web', eventType: 'constructor', dateKey: '2026-12-31' }), false);
  assert.equal(recordStatEvent(state, { source: 'web', eventType: 'prototype', dateKey: '2026-12-31' }), false);
  assert.equal(recordStatEvent(state, { source: 'web', eventType: 'hinted', dateKey: '__proto__' }), false);
  assert.equal(recordStatEvent(state, { source: 'web', eventType: 'hinted', dateKey: '2026/12/31' }), false);
  assert.equal(recordStatEvent(state, { source: 'web', eventType: 'hinted', dateKey: 'not-a-date' }), false);
  assert.equal(recordStatEvent(state, { source: 'mobile', eventType: 'hinted', dateKey: '2026-12-31' }), false);
  assert.equal(recordStatEvent(state, { source: 'web', eventType: 'unknown', dateKey: '2026-12-31' }), false);

  // Caps seenEventIds at 500 entries
  for (let i = 0; i < 600; i++) {
    assert.equal(
      recordStatEvent(state, {
        source: 'antigravity',
        eventType: 'reminded',
        dateKey: '2026-12-31',
        eventId: `bulk-${i}`,
      }),
      true,
    );
  }
  assert.equal(state.seenEventIds.length, 500);
  // Most recent ID is still deduplicated
  assert.equal(
    recordStatEvent(state, {
      source: 'antigravity',
      eventType: 'reminded',
      dateKey: '2026-12-31',
      eventId: 'bulk-599',
    }),
    false,
  );
});

test('emergency pass respects scope, single-use consumption, and 300s TTL', () => {
  const state = createDefaultState('dev-pass');
  const t0 = 1_700_000_000_000;

  const scoped = issueEmergencyPass(state, { scope: 'conv-1', now: t0 });
  assert.equal(scoped.scope, 'conv-1');
  assert.equal(scoped.issuedAt, t0);
  assert.equal(scoped.expiresAt, t0 + 300_000);
  assert.equal(typeof scoped.id, 'string');
  assert.ok(scoped.id.length > 0);

  // Wrong conversation does NOT consume scoped token
  assert.equal(consumeEmergencyPass(state, { conversationId: 'conv-2', now: t0 + 1000 }), false);
  assert.equal(state.emergencyPasses.length, 1);

  // Matching conversation consumes once
  assert.equal(consumeEmergencyPass(state, { conversationId: 'conv-1', now: t0 + 1000 }), true);
  assert.equal(state.emergencyPasses.length, 0);
  assert.equal(consumeEmergencyPass(state, { conversationId: 'conv-1', now: t0 + 2000 }), false);

  // Global token matches any conversation
  issueEmergencyPass(state, { scope: 'global', now: t0 });
  assert.equal(consumeEmergencyPass(state, { conversationId: 'conv-any', now: t0 + 5000 }), true);
  assert.equal(state.emergencyPasses.length, 0);

  // Expired token (> 300s) is rejected and pruned
  issueEmergencyPass(state, { scope: 'conv-exp', ttlSec: 300, now: t0 });
  assert.equal(consumeEmergencyPass(state, { conversationId: 'conv-exp', now: t0 + 300_001 }), false);
  assert.equal(state.emergencyPasses.length, 0);

  // Exact boundary (=== 300s) is also rejected
  issueEmergencyPass(state, { scope: 'conv-boundary', ttlSec: 300, now: t0 });
  assert.equal(consumeEmergencyPass(state, { conversationId: 'conv-boundary', now: t0 + 300_000 }), false);
  assert.equal(state.emergencyPasses.length, 0);
});

test('hintSession persists active turns and expires after 30 minutes idle', () => {
  const state = createDefaultState('dev-hint');
  const t0 = 1_700_000_000_000;

  assert.equal(getActiveHintSession(state, 'conv-1', t0), null);

  const s1 = startHintSession(state, 'conv-1', t0);
  assert.deepEqual(s1, { startedAt: t0, lastActiveAt: t0, turns: 1 });

  const s2 = startHintSession(state, 'conv-1', t0 + 5 * 60_000);
  assert.deepEqual(s2, { startedAt: t0, lastActiveAt: t0 + 5 * 60_000, turns: 2 });

  // Still active at 29m59s after lastActiveAt
  assert.deepEqual(
    getActiveHintSession(state, 'conv-1', t0 + 34 * 60_000 + 59_000),
    s2,
  );

  // Expires after 30 minutes idle
  assert.equal(
    getActiveHintSession(state, 'conv-1', t0 + 35 * 60_000 + 1),
    null,
  );
  assert.equal(Object.hasOwn(state.hintSessions, 'conv-1'), false);

  // Manual clear works
  startHintSession(state, 'conv-2', t0);
  clearHintSession(state, 'conv-2');
  assert.equal(getActiveHintSession(state, 'conv-2', t0 + 1000), null);

  // Non-finite lastActiveAt (NaN / Infinity / -Infinity) must expire and be deleted
  for (const badTs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    state.hintSessions['conv-bad'] = { startedAt: t0, lastActiveAt: badTs, turns: 1 };
    assert.equal(getActiveHintSession(state, 'conv-bad', t0 + 1000), null);
    assert.equal(Object.hasOwn(state.hintSessions, 'conv-bad'), false);
  }
});

test('copy.mjs is single source of truth for GENTLE_NUDGE_COPY and tier labels (zh + en)', () => {
  assert.equal(DEFAULT_LOCALE, 'zh');
  assert.equal(GENTLE_NUDGE_COPY, '再试试可能就做出来了？');
  assert.equal(PROMPTS_GENTLE_NUDGE_COPY, GENTLE_NUDGE_COPY);

  const zh = getCopy('zh');
  const en = getCopy('en');
  assert.equal(zh.gentleNudge, GENTLE_NUDGE_COPY);
  assert.ok(en.gentleNudge && en.gentleNudge.length > 0);
  assert.ok(zh.notStudyOverride);
  assert.ok(en.notStudyOverride);
  assert.ok(zh.modal && typeof zh.modal === 'object');
  assert.ok(en.modal && typeof en.modal === 'object');

  for (const tier of TIERS) {
    assert.ok(zh.tiers[tier], `zh copy missing tier ${tier}`);
    assert.ok(en.tiers[tier], `en copy missing tier ${tier}`);
  }

  // Fallback to default locale on unknown locale
  assert.deepEqual(getCopy('fr'), zh);

  // Prompt builders return concise, non-empty strings referencing single-step rules where appropriate
  const cls = { intent: 'STUDY_SOLVE', isDirectBypassAttempt: false, hasImageAttachment: false, reasons: ['math_domain'] };
  assert.ok(buildLowReminder(cls, 'zh').length > 0);
  assert.ok(buildMediumConfirmDirective(cls, 'zh').length > 0);
  assert.ok(buildHighSocraticDirective(cls, { isFollowUp: false, isMixed: false, locale: 'zh' }).length > 0);
  assert.ok(buildHighSocraticDirective(cls, { isFollowUp: true, isMixed: true, locale: 'en' }).length > 0);
  assert.ok(buildHighBypassBlockMessage('zh').includes(GENTLE_NUDGE_COPY));
  const enBypass = buildHighBypassBlockMessage('en');
  assert.ok(enBypass.includes(en.gentleNudge), `expected EN bypass message to include EN gentle nudge, got: ${enBypass}`);
  assert.ok(!enBypass.includes(GENTLE_NUDGE_COPY), `EN bypass message must not leak ZH copy: ${enBypass}`);
  const wrapped = wrapWebPromptForSingleStepHint({
    originalPrompt: '求矩阵特征值',
    userAttempt: '我列出了 det(A-λI)=0',
    isFollowUp: false,
    isMixed: false,
    locale: 'zh',
  });
  assert.ok(wrapped.includes('求矩阵特征值'));
  assert.ok(wrapped.includes('我列出了 det(A-λI)=0'));
});
