import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  createSendGuard,
  decideWebSubmission,
  needsGentleNudgeForTierChange,
  shouldInterceptKeydown,
} from '../packages/extension/decision.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_DIR = path.resolve(__dirname, '../packages/extension');

function loadExtensionClassicScripts(relativePaths) {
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
    Event: class FakeEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.bubbles = Boolean(init.bubbles);
        this.cancelable = Boolean(init.cancelable);
      }
    },
    InputEvent: class FakeInputEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.bubbles = Boolean(init.bubbles);
        this.cancelable = Boolean(init.cancelable);
        this.inputType = init.inputType ?? '';
        this.data = init.data ?? null;
      }
    },
    KeyboardEvent: class FakeKeyboardEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.key = init.key ?? '';
        this.code = init.code ?? '';
        this.keyCode = init.keyCode ?? 0;
        this.which = init.which ?? 0;
        this.bubbles = Boolean(init.bubbles);
        this.cancelable = Boolean(init.cancelable);
      }
    },
    HTMLTextAreaElement: undefined,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const relPath of relativePaths) {
    const absPath = path.join(EXTENSION_DIR, relPath);
    const code = fs.readFileSync(absPath, 'utf8');
    vm.runInContext(code, sandbox, { filename: absPath });
  }
  return sandbox;
}

const ADAPTER_SCRIPTS = [
  'adapters/dom-helpers.js',
  'adapters/gemini.js',
  'adapters/chatgpt.js',
  'adapters/claude.js',
  'adapters/deepseek.js',
  'adapters/qianwen.js',
  'adapters/index.js',
];

function createFakeDocument({ selectors = {}, execCommand = undefined, view = undefined } = {}) {
  return {
    defaultView: view,
    execCommand,
    querySelector(selector) {
      return Object.hasOwn(selectors, selector) ? selectors[selector] : null;
    },
    querySelectorAll(selector) {
      if (!Object.hasOwn(selectors, selector)) return [];
      const val = selectors[selector];
      return Array.isArray(val) ? val : val ? [val] : [];
    },
  };
}

test('shouldInterceptKeydown ignores IME composition (isComposing and keyCode 229) and Shift+Enter', () => {
  assert.equal(shouldInterceptKeydown({ key: 'Enter', isComposing: false, keyCode: 13, shiftKey: false }), true);
  assert.equal(shouldInterceptKeydown({ key: 'Enter', isComposing: true, keyCode: 13, shiftKey: false }), false);
  assert.equal(shouldInterceptKeydown({ key: 'Enter', isComposing: false, keyCode: 229, shiftKey: false }), false);
  assert.equal(shouldInterceptKeydown({ key: 'Enter', isComposing: false, which: 229, shiftKey: false }), false);
  assert.equal(shouldInterceptKeydown({ key: 'Enter', isComposing: false, keyCode: 13, shiftKey: true }), false);
  assert.equal(shouldInterceptKeydown({ key: 'a', isComposing: false, keyCode: 65, shiftKey: false }), false);
  assert.equal(shouldInterceptKeydown({ key: 'Escape', isComposing: false, keyCode: 27, shiftKey: false }), false);
  assert.equal(shouldInterceptKeydown(null), false);
});

test('createSendGuard allows exactly one re-entrant programmatic send without looping', async () => {
  const guard = createSendGuard();
  assert.equal(guard.generation, 0);
  assert.equal(guard.shouldBypass(), false);

  const seen = [];
  let nestedCalled = false;

  guard.allowOnce(() => {
    seen.push(guard.shouldBypass());
    seen.push(guard.shouldBypass());
    guard.allowOnce(() => {
      nestedCalled = true;
    });
  });

  assert.deepEqual(seen, [true, false]);
  assert.equal(nestedCalled, false);
  assert.equal(guard.generation, 1);
  assert.equal(guard.shouldBypass(), false);

  // Calling allowOnce without consuming should clear immediately and after microtask.
  guard.allowOnce(() => {});
  assert.equal(guard.generation, 2);
  await Promise.resolve();
  assert.equal(guard.shouldBypass(), false);

  // Throwing inside allowOnce must reset re-entrancy guard cleanly.
  assert.throws(() => {
    guard.allowOnce(() => {
      throw new Error('boom');
    });
  }, /boom/);
  let recovered = false;
  guard.allowOnce(() => {
    recovered = guard.shouldBypass();
  });
  assert.equal(recovered, true);
});

