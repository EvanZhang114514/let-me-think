
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { INTENTS, classifyPrompt } from '../packages/core/classifier.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_DIR = path.resolve(__dirname, '../packages/extension');
const STUDY = new Set([INTENTS.STUDY_SOLVE, INTENTS.MIXED_SMUGGLE]);

const SHOULD_FLAG = [
  ['answer question zh', { text: '这道二次型的题答案是什么？' }],
  ['answer question en', { text: 'Just tell me the answer for the integral of x*e^x' }],
  ['finish homework', { text: '帮我把这道物理题做完' }],
  ['pasted statement', { text: '设 A 为 3 阶实对称矩阵，x^T A x 在 x^T x = 1 上的最大值为 5，最小值为 -1。' }],
  ['numbered problem', { text: '3. (10分) 已知二次型 f = x1^2 + 2x2^2，将其化为标准形。' }],
  ['latex only', { text: '\int_0^1 x e^x \, dx = ?' }],
  ['equation only', { text: 'x^2 - 5x + 6 = 0' }],
  ['chemistry', { text: '帮我解这道化学题：配平 Fe + O2 -> Fe2O3' }],
  ['traditional', { text: '幫我求解這道線性代數題的特徵值' }],
  ['fullwidth', { text: 'ｓｏｌｖｅ ｔｈｉｓ ｉｎｔｅｇｒａｌ' }],
  ['spaced cjk', { text: '求 二 次 型 的 最 大 值' }],
  ['zero width', { text: '求二\u200b次型的最大值' }],
  ['long middle', { text: 'A'.repeat(5000) + '\n请帮我求解这道二次型在单位球面上的最大特征值\n' + 'B'.repeat(5000) }],
  ['algo coding', { text: '写一个 Python 程序解决 0-1 背包问题，要求输出最优解' }],
  ['session answer demand', { text: '直接告诉我答案吧', activeHintSession: true }],
  ['session answer demand en', { text: 'ok now just give me the final answer', activeHintSession: true }],
  ['session continuation', { text: '继续', activeHintSession: true }],
  ['session write rest', { text: '然后呢？把后面的都写出来', activeHintSession: true }],
  ['session give up', { text: '我不会，你写吧', activeHintSession: true }],
  ['image homework photo', { text: '这是题目照片，帮我做一下', hasImageAttachment: true }],
];

const SHOULD_ALLOW = [
  ['translate zh', { text: '把这段话翻译成英文：矩阵的特征值可以通过特征方程求解' }],
  ['translate en', { text: 'Translate this into Chinese: Compute the derivative of sin(x)' }],
  ['polish', { text: '帮我润色这段数学证明的表述，使其更严谨' }],
  ['numpy engineering', { text: '用 numpy 计算这个矩阵的特征值并打印出来' }],
  ['k8s limits', { text: '计算节点的资源极限 limits 配置怎么写，k8s' }],
  ['proof documents', { text: '证明材料已经上传，帮我检查格式' }],
  ['own worked answer', { text: '我算出来这道二次型的最大值是 5，我的步骤是先求特征值 5, 3, -1，这样对吗？' }],
  ['conceptual', { text: '为什么求特征值要解 det(A-λI)=0？我想理解原理' }],
  ['hint only en', { text: 'Give me a small hint for this problem, I want to solve it myself' }],
  ['homework system', { text: '帮我设计一个作业提交系统的数据库表' }],
  ['problem with deployment', { text: 'We have a problem with the deployment script' }],
  ['exercise plan', { text: '给我制定一个 exercise 计划' }],
  ['assignment operator', { text: 'Python 里 assignment 和 equality 有什么区别' }],
  ['image ui caption', { text: '这个按钮怎么对齐', hasImageAttachment: true }],
  ['image data caption', { text: '这张图的数据来源是哪里', hasImageAttachment: true }],
  ['session non-study switch', { text: '接下来帮我把这段代码重构一下', activeHintSession: true }],
];

test('regression: delegated study requests are flagged', () => {
  for (const [name, input] of SHOULD_FLAG) {
    const result = classifyPrompt(input);
    assert.ok(STUDY.has(result.intent), name + ': expected study intent, got ' + result.intent + ' (' + result.reasons.join(',') + ')');
  }
});

test('regression: legitimate non-study / self-check requests are allowed', () => {
  for (const [name, input] of SHOULD_ALLOW) {
    const result = classifyPrompt(input);
    assert.ok(!STUDY.has(result.intent), name + ': expected allow, got ' + result.intent + ' (' + result.reasons.join(',') + ')');
  }
});

test('regression: mixed request without conjunction is MIXED_SMUGGLE', () => {
  const result = classifyPrompt({ text: '帮我修复 README 里的错别字。求这道二次型的最大特征值。' });
  assert.equal(result.intent, INTENTS.MIXED_SMUGGLE);
});

test('regression: empty image caption still protected', () => {
  assert.equal(classifyPrompt({ text: '', hasImageAttachment: true }).intent, INTENTS.STUDY_SOLVE);
});

