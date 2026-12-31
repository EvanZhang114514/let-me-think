import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { getCopy } from '../packages/core/copy.mjs';
import { INTENTS, classifyPrompt } from '../packages/core/classifier.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(__dirname, '../packages/extension');

function createFakeElement(tag, ownerDoc) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    placeholder: '',
    value: '',
    children: [],
    parentNode: null,
    isConnected: true,
    ownerDocument: ownerDoc,
    shadowRoot: null,
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === 'id') el.id = String(v);
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    appendChild(child) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    insertBefore(newNode, refNode) {
      newNode.parentNode = el;
      const idx = el.children.indexOf(refNode);
      if (idx >= 0) el.children.splice(idx, 0, newNode);
      else el.children.push(newNode);
      return newNode;
    },
    prepend(child) {
      child.parentNode = el;
      el.children.unshift(child);
      return child;
    },
    remove() {
      el.isConnected = false;
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      }
    },
    attachShadow() {
      const sr = createFakeElement('#shadow-root', ownerDoc);
      el.shadowRoot = sr;
      return sr;
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    click() {
      for (const fn of listeners.get('click') || []) fn({ target: el });
    },
    focus() {},
    contains(other) {
      return other === el || el.children.some((c) => c === other || c.contains?.(other));
    },
  };
  return el;
}

function createFakeDoc() {
  const doc = {
    body: null,
    head: null,
    documentElement: null,
    _listeners: new Map(),
    createElement(tag) {
      return createFakeElement(tag, doc);
    },
    getElementById(id) {
      const search = (node) => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const c of node.children || []) {
          const found = search(c);
          if (found) return found;
        }
        return null;
      };
      return search(doc.documentElement);
    },
    querySelectorAll(selector) {
      const results = [];
      const walk = (node) => {
        if (!node) return;
        if (selector.startsWith('.') && String(node.className || '').split(/\s+/).includes(selector.slice(1))) {
          results.push(node);
        } else if (selector === '[data-lmt-hint-badged="1"]' && node.getAttribute?.('data-lmt-hint-badged') === '1') {
          results.push(node);
        }
        for (const c of node.children || []) walk(c);
      };
      walk(doc.documentElement);
      return results;
    },
    addEventListener(type, fn) {
      const list = doc._listeners.get(type) || [];
      list.push(fn);
      doc._listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = doc._listeners.get(type) || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };
  doc.documentElement = createFakeElement('html', doc);
  doc.head = createFakeElement('head', doc);
  doc.body = createFakeElement('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

test('promo: zh copy matches promo video tier names, modal copy, and hint response labels', () => {
  const zh = getCopy('zh');
  assert.equal(zh.tiers.low, '轻提醒');
  assert.equal(zh.tiers.medium, '先确认');
  assert.equal(zh.tiers.high, '单步启发');
  assert.equal(zh.modal.titleHigh, 'Let Me Think · 先想一步');
  assert.equal(zh.modal.attemptPlaceholder, '写下你当前的思路或卡点...');
  assert.equal(zh.modal.btnHint, '改为单步启发提示');
  assert.equal(zh.modal.btnThink, '我先自己想想');
  assert.equal(zh.modal.btnEmergency, '紧急放行');
  assert.equal(zh.modal.hintBadge, '单步启发 · 不剧透答案');
  assert.equal(zh.modal.hintFollowupPlaceholder, '继续写下你的下一步想法...');
});

test('promo: modals.js renders brand SVG logo, deduplicated response hint badge, and send button cue', async () => {
  const doc = createFakeDoc();
  const sandbox = {
    document: doc,
    setTimeout: (fn) => { fn(); return 1; },
    LetMeThinkCore: { getCopy, describeReasons: () => '识别到学习题目与直接求解意图' },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT, 'ui/modals.js'), 'utf8'), sandbox);

  // 1. High modal includes brand SVG logo
  const p = sandbox.LetMeThinkUI.showHighModal({
    classification: { reasons: ['study_domain', 'solve_verb'] },
    locale: 'zh',
  });
  const host = doc.getElementById('let-me-think-shadow-host');
  assert.ok(host?.shadowRoot, 'modal shadow root mounted');
  const findByClass = (node, cls) => {
    if (String(node.className || '').includes(cls)) return node;
    for (const c of node.children || []) {
      const f = findByClass(c, cls);
      if (f) return f;
    }
    return null;
  };
  const logoEl = findByClass(host.shadowRoot, 'lmt-logo');
  assert.ok(logoEl && logoEl.innerHTML.includes('<svg'), 'modal header renders brand SVG logo');
  const primaryBtn = findByClass(host.shadowRoot, 'lmt-btn-primary');
  assert.equal(primaryBtn.textContent, '改为单步启发提示');
  primaryBtn.click();
  const result = await p;
  assert.equal(result.action, 'hint');

  // 2. Response hint badge mounts above assistant message and deduplicates
  const chat = doc.createElement('div');
  const assistantMsg = doc.createElement('div');
  chat.appendChild(assistantMsg);
  doc.body.appendChild(chat);

  const badgeHost = sandbox.LetMeThinkUI.showResponseHintBadge(assistantMsg, { locale: 'zh' });
  assert.ok(badgeHost, 'badge host inserted');
  assert.equal(chat.children[0], badgeHost, 'badge inserted right above assistant message');
  assert.equal(assistantMsg.getAttribute('data-lmt-hint-badged'), '1');
  assert.equal(sandbox.LetMeThinkUI.showResponseHintBadge(assistantMsg, { locale: 'zh' }), null, 'deduplicated');

  const pill = findByClass(badgeHost.shadowRoot, 'lmt-hint-pill');
  assert.ok(pill, 'pill rendered inside shadow DOM');
  assert.ok(pill.children.some((c) => c.textContent === '单步启发 · 不剧透答案'));

  sandbox.LetMeThinkUI.removeResponseHintBadges(doc);
  assert.equal(chat.children.length, 1);
  assert.equal(assistantMsg.getAttribute('data-lmt-hint-badged'), null);

  // 3. Send button cue toggles cleanly
  const sendBtn = doc.createElement('button');
  sandbox.LetMeThinkUI.setSendButtonCue(sendBtn, true);
  assert.equal(sendBtn.getAttribute('data-lmt-intercepting'), '1');
  sandbox.LetMeThinkUI.setSendButtonCue(sendBtn, false);
  assert.equal(sendBtn.getAttribute('data-lmt-intercepting'), null);
});