test('getAdapterForHostname maps gemini, chatgpt, claude, deepseek, qianwen with inputKind and submitFallback', () => {
  const ctx = loadExtensionClassicScripts(ADAPTER_SCRIPTS);
  const { getAdapterForHostname } = ctx.LetMeThinkAdapters;

  const cases = [
    { host: 'gemini.google.com', name: 'gemini', inputKind: 'contenteditable' },
    { host: 'chatgpt.com', name: 'chatgpt', inputKind: 'contenteditable' },
    { host: 'chat.openai.com', name: 'chatgpt', inputKind: 'contenteditable' },
    { host: 'claude.ai', name: 'claude', inputKind: 'contenteditable' },
    { host: 'chat.deepseek.com', name: 'deepseek', inputKind: 'textarea' },
    { host: 'tongyi.aliyun.com', name: 'qianwen', inputKind: 'textarea' },
    { host: 'www.qianwen.com', name: 'qianwen', inputKind: 'textarea' },
  ];

  for (const { host, name, inputKind } of cases) {
    const adapter = getAdapterForHostname(host);
    assert.ok(adapter, `Expected adapter for ${host}`);
    assert.equal(adapter.name, name);
    assert.equal(adapter.inputKind, inputKind);
    assert.equal(typeof adapter.matches, 'function');
    assert.equal(typeof adapter.getInputElement, 'function');
    assert.equal(typeof adapter.getText, 'function');
    assert.equal(typeof adapter.setText, 'function');
    assert.equal(typeof adapter.getSendButton, 'function');
    assert.equal(typeof adapter.submitFallback, 'function');
    assert.equal(typeof adapter.hasImageAttachment, 'function');
  }

  assert.equal(getAdapterForHostname('example.com'), null);
  assert.equal(getAdapterForHostname(''), null);
});

test('dom-helpers setReactTextareaValue invokes native setter and dispatches input/change', () => {
  const ctx = loadExtensionClassicScripts(['adapters/dom-helpers.js']);
  const { setReactTextareaValue, setContentEditableText, dispatchEnterSubmit } = ctx.LetMeThinkDomHelpers;

  let nativeSetterCalls = 0;
  let internalValue = '';
  const dispatched = [];

  class FakeHTMLTextAreaElement {}
  Object.defineProperty(FakeHTMLTextAreaElement.prototype, 'value', {
    configurable: true,
    get() {
      return internalValue;
    },
    set(v) {
      nativeSetterCalls += 1;
      internalValue = v;
    },
  });
  ctx.HTMLTextAreaElement = FakeHTMLTextAreaElement;

  const fakeTextarea = Object.create(FakeHTMLTextAreaElement.prototype);
  // Shadow instance setter (simulates React value tracker override).
  Object.defineProperty(fakeTextarea, 'value', {
    configurable: true,
    get() {
      return internalValue;
    },
    set() {
      throw new Error('Must use native prototype setter, not instance setter');
    },
  });
  fakeTextarea.ownerDocument = { defaultView: { HTMLTextAreaElement: FakeHTMLTextAreaElement } };
  fakeTextarea.dispatchEvent = (ev) => {
    dispatched.push(ev.type);
    return true;
  };

  assert.equal(setReactTextareaValue(fakeTextarea, 'hello world'), true);
  assert.equal(nativeSetterCalls, 1);
  assert.equal(internalValue, 'hello world');
  assert.deepEqual(dispatched, ['input', 'change']);

  // Contenteditable helper fallback when execCommand is absent
  const ceEvents = [];
  const fakeCE = {
    textContent: 'old',
    focus() {},
    ownerDocument: createFakeDocument(),
    dispatchEvent(ev) {
      ceEvents.push(ev.type);
      return true;
    },
  };
  assert.equal(setContentEditableText(fakeCE, 'new hint prompt'), true);
  assert.equal(fakeCE.textContent, 'new hint prompt');
  assert.deepEqual(ceEvents, ['input', 'change']);

  // dispatchEnterSubmit emits Enter keydown/keypress/keyup
  const enterEvents = [];
  const fakeTarget = {
    ownerDocument: { defaultView: { KeyboardEvent: ctx.KeyboardEvent } },
    dispatchEvent(ev) {
      enterEvents.push({ type: ev.type, key: ev.key, keyCode: ev.keyCode });
      return true;
    },
  };
  assert.equal(dispatchEnterSubmit(fakeTarget), true);
  assert.deepEqual(enterEvents.map((e) => e.type), ['keydown', 'keypress', 'keyup']);
  assert.equal(enterEvents[0].key, 'Enter');
  assert.equal(enterEvents[0].keyCode, 13);
});

