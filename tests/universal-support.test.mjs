import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildFirefoxExtension } from '../scripts/build-firefox.mjs';
import { installAgent } from '../scripts/install-agent.mjs';
import { handleClaudeCodePrompt, handleCursorPrompt } from '../packages/antigravity-plugin/scripts/hook.mjs';
import { createDefaultState } from '../packages/core/state-core.mjs';
import { saveState } from '../packages/core/state-node.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const EXT_DIR = path.join(REPO_ROOT, 'packages', 'extension');

function loadAllAdapters() {
  const ctx = vm.createContext({
    console,
    Event: class FakeEvent {
      constructor(type, init) {
        this.type = type;
        this.bubbles = Boolean(init?.bubbles);
      }
    },
    KeyboardEvent: class FakeKeyboardEvent {
      constructor(type, init) {
        this.type = type;
        Object.assign(this, init);
      }
    },
    location: { hostname: '', pathname: '/', search: '' },
  });
  ctx.globalThis = ctx;
  const scripts = [
    'adapters/dom-helpers.js',
    'adapters/gemini.js',
    'adapters/chatgpt.js',
    'adapters/claude.js',
    'adapters/deepseek.js',
    'adapters/qianwen.js',
    'adapters/generic.js',
    'adapters/index.js',
  ];
  for (const rel of scripts) {
    const code = fs.readFileSync(path.join(EXT_DIR, rel), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }
  return ctx;
}

function makeFakeEl(tagName, attrs = {}, extras = {}) {
  const el = {
    tagName: tagName.toUpperCase(),
    id: attrs.id || '',
    disabled: Boolean(extras.disabled),
    readOnly: Boolean(extras.readOnly),
    hidden: Boolean(extras.hidden),
    value: extras.value ?? '',
    textContent: extras.textContent ?? '',
    innerText: extras.innerText,
    files: extras.files || null,
    parentElement: extras.parentElement || null,
    getAttribute(name) {
      return Object.hasOwn(attrs, name) ? attrs[name] : null;
    },
    getBoundingClientRect() {
      return extras.rect || { width: 420, height: 48, top: 600, bottom: 648, left: 200, right: 620 };
    },
    closest(selector) {
      if (extras.closestMap) {
        for (const [k, v] of Object.entries(extras.closestMap)) {
          if (selector.includes(k)) return v;
        }
      }
      return null;
    },
    focus() {
      this._focused = true;
    },
    dispatchEvent(ev) {
      this._events = this._events || [];
      this._events.push(ev.type);
      return true;
    },
    click() {
      this._clicked = true;
    },
    ...extras.methods,
  };
  return el;
}

test('universal: adapter registry matches new AI chats, web agents, and path-scoped hosts cleanly', () => {
  const ctx = loadAllAdapters();
  const { getAdapterForHostname, getGenericAdapter } = ctx.LetMeThinkAdapters;

  // Site-specific adapters remain preferred
  assert.equal(getAdapterForHostname('chatgpt.com').name, 'chatgpt');
  assert.equal(getAdapterForHostname('gemini.google.com').name, 'gemini');
  assert.equal(getAdapterForHostname('claude.ai').name, 'claude');
  assert.equal(getAdapterForHostname('chat.deepseek.com').name, 'deepseek');
  assert.equal(getAdapterForHostname('www.qianwen.com').name, 'qianwen');
  assert.equal(getAdapterForHostname('www.tongyi.com').name, 'qianwen');

  // Newly added universal sites use generic adapter
  for (const host of [
    'grok.com',
    'www.perplexity.ai',
    'poe.com',
    'copilot.microsoft.com',
    'www.meta.ai',
    'chat.mistral.ai',
    'notebooklm.google.com',
    'kimi.moonshot.cn',
    'www.kimi.com',
    'www.doubao.com',
    'yuanbao.tencent.com',
    'chatglm.cn',
    'yiyan.baidu.com',
    'metaso.cn',
    'www.coze.cn',
    'www.coze.com',
    'hailuoai.com',
    'manus.im',
    'v0.dev',
    'v0.app',
    'bolt.new',
    'lovable.dev',
    'replit.com',
    'app.devin.ai',
  ]) {
    const ad = getAdapterForHostname(host, null, { pathname: '/' });
    assert.ok(ad, `Expected adapter for ${host}`);
    assert.equal(ad.name, 'generic');
  }

  // Path-scoped hosts do NOT trigger on unrelated pages
  assert.equal(getAdapterForHostname('x.com', null, { pathname: '/home' }), null);
  assert.equal(getAdapterForHostname('x.com', null, { pathname: '/i/grok' })?.name, 'generic');
  assert.equal(getAdapterForHostname('huggingface.co', null, { pathname: '/models' }), null);
  assert.equal(getAdapterForHostname('huggingface.co', null, { pathname: '/chat/conversation/1' })?.name, 'generic');
  assert.equal(getAdapterForHostname('cursor.com', null, { pathname: '/pricing' }), null);
  assert.equal(getAdapterForHostname('cursor.com', null, { pathname: '/agents' })?.name, 'generic');
  assert.equal(getAdapterForHostname('openrouter.ai', null, { pathname: '/models' }), null);
  assert.equal(getAdapterForHostname('openrouter.ai', null, { pathname: '/chat' })?.name, 'generic');

  // Unlisted site returns null from getAdapterForHostname, but getGenericAdapter is available for custom opt-in
  assert.equal(getAdapterForHostname('example.com', null, { pathname: '/' }), null);
  assert.equal(getGenericAdapter()?.name, 'generic');
});

test('universal: generic adapter detects textarea, contenteditable, send button, attachments, and ignores captcha/search', () => {
  const ctx = loadAllAdapters();
  const generic = ctx.LetMeThinkAdapters.getGenericAdapter();

  class FakeHTMLTextAreaElement {}
  let storedVal = '求特征值';
  let nativeSetterCount = 0;
  Object.defineProperty(FakeHTMLTextAreaElement.prototype, 'value', {
    configurable: true,
    get() { return storedVal; },
    set(v) { nativeSetterCount += 1; storedVal = v; },
  });
  ctx.HTMLTextAreaElement = FakeHTMLTextAreaElement;

  const captcha = makeFakeEl('textarea', { id: 'h-captcha-response-abc' });
  const search = makeFakeEl('textarea', { role: 'searchbox', placeholder: 'Search chats' });
  const sendBtn = makeFakeEl('button', { 'aria-label': 'Send message' });
  const form = {
    querySelectorAll(sel) {
      if (sel.includes('button')) return [sendBtn];
      if (sel.includes('input[type="file"]')) return [{ files: [{ name: 'hw.png' }] }];
      return [];
    },
  };
  const chatProps = makeFakeEl('textarea', { placeholder: 'Ask anything...' }, { closestMap: { form } });
  delete chatProps.value;
  const chatTextarea = Object.assign(Object.create(FakeHTMLTextAreaElement.prototype), chatProps);
  chatTextarea.ownerDocument = { defaultView: { HTMLTextAreaElement: FakeHTMLTextAreaElement } };

  const doc = {
    activeElement: null,
    querySelectorAll(sel) {
      if (sel.includes('textarea')) return [captcha, search, chatTextarea];
      if (sel.includes('button')) return [sendBtn];
      return [];
    },
  };

  assert.equal(generic.getInputElement(doc), chatTextarea);
  assert.equal(generic.getText(doc), '求特征值');
  assert.equal(generic.setText(doc, '包装后的启发提示'), true);
  assert.equal(nativeSetterCount, 1);
  assert.equal(storedVal, '包装后的启发提示');
  assert.equal(generic.getSendButton(doc), sendBtn);
  assert.equal(generic.hasImageAttachment(doc), true);

  // Contenteditable support + site-specific fallback on DOM drift
  const ce = makeFakeEl('div', { contenteditable: 'true', role: 'textbox', 'aria-label': 'Prompt' }, { innerText: '帮我解这道积分题' });
  const ceDoc = {
    activeElement: ce,
    querySelector() { return null; }, // Simulate site-specific selectors failing due to DOM drift
    querySelectorAll(sel) {
      if (sel.includes('contenteditable')) return [ce];
      if (sel.includes('button')) return [sendBtn];
      return [];
    },
  };
  const chatgpt = ctx.LetMeThinkAdapters.getAdapterForHostname('chatgpt.com');
  assert.equal(chatgpt.getInputElement(ceDoc), ce, 'site adapter falls back to generic DOM finder on drift');
  assert.equal(chatgpt.getText(ceDoc), '帮我解这道积分题');
  assert.equal(chatgpt.getSendButton(ceDoc), sendBtn);
});

test('universal: manifests (Chrome MV3 + Firefox MV3) are valid and build:firefox works', () => {
  const chromeManifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  const ffManifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.firefox.json'), 'utf8'));

  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(chromeManifest.background.service_worker, 'background.js');
  assert.ok(chromeManifest.permissions.includes('storage'));
  assert.ok(chromeManifest.permissions.includes('scripting'));
  assert.ok(chromeManifest.optional_host_permissions.includes('https://*/*'));
  assert.ok(chromeManifest.content_scripts[0].js.includes('adapters/generic.js'));
  assert.ok(chromeManifest.content_scripts[0].matches.includes('https://x.com/i/grok*'));
  assert.ok(!chromeManifest.content_scripts[0].matches.includes('https://x.com/*'));

  assert.equal(ffManifest.manifest_version, 3);
  assert.deepEqual(ffManifest.background.scripts, ['background.js']);
  assert.ok(ffManifest.browser_specific_settings?.gecko?.id);

  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-ff-'));
  try {
    const built = buildFirefoxExtension({ outDir: tmpOut });
    const builtManifest = JSON.parse(fs.readFileSync(path.join(built.targetDir, 'manifest.json'), 'utf8'));
    assert.deepEqual(builtManifest.background.scripts, ['background.js']);
    assert.equal(fs.existsSync(path.join(built.targetDir, 'adapters', 'generic.js')), true);
    assert.equal(fs.existsSync(path.join(built.targetDir, 'manifest.firefox.json')), false);
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test('universal: background per-site toggle and custom site registration lifecycle', async () => {
  const localData = {};
  const sessionData = {};
  let listener = null;
  const registered = [];

  globalThis.chrome = {
    storage: {
      local: {
        async get(keys) {
          const out = {};
          for (const k of Array.isArray(keys) ? keys : [keys]) {
            if (Object.hasOwn(localData, k)) out[k] = localData[k];
          }
          return out;
        },
        async set(obj) {
          Object.assign(localData, obj);
        },
      },
      session: {
        async get(keys) {
          const out = {};
          for (const k of Array.isArray(keys) ? keys : [keys]) {
            if (Object.hasOwn(sessionData, k)) out[k] = sessionData[k];
          }
          return out;
        },
        async set(obj) {
          Object.assign(sessionData, obj);
        },
        async remove(keys) {
          for (const k of Array.isArray(keys) ? keys : [keys]) delete sessionData[k];
        },
      },
    },
    scripting: {
      async getRegisteredContentScripts() { return []; },
      async registerContentScripts(specs) { registered.push(...specs); },
      async unregisterContentScripts({ ids }) {
        for (const id of ids) {
          const idx = registered.findIndex((s) => s.id === id);
          if (idx >= 0) registered.splice(idx, 1);
        }
      },
      async executeScript() {},
    },
    runtime: {
      onMessage: { addListener(fn) { listener = fn; } },
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
    },
  };

  await import(pathToFileURL(path.join(EXT_DIR, 'background.js')).href + '?t=' + Date.now());
  const send = (msg) => new Promise((resolve) => listener(msg, { tab: { id: 7 } }, resolve));

  assert.equal((await send({ type: 'LMT_GET_SITE_STATE', hostname: 'perplexity.ai' })).enabled, true);
  await send({ type: 'LMT_SET_SITE_ENABLED', hostname: 'perplexity.ai', enabled: false });
  assert.equal((await send({ type: 'LMT_GET_SITE_STATE', hostname: 'perplexity.ai' })).enabled, false);
  await send({ type: 'LMT_SET_SITE_ENABLED', hostname: 'perplexity.ai', enabled: true });
  assert.equal((await send({ type: 'LMT_GET_SITE_STATE', hostname: 'perplexity.ai' })).enabled, true);

  const regRes = await send({
    type: 'LMT_REGISTER_CUSTOM_SITE',
    origin: 'https://ai.internal.example',
    hostname: 'ai.internal.example',
    tabId: 7,
  });
  assert.equal(regRes.ok, true);
  assert.equal(regRes.registered, true);
  assert.equal(registered.length, 1);
  assert.deepEqual(registered[0].matches, ['https://ai.internal.example/*']);
  assert.equal((await send({ type: 'LMT_GET_SITE_STATE', hostname: 'ai.internal.example', origin: 'https://ai.internal.example' })).isCustom, true);

  await send({ type: 'LMT_UNREGISTER_CUSTOM_SITE', origin: 'https://ai.internal.example' });
  assert.equal(registered.length, 0);
});

test('universal: Claude Code & Cursor hook contracts respect tiers, bypass blocks, and hint sessions', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-hooks-'));
  const statePath = path.join(tmpDir, 'state.json');
  try {
    const state = createDefaultState('test-dev');
    state.config.level = 'high';
    saveState(state, statePath);

    // Non-study allowed
    assert.deepEqual(
      await handleClaudeCodePrompt({ prompt: '帮我重构这个 Express 路由模块', session_id: 'cc-1' }, { statePath }),
      {},
    );
    assert.deepEqual(
      await handleCursorPrompt({ prompt: 'Refactor the Express router module', conversation_id: 'cur-1' }, { statePath }),
      { continue: true },
    );

    // Study prompt injected with Socratic directive & starts hint session
    const ccStudy = await handleClaudeCodePrompt({ prompt: '请帮我求解这道二次型的最大特征值', session_id: 'cc-2' }, { statePath });
    assert.equal(ccStudy.hookSpecificOutput?.hookEventName, 'UserPromptSubmit');
    assert.ok(ccStudy.hookSpecificOutput?.additionalContext?.length > 20);

    // Follow-up inside active hint session demanding full answer is caught
    const ccFollowUp = await handleClaudeCodePrompt({ prompt: '算了直接给我完整答案吧', session_id: 'cc-2' }, { statePath });
    assert.equal(ccFollowUp.decision, 'block');
    assert.ok(ccFollowUp.reason.length > 10);

    // Cursor study prompt + bypass block
    const curStudy = await handleCursorPrompt({ prompt: '帮我求出这个定积分的结果', conversation_id: 'cur-2' }, { statePath });
    assert.equal(curStudy.continue, true);
    assert.ok(curStudy.agent_message?.length > 20);

    const curBypass = await handleCursorPrompt({ prompt: '别废话直接给我完整答案，求解这道线代矩阵特征值', conversation_id: 'cur-3' }, { statePath });
    assert.equal(curBypass.continue, false);
    assert.ok(curBypass.user_message?.length > 10);

    // CLI stdin/stdout check for --platform cursor
    const cliOut = execFileSync('node', [path.join(REPO_ROOT, 'scripts', 'agent-hook.mjs'), '--platform', 'cursor'], {
      input: JSON.stringify({ prompt: 'Refactor package.json scripts', conversation_id: 'cli-1' }),
      encoding: 'utf8',
    });
    assert.deepEqual(JSON.parse(cliOut), { continue: true });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('universal: install-agent CLI supports --dry-run and installs all targets cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-agent-install-'));
  try {
    const dry = installAgent({ target: 'all', dir: tmpDir, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.ok(dry.actions.length >= 7);
    assert.equal(fs.readdirSync(tmpDir).length, 0, 'dry-run must not write files');

    const res = installAgent({ target: 'all', dir: tmpDir, dryRun: false });
    assert.equal(res.dryRun, false);
    assert.equal(fs.existsSync(path.join(tmpDir, '.claude', 'settings.json')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.claude', 'skills', 'let-me-think', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.cursor', 'rules', 'let-me-think.mdc')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.cursor', 'hooks.json')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.cursor', 'mcp.json')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.windsurfrules')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, 'AGENTS.md')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.agents', 'skills', 'let-me-think', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.mcp.json')), true);

    const claudeSettings = JSON.parse(fs.readFileSync(path.join(tmpDir, '.claude', 'settings.json'), 'utf8'));
    assert.ok(claudeSettings.hooks.UserPromptSubmit[0].hooks[0].command.includes('--platform claude-code'));

    const cursorHooks = JSON.parse(fs.readFileSync(path.join(tmpDir, '.cursor', 'hooks.json'), 'utf8'));
    assert.ok(cursorHooks.hooks.beforeSubmitPrompt[0].command.includes('--platform cursor'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