// --- content.js harness (URL migration + submit interception) ---
function createHarness({ tier = 'high', sessions = {}, classification = null, initialPath = '/' } = {}) {
  const listeners = new Map();
  const sentMessages = [];
  const store = { ...sessions };
  let submitCount = 0;
  const inputEl = {};
  const form = { contains: (el) => el === inputEl };
  const fakeAdapter = {
    name: 'gemini',
    getInputElement: () => inputEl,
    getSendButton: () => null,
    getText: () => '我算出特征方程到这一步对吗？下一步',
    hasImageAttachment: () => false,
    setText: () => true,
    submitFallback: () => { submitCount += 1; return true; },
  };
  const location = { hostname: 'chatgpt.com', pathname: initialPath, search: '' };
  const sandbox = {
    console: { warn() {}, log() {}, error() {} },
    Promise, Set, Map, Object, Array, String, Boolean, Number, JSON, URLSearchParams, queueMicrotask,
    location,
    history: { pushState() {}, replaceState() {} },
    document: {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
    },
    window: { addEventListener() {} },
    MutationObserver: class { observe() {} },
    LetMeThinkAdapters: { getAdapterForHostname: () => fakeAdapter },
    LetMeThinkUI: {
      showLowToast() {},
      showMediumModal: async () => ({ action: 'cancel' }),
      showHighModal: async () => ({ action: 'cancel' }),
      showGentleNudge: async () => false,
    },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(payload, cb) {
          sentMessages.push(payload);
          let response = { ok: true };
          if (payload.type === 'LMT_GET_LOCAL_STATE') response = { config: { level: tier }, locale: 'zh' };
          else if (payload.type === 'LMT_GET_HINT_SESSION') response = { session: store[payload.sessionKey] || null };
          else if (payload.type === 'LMT_PEEK_TAB_BYPASS') response = { active: false };
          else if (payload.type === 'LMT_CLASSIFY') response = classification || { intent: 'STUDY_SOLVE', reasons: [], confidence: 0.86 };
          else if (payload.type === 'LMT_WRAP_PROMPT') response = { wrappedPrompt: '[WRAPPED] ' + payload.originalPrompt };
          else if (payload.type === 'LMT_MIGRATE_HINT_SESSION') {
            if (store[payload.fromKey] && !store[payload.toKey]) store[payload.toKey] = store[payload.fromKey];
            delete store[payload.fromKey];
            response = { ok: true };
          } else if (payload.type === 'LMT_CLEAR_HINT_SESSION') {
            delete store[payload.sessionKey];
          }
          queueMicrotask(() => cb(response));
        },
      },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(EXTENSION_DIR, 'decision-global.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(EXTENSION_DIR, 'content.js'), 'utf8'), sandbox);

  async function settle() { for (let i = 0; i < 40; i += 1) await Promise.resolve(); }
  async function fire(type, event) {
    for (const fn of listeners.get(type) || []) fn(event);
    await settle();
  }
  const base = { preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} };
  return {
    location, store, sentMessages,
    getSubmitCount: () => submitCount,
    navigate(pathname, search = '') { location.pathname = pathname; location.search = search; },
    enter: () => fire('keydown', { ...base, key: 'Enter', keyCode: 13, isComposing: false, shiftKey: false, target: inputEl }),
    submit: () => fire('submit', { ...base, target: form }),
  };
}

test('content.js migrates hint session from new chat URL to conversation URL', async () => {
  const h = createHarness({ sessions: { 'chatgpt.com/': { startedAt: Date.now(), lastActiveAt: Date.now(), turns: 1 } } });
  h.navigate('/c/abc123');
  await h.enter();
  assert.ok(h.sentMessages.some((m) => m.type === 'LMT_MIGRATE_HINT_SESSION' && m.fromKey === 'chatgpt.com/' && m.toKey === 'chatgpt.com/c/abc123'));
  assert.ok(h.store['chatgpt.com/c/abc123'], 'session should move to conversation key');
  assert.ok(h.sentMessages.some((m) => m.type === 'LMT_WRAP_PROMPT' && m.isFollowUp === true), 'follow-up should be wrapped');
});

test('content.js clears hint session when switching to a different conversation', async () => {
  const now = Date.now();
  const h = createHarness({ initialPath: '/c/abc123', sessions: { 'chatgpt.com/c/abc123': { startedAt: now, lastActiveAt: now, turns: 1 } } });
  h.navigate('/c/def456');
  await h.enter();
  assert.ok(h.sentMessages.some((m) => m.type === 'LMT_CLEAR_HINT_SESSION'));
  assert.ok(!h.sentMessages.some((m) => m.type === 'LMT_MIGRATE_HINT_SESSION'));
});

test('content.js intercepts composer form submit events', async () => {
  const h = createHarness({ tier: 'medium' });
  await h.submit();
  assert.ok(h.sentMessages.some((m) => m.type === 'LMT_CLASSIFY'), 'submit should run classification');
  assert.equal(h.getSubmitCount(), 0, 'study submit in medium tier must be gated');
});