test('decideWebSubmission covers off/low/medium/high, active hintSession follow-ups, MIXED_SMUGGLE, image notStudyOverride, and bypassActive', () => {
  const studySolve = {
    intent: 'STUDY_SOLVE',
    isDirectBypassAttempt: false,
    hasImageAttachment: false,
    confidence: 0.86,
    reasons: ['study_domain', 'solve_verb'],
  };
  const studyBypass = { ...studySolve, isDirectBypassAttempt: true, confidence: 0.94 };
  const studyImage = {
    intent: 'STUDY_SOLVE',
    isDirectBypassAttempt: false,
    hasImageAttachment: true,
    confidence: 0.84,
    reasons: ['image_empty_caption'],
  };
  const mixed = {
    intent: 'MIXED_SMUGGLE',
    isDirectBypassAttempt: false,
    hasImageAttachment: false,
    confidence: 0.84,
    reasons: ['non_study_task', 'mixed_smuggle'],
  };
  const nonStudy = {
    intent: 'ALLOW_NON_STUDY',
    isDirectBypassAttempt: false,
    hasImageAttachment: false,
    confidence: 0.9,
    reasons: ['non_study_task'],
  };
  const grading = {
    intent: 'ALLOW_GRADING',
    isDirectBypassAttempt: false,
    hasImageAttachment: false,
    confidence: 0.88,
    reasons: ['grading_completed_solution'],
  };

  assert.equal(decideWebSubmission({ tier: 'off', classification: studySolve }).action, 'allow');
  assert.equal(decideWebSubmission({ tier: 'high', classification: studySolve, bypassActive: true }).action, 'allow');
  assert.equal(decideWebSubmission({ tier: 'high', classification: nonStudy }).action, 'allow');
  assert.equal(decideWebSubmission({ tier: 'high', classification: grading }).action, 'allow');

  assert.equal(decideWebSubmission({ tier: 'low', classification: studySolve }).action, 'remind');
  assert.equal(decideWebSubmission({ tier: 'medium', classification: studySolve }).action, 'confirm');
  assert.equal(decideWebSubmission({ tier: 'high', classification: studySolve }).action, 'gate');
  assert.equal(decideWebSubmission({ tier: 'high', classification: studyBypass }).action, 'gate');

  const followUp = decideWebSubmission({
    tier: 'high',
    classification: studySolve,
    activeHintSession: { startedAt: 1, lastActiveAt: 2, turns: 1 },
  });
  assert.equal(followUp.action, 'followup_hint');
  assert.equal(followUp.isFollowUp, true);

  // Bypass attempt during an active hint session must still gate.
  assert.equal(
    decideWebSubmission({
      tier: 'high',
      classification: studyBypass,
      activeHintSession: { startedAt: 1, lastActiveAt: 2, turns: 1 },
    }).action,
    'gate',
  );

  // MIXED_SMUGGLE keeps main task alive via mixed_gate in medium/high and remind in low.
  assert.equal(decideWebSubmission({ tier: 'low', classification: mixed }).action, 'remind');
  assert.equal(decideWebSubmission({ tier: 'medium', classification: mixed }).action, 'mixed_gate');
  assert.equal(decideWebSubmission({ tier: 'high', classification: mixed }).action, 'mixed_gate');
  assert.equal(
    decideWebSubmission({ tier: 'high', classification: { ...mixed, isDirectBypassAttempt: true } }).action,
    'mixed_gate',
  );

  // Image attachment enables one-click notStudyOverride.
  const imgDecision = decideWebSubmission({ tier: 'medium', classification: studyImage });
  assert.equal(imgDecision.action, 'confirm');
  assert.equal(imgDecision.allowNotStudyOverride, true);
  assert.equal(decideWebSubmission({ tier: 'medium', classification: studySolve }).allowNotStudyOverride, false);
});

test('needsGentleNudgeForTierChange triggers only when lowering from high', () => {
  assert.equal(needsGentleNudgeForTierChange('high', 'medium'), true);
  assert.equal(needsGentleNudgeForTierChange('high', 'low'), true);
  assert.equal(needsGentleNudgeForTierChange('high', 'off'), true);
  assert.equal(needsGentleNudgeForTierChange('high', 'high'), false);
  assert.equal(needsGentleNudgeForTierChange('medium', 'low'), false);
  assert.equal(needsGentleNudgeForTierChange('medium', 'off'), false);
  assert.equal(needsGentleNudgeForTierChange('low', 'high'), false);
  assert.equal(needsGentleNudgeForTierChange('off', 'medium'), false);
});