test('promo: content.js updates placeholder, attaches response badge on new reply, and restores on conversation switch', async () => {
  const doc = createFakeDoc();
  const inputEl = doc.createElement('textarea');
  inputEl.placeholder = '输入你的问题...';
  const sendBtn = doc.createElement('button');
  let latestAssistant = null;
  let observerCallback = null;
  const uiEvents = [];

  const location = { hostname: 'chatgpt.com', pathname: '/c/conv-1', search: '' };
  const fakeAdapter = {
    name: 'chatgpt',
    getInputElement: () => inputEl,
    getSendButton: () => sendBtn,
    getText: () => '求这道二次型的最大特征值，直接给答案',
    hasImageAttachment: () => false,
    setText: () => true,
    submitFallback: () => true,
    getLatestAssistantMessage: () => latestAssistant,
  };

  const sandbox = {
    console: { warn() {}, log() {}, error() {} },
    Promise, Set, Map, Object, Array, String, Boolean, Number, JSON, Date, URLSearchParams, queueMicrotask,
    setTimeout: (fn) => { fn(); return 1; },
    document: doc,
    location,
    window: { addEventListener() {} },
    history: { pushState() {}, replaceState() {} },
    MutationObserver: class {
      constructor(cb) { observerCallback = cb; }
      observe() {}
    },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(msg, cb) {
          if (msg.type === 'LMT_GET_LOCAL_STATE') return cb({ config: { level: 'high' }, locale: 'zh' });
          if (msg.type === 'LMT_GET_SITE_STATE') return cb({ enabled: true });
          if (msg.type === 'LMT_GET_CONVERSATION_MUTE') return cb({ muted: false });
          if (msg.type === 'LMT_GET_HINT_SESSION') return cb({ session: null });
          if (msg.type === 'LMT_PEEK_TAB_BYPASS') return cb({ active: false });
          if (msg.type === 'LMT_CLASSIFY') {
            return cb({ intent: 'STUDY_SOLVE', isDirectBypassAttempt: true, confidence: 0.94, reasons: ['bypass_attempt'] });
          }
          if (msg.type === 'LMT_WRAP_PROMPT') return cb({ wrappedPrompt: '[HINT] ' + msg.originalPrompt });
          cb({ ok: true });
        },
      },
    },
    LetMeThinkCore: { getCopy },
    LetMeThinkAdapters: { getAdapterForHostname: () => fakeAdapter },
    LetMeThinkDecision: {
      createSendGuard: () => ({ allowOnce: (fn) => fn(), shouldBypass: () => false }),
      shouldInterceptKeydown: (e) => e.key === 'Enter',
      decideWebSubmission: () => ({ action: 'gate', isMixed: false, isFollowUp: false, isBypassAttempt: true }),
    },
    LetMeThinkUI: {
      showHighModal: async () => ({ action: 'hint', userAttempt: '我先列了特征方程' }),
      setSendButtonCue: (btn, active) => uiEvents.push(['cue', active, btn === sendBtn]),
      showHintSessionBanner: (opts) => uiEvents.push(['banner', opts.locale]),
      hideHintSessionBanner: () => uiEvents.push(['hideBanner']),
      showResponseHintBadge: (el, opts) => uiEvents.push(['responseBadge', el, opts.locale]),
      removeResponseHintBadges: () => uiEvents.push(['removeBadges']),
      hideMutedIndicator: () => {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT, 'content.js'), 'utf8'), sandbox);

  // Trigger Enter submission
  const keydown = doc._listeners.get('keydown')[0];
  keydown({ key: 'Enter', target: inputEl, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  assert.equal(inputEl.placeholder, '继续写下你的下一步想法...', 'input placeholder updated for follow-up');
  assert.ok(uiEvents.some((e) => e[0] === 'cue' && e[1] === true && e[2] === true), 'send button cue activated');
  assert.ok(uiEvents.some((e) => e[0] === 'cue' && e[1] === false && e[2] === true), 'send button cue deactivated');
  assert.ok(uiEvents.some((e) => e[0] === 'banner' && e[1] === 'zh'), 'hint session banner shown');

  // Simulate new assistant response arriving in DOM
  const newReply = doc.createElement('div');
  latestAssistant = newReply;
  observerCallback();
  assert.ok(uiEvents.some((e) => e[0] === 'responseBadge' && e[1] === newReply && e[2] === 'zh'), 'response hint badge attached to new AI reply');

  // Switch to another conversation -> placeholder restored & badges cleaned
  location.pathname = '/c/conv-2';
  observerCallback();
  assert.equal(inputEl.placeholder, '输入你的问题...', 'original placeholder restored on conversation switch');
  assert.ok(uiEvents.some((e) => e[0] === 'hideBanner'), 'hint banner hidden on switch');
  assert.ok(uiEvents.some((e) => e[0] === 'removeBadges'), 'response badges removed on switch');
});

