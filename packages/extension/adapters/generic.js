(function () {
  const {
    setReactTextareaValue,
    setContentEditableText,
    dispatchEnterSubmit,
  } = globalThis.LetMeThinkDomHelpers;

  const list = (globalThis.LetMeThinkAdapterList = globalThis.LetMeThinkAdapterList || []);

  // Built-in universal AI chat & web AI agent hosts (in addition to the 5 site-specific adapters).
  // Hosts with non-chat pages use pathPrefixes so unrelated pages (e.g. normal X tweets) are never touched.
  const UNIVERSAL_SITE_RULES = Object.freeze([
    // International AI chats
    { host: 'grok.com' },
    { host: 'x.com', pathPrefixes: ['/i/grok'] },
    { host: 'perplexity.ai' },
    { host: 'poe.com' },
    { host: 'copilot.microsoft.com' },
    { host: 'meta.ai' },
    { host: 'chat.mistral.ai' },
    { host: 'notebooklm.google.com' },
    { host: 'huggingface.co', pathPrefixes: ['/chat'] },
    { host: 'openrouter.ai', pathPrefixes: ['/chat'] },
    // Chinese AI chats
    { host: 'kimi.moonshot.cn' },
    { host: 'kimi.com' },
    { host: 'doubao.com' },
    { host: 'yuanbao.tencent.com' },
    { host: 'chatglm.cn' },
    { host: 'yiyan.baidu.com' },
    { host: 'metaso.cn' },
    { host: 'coze.cn' },
    { host: 'coze.com' },
    { host: 'hailuoai.com' },
    // Web AI Agents / App Builders
    { host: 'manus.im' },
    { host: 'v0.dev' },
    { host: 'v0.app' },
    { host: 'bolt.new' },
    { host: 'lovable.dev' },
    { host: 'replit.com' },
    { host: 'app.devin.ai' },
    { host: 'cursor.com', pathPrefixes: ['/agents'] },
    // Local / self-hosted (Open WebUI, LobeChat, Dify, playgrounds)
    { host: 'localhost' },
    { host: '127.0.0.1' },
  ]);

  const IGNORED_INPUT_RE = /captcha|recaptcha|h-captcha|turnstile|cf-turnstile/i;
  const SEARCH_ONLY_RE = /^(search|find|filter|搜索历史|搜索对话|搜索聊天|查找)/i;
  const CHAT_HINT_RE = /ask|prompt|message|chat|send|type|write|question|提问|问|聊|输入|发送|指令|描述|需求|任务/i;
  const SEND_LABEL_RE = /^(send|submit|ask|run|发送|发送消息|提交|提问|运行)\b|send\s*(message|prompt)|发送消息|发送/i;

  function matchesHostRule(hostname, pathname, rule) {
    const h = String(hostname || '').toLowerCase();
    const target = rule.host.toLowerCase();
    const hostOk = h === target || h.endsWith('.' + target);
    if (!hostOk) return false;
    if (!rule.pathPrefixes || rule.pathPrefixes.length === 0) return true;
    const p = String(pathname || '').toLowerCase();
    return rule.pathPrefixes.some((prefix) => p === prefix || p.startsWith(prefix + '/') || p.startsWith(prefix + '?'));
  }

  function isVisibleElement(el) {
    if (!el) return false;
    try {
      if (el.hidden === true) return false;
      if (typeof el.getAttribute === 'function') {
        if (el.getAttribute('aria-hidden') === 'true') return false;
        if (el.getAttribute('type') === 'hidden') return false;
      }
      const view = el.ownerDocument?.defaultView || globalThis;
      if (typeof view?.getComputedStyle === 'function') {
        const style = view.getComputedStyle(el);
        if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
          return false;
        }
      }
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        if (rect && (rect.width <= 0 || rect.height <= 0)) {
          return false;
        }
      }
    } catch {
      // Fall through if fake DOM lacks layout APIs.
    }
    return true;
  }

  function getAttr(el, name) {
    if (!el || typeof el.getAttribute !== 'function') return '';
    return String(el.getAttribute(name) || '');
  }

  function isOwnUiElement(el) {
    if (!el) return false;
    try {
      if (typeof el.id === 'string' && el.id.startsWith('let-me-think-')) return true;
      if (typeof el.closest === 'function' && el.closest('[id^="let-me-think-"]')) return true;
    } catch {
      // Ignore.
    }
    return false;
  }

  function isEditableCandidate(el) {
    if (!el || isOwnUiElement(el)) return false;
    const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    const ce = getAttr(el, 'contenteditable').toLowerCase();
    const role = getAttr(el, 'role').toLowerCase();
    const isTextarea = tag === 'TEXTAREA';
    const isCE = ce === 'true' || ce === '' || ce === 'plaintext-only';
    const isTextbox = role === 'textbox';
    if (!isTextarea && !isCE && !isTextbox) return false;
    if (tag === 'INPUT') {
      const type = getAttr(el, 'type').toLowerCase();
      if (type && type !== 'text') return false;
    }
    if (el.disabled === true || el.readOnly === true) return false;
    if (getAttr(el, 'aria-readonly') === 'true') return false;

    const idAndName = [el.id || '', getAttr(el, 'name'), getAttr(el, 'class')].join(' ');
    if (IGNORED_INPUT_RE.test(idAndName)) return false;

    if (role === 'searchbox' || getAttr(el, 'type').toLowerCase() === 'search') return false;
    const labelText = [getAttr(el, 'aria-label'), getAttr(el, 'placeholder')].join(' ').trim();
    if (labelText && SEARCH_ONLY_RE.test(labelText) && !CHAT_HINT_RE.test(labelText)) {
      return false;
    }

    return isVisibleElement(el);
  }

  function scoreInputCandidate(el, doc) {
    let score = 0;
    const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    if (doc && doc.activeElement === el) score += 50;
    if (tag === 'TEXTAREA') score += 12;
    const ce = getAttr(el, 'contenteditable').toLowerCase();
    if (ce === 'true' || ce === 'plaintext-only') score += 10;
    if (getAttr(el, 'role').toLowerCase() === 'textbox') score += 8;

    const hintText = [
      getAttr(el, 'placeholder'),
      getAttr(el, 'aria-label'),
      getAttr(el, 'data-placeholder'),
      el.id || '',
      getAttr(el, 'data-testid'),
    ].join(' ');
    if (CHAT_HINT_RE.test(hintText)) score += 20;

    try {
      if (typeof el.closest === 'function') {
        if (el.closest('form')) score += 10;
        if (el.closest('main, [role="main"], [class*="chat" i], [class*="composer" i], [class*="prompt" i]')) {
          score += 10;
        }
        if (el.closest('nav, aside, header')) score -= 25;
      }
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        if (rect) {
          if (rect.width >= 200) score += 12;
          else if (rect.width < 100) score -= 10;
          const vh = el.ownerDocument?.defaultView?.innerHeight || 900;
          if (rect.bottom > vh * 0.4) score += 8;
        }
      }
    } catch {
      // Ignore layout errors in minimal DOMs.
    }
    return score;
  }

  function findInputElement(doc) {
    if (!doc) return null;
    try {
      if (doc.activeElement && isEditableCandidate(doc.activeElement)) {
        return doc.activeElement;
      }
    } catch {
      // Ignore.
    }
    if (typeof doc.querySelectorAll !== 'function') return null;
    let nodes = [];
    try {
      nodes = Array.from(
        doc.querySelectorAll('textarea, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]'),
      );
    } catch {
      return null;
    }
    let best = null;
    let bestScore = -Infinity;
    for (const el of nodes) {
      if (!isEditableCandidate(el)) continue;
      const score = scoreInputCandidate(el, doc);
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  function findComposerContainer(inputEl) {
    if (!inputEl) return null;
    try {
      if (typeof inputEl.closest === 'function') {
        const form = inputEl.closest('form');
        if (form) return form;
        const container = inputEl.closest(
          '[class*="composer" i], [class*="chat-input" i], [class*="chatInput" i], [class*="prompt" i], [class*="input-box" i], [class*="editor" i]',
        );
        if (container) return container;
      }
      let cur = inputEl.parentElement;
      for (let i = 0; i < 4 && cur; i += 1) {
        if (typeof cur.querySelector === 'function' && cur.querySelector('button, [role="button"]')) {
          return cur;
        }
        cur = cur.parentElement;
      }
    } catch {
      // Ignore.
    }
    return null;
  }

  function isSendButtonCandidate(btn, inSameForm) {
    if (!btn || isOwnUiElement(btn)) return false;
    if (btn.disabled === true || getAttr(btn, 'aria-disabled') === 'true') return false;
    if (!isVisibleElement(btn)) return false;

    const testId = getAttr(btn, 'data-testid');
    if (/send|submit/i.test(testId)) return true;

    const aria = getAttr(btn, 'aria-label');
    const title = getAttr(btn, 'title');
    if (SEND_LABEL_RE.test(aria) || SEND_LABEL_RE.test(title)) return true;

    const cls = getAttr(btn, 'class');
    if (/\bsend[-_]?btn\b|\bsend[-_]?button\b/i.test(cls)) return true;

    const text = String(btn.textContent || '').trim();
    if (text.length > 0 && text.length <= 20 && SEND_LABEL_RE.test(text)) return true;

    if (inSameForm && getAttr(btn, 'type').toLowerCase() === 'submit') return true;
    return false;
  }

  function findSendButton(doc, inputEl) {
    if (!doc) return null;
    const input = inputEl || findInputElement(doc);
    const container = findComposerContainer(input);
    const sameForm = Boolean(input && typeof input.closest === 'function' && input.closest('form'));

    const searchRoots = container ? [container, doc] : [doc];
    for (let idx = 0; idx < searchRoots.length; idx += 1) {
      const root = searchRoots[idx];
      if (!root || typeof root.querySelectorAll !== 'function') continue;
      let buttons = [];
      try {
        buttons = Array.from(root.querySelectorAll('button, [role="button"]'));
      } catch {
        continue;
      }
      for (const btn of buttons) {
        if (isSendButtonCandidate(btn, idx === 0 && sameForm)) {
          return btn;
        }
      }
    }
    return null;
  }

  function hasAttachment(doc, inputEl) {
    if (!doc) return false;
    const input = inputEl || findInputElement(doc);
    const container = findComposerContainer(input) || doc;
    try {
      if (typeof container.querySelectorAll === 'function') {
        const fileInputs = Array.from(container.querySelectorAll('input[type="file"]'));
        for (const fi of fileInputs) {
          if (fi.files && fi.files.length > 0) return true;
        }
        const previewSelectors = [
          'img[src^="blob:"]',
          'img[src^="data:image/"]',
          '[data-testid*="attachment" i]',
          '[data-testid*="file-thumbnail" i]',
          '[class*="upload" i] img',
          '[class*="preview" i] img',
          '[class*="attachment" i] img',
        ];
        for (const sel of previewSelectors) {
          const matches = container.querySelectorAll(sel);
          if (matches && matches.length > 0) return true;
        }
      }
    } catch {
      // Ignore.
    }
    return false;
  }

  const GENERIC_RESPONSE_SELECTORS = [
    '[data-message-author-role="assistant"]',
    '[data-role="assistant"]',
    '[data-testid*="assistant" i]',
    'model-response',
    '.assistant-message',
    '[class*="assistant-message" i]',
    '[class*="bot-message" i]',
    '[class*="ai-message" i]',
  ];

  function findLatestAssistantMessage(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;
    for (const sel of GENERIC_RESPONSE_SELECTORS) {
      try {
        const nodes = doc.querySelectorAll(sel);
        if (nodes && nodes.length > 0) {
          for (let i = nodes.length - 1; i >= 0; i -= 1) {
            if (!isOwnUiElement(nodes[i])) return nodes[i];
          }
        }
      } catch {
        // Ignore invalid selectors.
      }
    }
    return null;
  }

  function isTextareaEl(el) {
    return Boolean(el && typeof el.tagName === 'string' && el.tagName.toUpperCase() === 'TEXTAREA');
  }

  const genericAdapter = {
    name: 'generic',
    inputKind: 'auto',
    matches(hostname, _doc, loc) {
      const targetLoc = loc !== undefined ? loc : globalThis.location;
      const pathname = typeof targetLoc?.pathname === 'string' ? targetLoc.pathname : '';
      return UNIVERSAL_SITE_RULES.some((rule) => matchesHostRule(hostname, pathname, rule));
    },
    getInputElement(doc) {
      return findInputElement(doc);
    },
    getText(doc) {
      try {
        const el = findInputElement(doc);
        if (!el) return '';
        if (isTextareaEl(el) && typeof el.value === 'string') {
          return el.value.trim();
        }
        const raw = typeof el.innerText === 'string' ? el.innerText : el.textContent;
        return typeof raw === 'string' ? raw.trim() : '';
      } catch {
        return '';
      }
    },
    setText(doc, text) {
      try {
        const el = findInputElement(doc);
        if (!el) return false;
        if (isTextareaEl(el)) {
          return setReactTextareaValue(el, text);
        }
        return setContentEditableText(el, text);
      } catch {
        return false;
      }
    },
    getSendButton(doc) {
      return findSendButton(doc);
    },
    submitFallback(doc) {
      try {
        const btn = findSendButton(doc);
        if (btn && !btn.disabled && typeof btn.click === 'function') {
          btn.click();
          return true;
        }
        const el = findInputElement(doc);
        if (!el) return false;
        if (el.form && typeof el.form.requestSubmit === 'function') {
          el.form.requestSubmit();
          return true;
        }
        return dispatchEnterSubmit(el);
      } catch {
        return false;
      }
    },
    hasImageAttachment(doc) {
      return hasAttachment(doc);
    },
    getLatestAssistantMessage(doc) {
      return findLatestAssistantMessage(doc);
    },
  };

  list.push(genericAdapter);

  globalThis.LetMeThinkGenericDom = Object.freeze({
    UNIVERSAL_SITE_RULES,
    isVisibleElement,
    isEditableCandidate,
    findInputElement,
    findSendButton,
    hasAttachment,
    findLatestAssistantMessage,
  });

  globalThis.LetMeThinkGenericAdapter = genericAdapter;
})();