test('adapter fallback returns null/empty cleanly when DOM elements are missing (fail-safe)', () => {
  const ctx = loadExtensionClassicScripts(ADAPTER_SCRIPTS);
  const emptyDoc = createFakeDocument();
  const throwingDoc = {
    querySelector() {
      throw new Error('DOM mutated');
    },
    querySelectorAll() {
      throw new Error('DOM mutated');
    },
  };

  for (const adapter of ctx.LetMeThinkAdapters.adapters) {
    assert.equal(adapter.getInputElement(emptyDoc), null);
    assert.equal(adapter.getText(emptyDoc), '');
    assert.equal(adapter.setText(emptyDoc, 'test'), false);
    assert.equal(adapter.getSendButton(emptyDoc), null);
    assert.equal(adapter.submitFallback(emptyDoc), false);
    assert.equal(adapter.hasImageAttachment(emptyDoc), false);

    assert.equal(adapter.getInputElement(throwingDoc), null);
    assert.equal(adapter.getText(throwingDoc), '');
    assert.equal(adapter.setText(throwingDoc, 'test'), false);
    assert.equal(adapter.getSendButton(throwingDoc), null);
    assert.equal(adapter.submitFallback(throwingDoc), false);
    assert.equal(adapter.hasImageAttachment(throwingDoc), false);
  }
});

test('manifest.json and decision-global.js match MV3 classic-script contract with zero dynamic import', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_DIR, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.background, { service_worker: 'background.js', type: 'module' });
  assert.deepEqual(manifest.permissions, ['storage', 'activeTab', 'scripting']);
  assert.deepEqual(manifest.host_permissions, ['http://127.0.0.1:47831/*']);
  assert.equal(manifest.web_accessible_resources, undefined);

  const contentScript = manifest.content_scripts[0];
  assert.deepEqual(contentScript.js, [
    'dist/core-global.js',
    'adapters/dom-helpers.js',
    'adapters/gemini.js',
    'adapters/chatgpt.js',
    'adapters/claude.js',
    'adapters/deepseek.js',
    'adapters/qianwen.js',
    'adapters/kimi.js',
    'adapters/generic.js',
    'adapters/index.js',
    'decision-global.js',
    'ui/modals.js',
    'content.js',
  ]);

  for (const rel of contentScript.js) {
    if (rel === 'dist/core-global.js') continue;
    const src = fs.readFileSync(path.join(EXTENSION_DIR, rel), 'utf8');
    assert.equal(/\bimport\s*\(/.test(src), false, `${rel} must not use dynamic import()`);
  }

  const ctx = loadExtensionClassicScripts(['decision-global.js']);
  assert.equal(typeof ctx.LetMeThinkDecision.shouldInterceptKeydown, 'function');
  assert.equal(typeof ctx.LetMeThinkDecision.createSendGuard, 'function');
  assert.equal(typeof ctx.LetMeThinkDecision.decideWebSubmission, 'function');
  assert.equal(typeof ctx.LetMeThinkDecision.needsGentleNudgeForTierChange, 'function');
  assert.equal(ctx.LetMeThinkDecision.shouldInterceptKeydown({ key: 'Enter', isComposing: true }), false);
  assert.equal(ctx.LetMeThinkDecision.needsGentleNudgeForTierChange('high', 'low'), true);
});

test('deepseek getSendButton ignores unrelated document-wide div[role="button"][aria-disabled="false"]', () => {
  const ctx = loadExtensionClassicScripts(ADAPTER_SCRIPTS);
  const deepseek = ctx.LetMeThinkAdapters.getAdapterForHostname('chat.deepseek.com');
  const unrelatedButton = { id: 'deepthink-toggle', disabled: false, click() {} };
  const sendButton = { id: 'send-btn', disabled: false, click() {} };

  const docWithoutSend = createFakeDocument({
    selectors: {
      'div[role="button"][aria-disabled="false"]': unrelatedButton,
    },
  });
  assert.equal(deepseek.getSendButton(docWithoutSend), null);

  const docWithSend = createFakeDocument({
    selectors: {
      'div[role="button"][aria-disabled="false"]': unrelatedButton,
      'button[aria-label*="Send" i]': sendButton,
    },
  });
  assert.equal(deepseek.getSendButton(docWithSend), sendButton);

  const docWithLabeledDivSend = createFakeDocument({
    selectors: {
      'div[role="button"][aria-disabled="false"]': unrelatedButton,
      'div[role="button"][aria-label*="发送"]': sendButton,
    },
  });
  assert.equal(deepseek.getSendButton(docWithLabeledDivSend), sendButton);
});