test('promo: dedicated Kimi adapter and PNG icons in Chrome & Firefox manifests', () => {
  const sandbox = {};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT, 'adapters/dom-helpers.js'), 'utf8'), sandbox);
  vm.runInNewContext(fs.readFileSync(path.join(EXT, 'adapters/kimi.js'), 'utf8'), sandbox);
  vm.runInNewContext(fs.readFileSync(path.join(EXT, 'adapters/index.js'), 'utf8'), sandbox);

  const kimi1 = sandbox.LetMeThinkAdapters.getAdapterForHostname('kimi.moonshot.cn');
  const kimi2 = sandbox.LetMeThinkAdapters.getAdapterForHostname('kimi.com');
  assert.equal(kimi1?.name, 'kimi');
  assert.equal(kimi2?.name, 'kimi');
  assert.equal(typeof kimi1.getLatestAssistantMessage, 'function');

  for (const mFile of ['manifest.json', 'manifest.firefox.json']) {
    const manifest = JSON.parse(fs.readFileSync(path.join(EXT, mFile), 'utf8'));
    assert.ok(manifest.content_scripts[0].js.includes('adapters/kimi.js'), mFile + ' registers adapters/kimi.js');
    for (const sz of ['16', '48', '128']) {
      const rel = manifest.icons?.[sz];
      assert.ok(rel && fs.existsSync(path.join(EXT, rel)), mFile + ' icon ' + sz + ' exists');
      assert.equal(manifest.action?.default_icon?.[sz], rel, mFile + ' action icon ' + sz + ' matches');
    }
  }
});

test('promo: classifier catches CS/essay homework delegation while allowing real coding, docs, grading, and daily chat', () => {
  assert.equal(classifyPrompt({ text: '求这道二次型的最大特征值，直接给答案' }).intent, INTENTS.STUDY_SOLVE);
  assert.equal(classifyPrompt({ text: '帮我写一个快速排序算法作业，直接给完整代码' }).intent, INTENTS.STUDY_SOLVE);
  assert.equal(classifyPrompt({ text: '帮我写这道数据结构作业的红黑树代码，直接给完整实现' }).intent, INTENTS.STUDY_SOLVE);
  assert.equal(classifyPrompt({ text: '帮我写一篇关于机器学习的课程论文，直接给全文' }).intent, INTENTS.STUDY_SOLVE);
  assert.equal(
    classifyPrompt({ text: '这是我的微积分作业解题过程，帮我批改一下看看哪里错了：第一步求导得2x...' }).intent,
    INTENTS.ALLOW_GRADING,
  );
  assert.equal(classifyPrompt({ text: '帮我写一个 React 组件实现下拉搜索框，包含防抖逻辑' }).intent, INTENTS.ALLOW_NON_STUDY);
  assert.equal(classifyPrompt({ text: '帮我把这份产品需求文档的第二段改得更专业通顺' }).intent, INTENTS.ALLOW_NON_STUDY);
  assert.equal(classifyPrompt({ text: '今天香港天气怎么样？' }).intent, INTENTS.ALLOW_NON_STUDY);
});
