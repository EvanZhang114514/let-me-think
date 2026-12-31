
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describeReasons, getCopy } from '../packages/core/copy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(__dirname, '../packages/extension');
const read = (rel) => fs.readFileSync(path.join(EXT, rel), 'utf8');

test('ux: describeReasons returns plain-language zh/en text, deduplicated, no raw tokens', () => {
  const zh = describeReasons(['study_domain', 'solve_verb'], 'zh');
  assert.equal(zh, '识别到学习题目与直接求解意图');
  assert.equal(describeReasons(['problem_statement'], 'zh'), '识别到纯题干或公式');
  assert.equal(describeReasons(['bypass_attempt', 'active_hint_session', 'answer_demand_in_hint_session'], 'zh'), '识别到想跳过提示、直接要完整答案；当前处于启发模式，检测到直接索要答案或要求继续写出后续步骤');
  assert.equal(describeReasons(['homework_marker', 'homework_marker'], 'zh'), '识别到作业或题目的说法');
  assert.match(describeReasons(['study_domain', 'solve_verb'], 'en'), /Study content/);
  for (const reasons of [['study_domain', 'solve_verb'], ['mixed_smuggle'], ['image_vague_caption'], [], ['unknown_token']]) {
    const text = describeReasons(reasons, 'zh');
    assert.doesNotMatch(text, /[a-z]+_[a-z_]+/, 'raw token leaked: ' + text);
    assert.ok(text.length > 0);
  }
});

test('ux: mixed-task copy is neutral (no 私货) in zh', () => {
  const zh = getCopy('zh');
  assert.equal(zh.modal.titleMixed, 'Let Me Think · 主线照跑，题目单独启发');
  assert.equal(zh.modal.btnMixedHint, '主线照跑 + 夹带的题目单步启发');
  assert.ok(!JSON.stringify(zh).includes('私货'));
  assert.equal(zh.modal.btnMuteConversation, '本次对话不再询问');
});

test('ux: every tier has a one-line description in zh and en', () => {
  for (const locale of ['zh', 'en']) {
    const copy = getCopy(locale);
    for (const tier of ['off', 'low', 'medium', 'high']) {
      assert.equal(typeof copy.tierDescriptions?.[tier], 'string', locale + ' ' + tier);
      assert.ok(copy.tierDescriptions[tier].length > 4);
    }
  }
  const popup = read('popup.js');
  assert.match(popup, /tierDescriptions/);
  assert.match(popup, /tier-desc/);
});

test('ux: modals render friendly reasons and the mute button; content wires mute lifecycle', () => {
  const modals = read('ui/modals.js');
  assert.match(modals, /describeReasons/);
  assert.equal((modals.match(/appendMuteButton\(actions, copy, finish\);/g) || []).length, 2, 'medium and high modals both offer mute');
  assert.match(modals, /showMutedIndicator/);
  const content = read('content.js');
  assert.match(content, /LMT_GET_CONVERSATION_MUTE/);
  assert.match(content, /mute_conversation/);
  assert.match(content, /LMT_MIGRATE_CONVERSATION_MUTE/);
  assert.match(content, /LMT_CLEAR_CONVERSATION_MUTE/);
  const bg = read('background.js');
  assert.match(bg, /LMT_SET_CONVERSATION_MUTE/);
  assert.match(bg, /tierChanged/);
});

// Background harness with in-memory chrome.storage
async function loadBackground() {
  const session = {};
  const local = {};
  let listener = null;
  const area = (store) => ({
    async get(keys) {
      const out = {};
      for (const k of Array.isArray(keys) ? keys : [keys]) if (k in store) out[k] = store[k];
      return out;
    },
    async set(obj) { Object.assign(store, obj); },
    async remove(keys) { for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k]; },
  });
  const chrome = {
    storage: { local: area(local), session: area(session) },
    runtime: { onMessage: { addListener(fn) { listener = fn; } }, lastError: null },
    tabs: { onRemoved: { addListener() {} } },
  };
  const src = read('background.js');
  // Load as module via data URL after injecting chrome global.
  globalThis.chrome = chrome;
  globalThis.fetch = async () => { throw new Error('offline'); };
  await import(pathToFileURL(path.join(EXT, 'background.js')).href + '?t=' + Math.random());
  const send = (message) => new Promise((resolve) => {
    listener(message, { tab: { id: 1 } }, resolve);
  });
  return { send, session };
}

test('ux: per-conversation mute lifecycle in background (set, get, migrate, clear, tier change clears)', async () => {
  const { send } = await loadBackground();
  assert.deepEqual(await send({ type: 'LMT_GET_CONVERSATION_MUTE', sessionKey: 'chatgpt.com/' }), { muted: false });
  await send({ type: 'LMT_SET_CONVERSATION_MUTE', sessionKey: 'chatgpt.com/', muted: true });
  assert.deepEqual(await send({ type: 'LMT_GET_CONVERSATION_MUTE', sessionKey: 'chatgpt.com/' }), { muted: true });

  // new chat -> conversation migrates the mute
  await send({ type: 'LMT_MIGRATE_CONVERSATION_MUTE', fromKey: 'chatgpt.com/', toKey: 'chatgpt.com/c/abc' });
  assert.deepEqual(await send({ type: 'LMT_GET_CONVERSATION_MUTE', sessionKey: 'chatgpt.com/c/abc' }), { muted: true });
  assert.deepEqual(await send({ type: 'LMT_GET_CONVERSATION_MUTE', sessionKey: 'chatgpt.com/' }), { muted: false });

  // switching to a different conversation clears the previous mute
  await send({ type: 'LMT_CLEAR_CONVERSATION_MUTE', sessionKey: 'chatgpt.com/c/abc' });
  assert.deepEqual(await send({ type: 'LMT_GET_CONVERSATION_MUTE', sessionKey: 'chatgpt.com/c/abc' }), { muted: false });

  // restore via indicator
  await send({ type: 'LMT_SET_CONVERSATION_MUTE', sessionKey: 'k', muted: true });
  await send({ type: 'LMT_SET_CONVERSATION_MUTE', sessionKey: 'k', muted: false });
  assert.deepEqual(await send({ type: 'LMT_GET_CONVERSATION_MUTE', sessionKey: 'k' }), { muted: false });

  // changing tier clears all mutes
  await send({ type: 'LMT_SET_CONVERSATION_MUTE', sessionKey: 'k2', muted: true });
  await send({ type: 'LMT_SET_CONFIG', patch: { level: 'high' } });
  assert.deepEqual(await send({ type: 'LMT_GET_CONVERSATION_MUTE', sessionKey: 'k2' }), { muted: false });
});

test('live: chatgpt adapter recognizes the guest textarea composer', async () => {
  const src = await (await import('node:fs/promises')).readFile(new URL('../packages/extension/adapters/chatgpt.js', import.meta.url), 'utf8');
  assert.ok(src.includes('textarea#mobile-composer-prompt'), 'guest ChatGPT composer is a textarea#mobile-composer-prompt');
  assert.ok(src.indexOf("'#prompt-textarea'") < src.indexOf('textarea#mobile-composer-prompt'), 'classic composer stays first');
});