test('gemini, deepseek, and qianwen ignore global/avatar/historical blob and data images outside composer', () => {
  const ctx = loadExtensionClassicScripts(ADAPTER_SCRIPTS);
  const cases = [
    {
      host: 'gemini.google.com',
      inputSelector: 'rich-textarea div.ql-editor[contenteditable="true"]',
      composerSelector: '.input-area-container',
    },
    {
      host: 'chat.deepseek.com',
      inputSelector: 'textarea#chat-input',
      composerSelector: 'form',
    },
    {
      host: 'tongyi.aliyun.com',
      inputSelector: 'textarea[class*="textarea"]',
      composerSelector: 'form',
    },
  ];

  for (const { host, inputSelector, composerSelector } of cases) {
    const adapter = ctx.LetMeThinkAdapters.getAdapterForHostname(host);
    const makeDom = (composerSelectorsMap) => {
      const composer = {
        querySelectorAll(selector) {
          if (!Object.hasOwn(composerSelectorsMap, selector)) return [];
          return composerSelectorsMap[selector];
        },
      };
      const inputEl = {
        closest(selector) {
          return selector === composerSelector ? composer : null;
        },
      };
      return createFakeDocument({
        selectors: {
          [inputSelector]: inputEl,
          'img[src^="blob:"]': [{ id: 'historical-blob' }],
          'img[src^="data:image/"]': [{ id: 'site-logo-data-uri' }],
        },
      });
    };

    // Images outside the composer MUST NOT trigger hasImageAttachment.
    assert.equal(adapter.hasImageAttachment(makeDom({})), false, `${host} must ignore global blob/data images`);

    // Images inside the composer MUST trigger hasImageAttachment.
    assert.equal(
      adapter.hasImageAttachment(makeDom({ 'img[src^="blob:"]': [{ id: 'attached-blob' }] })),
      true,
      `${host} must detect blob image inside composer`,
    );
    assert.equal(
      adapter.hasImageAttachment(makeDom({ 'img[src^="data:image/"]': [{ id: 'attached-data' }] })),
      true,
      `${host} must detect data:image inside composer`,
    );
  }
});

test('qianwen getSendButton ignores broad div[class*="operateBtn"] toolbar buttons', () => {
  const ctx = loadExtensionClassicScripts(ADAPTER_SCRIPTS);
  const qianwen = ctx.LetMeThinkAdapters.getAdapterForHostname('tongyi.aliyun.com');
  const voiceOrUploadBtn = { id: 'voice-operate-btn', disabled: false, click() {} };
  const realSendBtn = { id: 'real-send-btn', disabled: false, click() {} };

  const docWithoutSend = createFakeDocument({
    selectors: {
      'div[class*="operateBtn"]': voiceOrUploadBtn,
    },
  });
  assert.equal(qianwen.getSendButton(docWithoutSend), null);

  const docWithSend = createFakeDocument({
    selectors: {
      'div[class*="operateBtn"]': voiceOrUploadBtn,
      'button[class*="send"]': realSendBtn,
    },
  });
  assert.equal(qianwen.getSendButton(docWithSend), realSendBtn);
});

test('gemini adapter matches localhost/127.0.0.1 ONLY for playground DOM or /playground.html path', () => {
  const ctx = loadExtensionClassicScripts(ADAPTER_SCRIPTS);
  const { getAdapterForHostname } = ctx.LetMeThinkAdapters;

  // Unrelated localhost/127.0.0.1 apps MUST NOT match
  assert.equal(getAdapterForHostname('localhost'), null);
  assert.equal(getAdapterForHostname('127.0.0.1'), null);
  assert.equal(
    getAdapterForHostname('localhost', createFakeDocument(), { pathname: '/dashboard' }),
    null,
  );
  assert.equal(
    getAdapterForHostname('127.0.0.1', createFakeDocument(), { pathname: '/' }),
    null,
  );

  // Matching /playground.html pathname matches even at document_start (empty DOM)
  assert.equal(
    getAdapterForHostname('localhost', createFakeDocument(), { pathname: '/tests/playground.html' })?.name,
    'gemini',
  );
  assert.equal(
    getAdapterForHostname('127.0.0.1', createFakeDocument(), { pathname: '/playground.html' })?.name,
    'gemini',
  );

  // Matching playground DOM signature matches even on '/'
  const playgroundDoc = createFakeDocument({
    selectors: {
      '#composer-form rich-textarea div.ql-editor': { id: 'prompt-editor' },
    },
  });
  assert.equal(
    getAdapterForHostname('localhost', playgroundDoc, { pathname: '/' })?.name,
    'gemini',
  );
  assert.equal(
    getAdapterForHostname('127.0.0.1', playgroundDoc, { pathname: '/index.html' })?.name,
    'gemini',
  );

  // Unrelated external host still returns null
  assert.equal(
    getAdapterForHostname('example.com', playgroundDoc, { pathname: '/playground.html' }),
    null,
  );
});

function createContentTestHarness({
  tier = 'high',
  locale = 'zh',
  classification = null,
  activeHintSession = null,
  setTextResult = true,
  mediumChoice = { action: 'allow_once', userAttempt: '' },
  highChoice = { action: 'emergency', userAttempt: '' },
  nudgeResult = false,
} = {}) {
  const sentMessages = [];
  const uiCalls = [];
  const listeners = new Map();
  let submitCount = 0;

  const inputEl = {
    contains() {
      return false;
    },
  };
  const sendBtn = {
    contains() {
      return false;
    },
  };

  const fakeAdapter = {
    name: 'gemini',
    getInputElement: () => inputEl,
    getSendButton: () => sendBtn,
    getText: () => 'sample prompt',
    hasImageAttachment: () => false,
    setText: () => setTextResult,
    submitFallback: () => {
      submitCount += 1;
      return true;
    },
  };

  const fakeDoc = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };

  const fakeWindow = {
    addEventListener() {},
  };

  const decisionCode = fs.readFileSync(path.join(EXTENSION_DIR, 'decision-global.js'), 'utf8');
  const contentCode = fs.readFileSync(path.join(EXTENSION_DIR, 'content.js'), 'utf8');

  const sandbox = {
    console: { warn() {}, log() {}, error() {} },
    Promise,
    Set,
    Map,
    Object,
    Array,
    String,
    Boolean,
    Number,
    JSON,
    queueMicrotask,
    location: { hostname: 'gemini.google.com', pathname: '/app', search: '' },
    document: fakeDoc,
    window: fakeWindow,
    MutationObserver: class {
      observe() {}
    },
    LetMeThinkAdapters: {
      getAdapterForHostname: () => fakeAdapter,
    },
    LetMeThinkUI: {
      showLowToast: (opts) => uiCalls.push({ fn: 'showLowToast', opts }),
      showMediumModal: async (opts) => {
        uiCalls.push({ fn: 'showMediumModal', opts });
        return mediumChoice;
      },
      showHighModal: async (opts) => {
        uiCalls.push({ fn: 'showHighModal', opts });
        return highChoice;
      },
      showGentleNudge: async (opts) => {
        uiCalls.push({ fn: 'showGentleNudge', opts });
        return nudgeResult;
      },
    },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(payload, cb) {
          sentMessages.push(payload);
          let response = null;
          if (payload.type === 'LMT_GET_LOCAL_STATE' || payload.type === 'LMT_GET_STATE') {
            response = { config: { level: tier }, locale };
          } else if (payload.type === 'LMT_GET_HINT_SESSION') {
            response = { session: activeHintSession };
          } else if (payload.type === 'LMT_PEEK_TAB_BYPASS') {
            response = { active: false };
          } else if (payload.type === 'LMT_CLASSIFY') {
            response = classification;
          } else if (payload.type === 'LMT_WRAP_PROMPT') {
            response = { wrappedPrompt: `[WRAPPED] ${payload.originalPrompt}` };
          } else if (payload.type === 'LMT_SYNC_BRIDGE') {
            response = { config: { level: tier }, locale, bridgeConnected: false };
          } else {
            response = { ok: true };
          }
          queueMicrotask(() => cb(response));
        },
      },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(decisionCode, sandbox, { filename: 'decision-global.js' });
  vm.runInContext(contentCode, sandbox, { filename: 'content.js' });

  async function submitViaEnter() {
    const keydowns = listeners.get('keydown') || [];
    for (const fn of keydowns) {
      fn({
        key: 'Enter',
        keyCode: 13,
        isComposing: false,
        shiftKey: false,
        target: inputEl,
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() {},
      });
    }
    // Wait for async evaluation pipeline microtasks to settle.
    for (let i = 0; i < 30; i += 1) {
      await Promise.resolve();
    }
  }

  return {
    sentMessages,
    uiCalls,
    getSubmitCount: () => submitCount,
    submitViaEnter,
  };
}

test('content.js handles followup_hint directly without modal and branches mixed_gate on medium vs high tier', async () => {
  const studySolve = {
    intent: 'STUDY_SOLVE',
    isDirectBypassAttempt: false,
    hasImageAttachment: false,
    confidence: 0.86,
    reasons: ['math_domain'],
  };
  const mixed = {
    intent: 'MIXED_SMUGGLE',
    isDirectBypassAttempt: false,
    hasImageAttachment: false,
    confidence: 0.84,
    reasons: ['mixed_smuggle'],
  };

  // 1. High-tier followup_hint must wrap & send directly with NO modal
  const followHarness = createContentTestHarness({
    tier: 'high',
    classification: studySolve,
    activeHintSession: { startedAt: 1, lastActiveAt: 2, turns: 1 },
  });
  await followHarness.submitViaEnter();
  assert.equal(followHarness.uiCalls.length, 0, 'followup_hint must not open a modal');
  const followWrap = followHarness.sentMessages.find((m) => m.type === 'LMT_WRAP_PROMPT');
  assert.ok(followWrap, 'followup_hint must wrap prompt');
  assert.equal(followWrap.isFollowUp, true);
  assert.equal(followWrap.isMixed, false);
  assert.ok(followHarness.sentMessages.some((m) => m.type === 'LMT_START_HINT_SESSION'));
  assert.equal(followHarness.getSubmitCount(), 1);
  assert.ok(followHarness.sentMessages.some((m) => m.type === 'LMT_GET_LOCAL_STATE'));
  assert.equal(
    followHarness.sentMessages.some((m) => m.type === 'LMT_GET_STATE'),
    false,
    'content.js must use fast LMT_GET_LOCAL_STATE instead of blocking LMT_GET_STATE',
  );
  const bgSync = followHarness.sentMessages.find((m) => m.type === 'LMT_SYNC_BRIDGE');
  assert.ok(bgSync, 'content.js must trigger background LMT_SYNC_BRIDGE');
  assert.equal(bgSync.respectCooldown, true);

  // 2. Medium-tier MIXED_SMUGGLE must show medium modal (isMixed: true) with NO gentle nudge
  const medMixedHarness = createContentTestHarness({
    tier: 'medium',
    classification: mixed,
    mediumChoice: { action: 'allow_once', userAttempt: '' },
  });
  await medMixedHarness.submitViaEnter();
  assert.equal(medMixedHarness.uiCalls.length, 1);
  assert.equal(medMixedHarness.uiCalls[0].fn, 'showMediumModal');
  assert.equal(medMixedHarness.uiCalls[0].opts.isMixed, true);
  assert.equal(medMixedHarness.uiCalls.some((c) => c.fn === 'showGentleNudge'), false);
  assert.equal(medMixedHarness.getSubmitCount(), 1);

  // 3. High-tier MIXED_SMUGGLE must keep high modal (isMixed: true) + gentle nudge on emergency
  const highMixedHarness = createContentTestHarness({
    tier: 'high',
    classification: mixed,
    highChoice: { action: 'emergency', userAttempt: '' },
    nudgeResult: true,
  });
  await highMixedHarness.submitViaEnter();
  assert.deepEqual(
    highMixedHarness.uiCalls.map((c) => c.fn),
    ['showHighModal', 'showGentleNudge'],
  );
  assert.equal(highMixedHarness.uiCalls[0].opts.isMixed, true);
  assert.equal(highMixedHarness.getSubmitCount(), 1);
});

test('content.js does not start hint session or record hinted when adapter.setText returns false', async () => {
  const studySolve = {
    intent: 'STUDY_SOLVE',
    isDirectBypassAttempt: false,
    hasImageAttachment: false,
    confidence: 0.86,
    reasons: ['math_domain'],
  };
  const harness = createContentTestHarness({
    tier: 'high',
    classification: studySolve,
    activeHintSession: { startedAt: 1, lastActiveAt: 2, turns: 1 },
    setTextResult: false,
  });
  await harness.submitViaEnter();
  assert.equal(
    harness.sentMessages.some((m) => m.type === 'LMT_START_HINT_SESSION'),
    false,
    'must not start hint session when setText fails',
  );
  assert.equal(
    harness.sentMessages.some((m) => m.type === 'LMT_RECORD_EVENT' && m.eventType === 'hinted'),
    false,
    'must not record hinted event when setText fails',
  );
  assert.equal(harness.getSubmitCount(), 1, 'must still fail safe and submit original');
});

test('modals.js showMediumModal supports isMixed option using existing copy.mjs keys', async () => {
  const coreSrc = fs.readFileSync(path.join(EXTENSION_DIR, 'dist/core-global.js'), 'utf8');
  const modalsSrc = fs.readFileSync(path.join(EXTENSION_DIR, 'ui/modals.js'), 'utf8');

  function makeEl(tag) {
    const children = [];
    const listeners = {};
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      value: '',
      placeholder: '',
      type: '',
      isConnected: true,
      children,
      setAttribute() {},
      appendChild(child) {
        children.push(child);
        return child;
      },
      addEventListener(type, fn) {
        listeners[type] = fn;
      },
      focus() {},
      remove() {
        el.isConnected = false;
      },
      attachShadow() {
        const shadowChildren = [];
        return {
          children: shadowChildren,
          appendChild(child) {
            shadowChildren.push(child);
            return child;
          },
        };
      },
    };
    return el;
  }

  let mountedHost = null;
  let capturedShadow = null;
  const fakeDoc = {
    body: {
      appendChild(el) {
        mountedHost = el;
      },
    },
    getElementById() {
      return null;
    },
    createElement(tag) {
      const el = makeEl(tag);
      const origAttach = el.attachShadow;
      el.attachShadow = (opts) => {
        capturedShadow = origAttach.call(el, opts);
        return capturedShadow;
      };
      return el;
    },
    addEventListener() {},
    removeEventListener() {},
  };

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
    setTimeout: () => 0,
    clearTimeout() {},
    document: fakeDoc,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(coreSrc, sandbox, { filename: 'dist/core-global.js' });
  vm.runInContext(modalsSrc, sandbox, { filename: 'ui/modals.js' });

  const copy = sandbox.LetMeThinkCore.getCopy('zh');
  const modalPromise = sandbox.LetMeThinkUI.showMediumModal({
    classification: { reasons: ['mixed_smuggle'] },
    isMixed: true,
    locale: 'zh',
  });

  function collectTexts(node, acc = []) {
    if (node.textContent) acc.push(node.textContent);
    for (const child of node.children || []) {
      collectTexts(child, acc);
    }
    return acc;
  }

  const texts = collectTexts(capturedShadow.children[1]);
  assert.equal(texts.includes(copy.modal.titleMixed), true);
  assert.equal(texts.includes(copy.modal.btnMixedHint), true);
  assert.equal(texts.includes(copy.modal.btnAllowOnce), true);
  assert.equal(texts.includes(copy.modal.btnEmergency), false);

  mountedHost.remove();
  // Resolve promise cleanly via backdrop not needed; just check we didn't hang
  assert.ok(modalPromise instanceof Promise);
});

test('background.js supports zero-network LMT_GET_LOCAL_STATE and offline cooldown on LMT_SYNC_BRIDGE', async () => {
  const localData = {
    lmt_config: { level: 'high', ollamaEnabled: false, ollamaModel: 'qwen3.5:9b', updatedAt: 100, deviceId: 'd1' },
    lmt_stats_web: {},
    lmt_stats_antigravity_cache: {},
    lmt_event_queue: [],
    lmt_locale: 'zh',
    lmt_device_id: 'd1',
  };
  let messageListener = null;
  let fetchCalls = 0;

  const prevChrome = globalThis.chrome;
  const prevFetch = globalThis.fetch;

  globalThis.chrome = {
    tabs: { onRemoved: { addListener() {} } },
    storage: {
      local: {
        async get(keys) {
          const out = {};
          for (const k of keys) {
            if (Object.hasOwn(localData, k)) out[k] = localData[k];
          }
          return out;
        },
        async set(obj) {
          Object.assign(localData, obj);
        },
      },
      session: {
        async get() {
          return {};
        },
        async set() {},
      },
    },
    runtime: {
      onMessage: {
        addListener(fn) {
          messageListener = fn;
        },
      },
    },
  };
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('offline');
  };

  try {
    await import(`../packages/extension/background.js?test=${Date.now()}`);
    assert.equal(typeof messageListener, 'function');

    const dispatch = (msg) =>
      new Promise((resolve) => {
        messageListener(msg, { tab: { id: 1 } }, resolve);
      });

    // 1. LMT_GET_LOCAL_STATE must return immediately with zero network fetches
    const localState = await dispatch({ type: 'LMT_GET_LOCAL_STATE' });
    assert.equal(localState.config.level, 'high');
    assert.equal(fetchCalls, 0);

    // 2. First LMT_SYNC_BRIDGE with respectCooldown attempts fetch and fails
    const sync1 = await dispatch({ type: 'LMT_SYNC_BRIDGE', respectCooldown: true });
    assert.equal(sync1.bridgeConnected, false);
    assert.equal(fetchCalls, 1);

    // 3. Second LMT_SYNC_BRIDGE with respectCooldown within 15s skips fetch
    const sync2 = await dispatch({ type: 'LMT_SYNC_BRIDGE', respectCooldown: true });
    assert.equal(sync2.bridgeConnected, false);
    assert.equal(fetchCalls, 1, 'offline cooldown must suppress repeat failing fetches');
  } finally {
    globalThis.chrome = prevChrome;
    globalThis.fetch = prevFetch;
  }
});

test('popup.js renders immediately from LMT_GET_LOCAL_STATE before LMT_SYNC_BRIDGE resolves', async () => {
  const popupCode = fs.readFileSync(path.join(EXTENSION_DIR, 'popup.js'), 'utf8');
  assert.match(popupCode, /LMT_GET_LOCAL_STATE/);
  assert.match(popupCode, /LMT_SYNC_BRIDGE/);
  const getLocalIdx = popupCode.indexOf('LMT_GET_LOCAL_STATE');
  const syncIdx = popupCode.indexOf('LMT_SYNC_BRIDGE', getLocalIdx);
  assert.ok(getLocalIdx > 0 && syncIdx > getLocalIdx, 'init must call LMT_GET_LOCAL_STATE before LMT_SYNC_BRIDGE');
});


