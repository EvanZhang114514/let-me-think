(function () {
  if (globalThis.__letMeThinkContentLoaded) {
    return;
  }
  globalThis.__letMeThinkContentLoaded = true;

  const adaptersApi = globalThis.LetMeThinkAdapters;
  const decisionApi = globalThis.LetMeThinkDecision;
  const uiApi = globalThis.LetMeThinkUI;

  if (!adaptersApi || !decisionApi || !uiApi) {
    console.warn('[Let Me Think] Missing runtime globals; failing open.');
    return;
  }

  const adapter = adaptersApi.getAdapterForHostname(location.hostname, document, location) || adaptersApi.getGenericAdapter?.();
  if (!adapter) {
    return;
  }

  const sendGuard = decisionApi.createSendGuard();
  let lastConversationUrl = getConversationKey();
  let activeEvaluation = false;
  let pendingHintBadge = null; // { previousEl, locale, expiresAt }
  let placeholderPatchedEl = null;
  const PLACEHOLDER_STYLE_ID = 'let-me-think-placeholder-style';

  function getHintCopy(locale) {
    try {
      return globalThis.LetMeThinkCore?.getCopy?.(locale)?.modal || {};
    } catch {
      return {};
    }
  }

  function applyHintPlaceholder(locale) {
    try {
      const el = adapter.getInputElement?.(document);
      if (!el) return false;
      const modalCopy = getHintCopy(locale);
      const nextText = modalCopy.hintFollowupPlaceholder || '继续写下你的下一步想法...';
      const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';

      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        if (typeof el.getAttribute === 'function' && !el.hasAttribute?.('data-lmt-orig-placeholder')) {
          el.setAttribute('data-lmt-orig-placeholder', String(el.placeholder || ''));
        }
        el.placeholder = nextText;
      } else if (typeof el.setAttribute === 'function') {
        if (!el.hasAttribute?.('data-lmt-orig-data-placeholder')) {
          el.setAttribute('data-lmt-orig-data-placeholder', el.getAttribute('data-placeholder') ?? '');
        }
        if (!el.hasAttribute?.('data-lmt-orig-aria-placeholder')) {
          el.setAttribute('data-lmt-orig-aria-placeholder', el.getAttribute('aria-placeholder') ?? '');
        }
        el.setAttribute('data-placeholder', nextText);
        el.setAttribute('aria-placeholder', nextText);
        el.setAttribute('data-lmt-hint-placeholder', nextText);
        if (document && typeof document.getElementById === 'function' && !document.getElementById(PLACEHOLDER_STYLE_ID)) {
          const style = document.createElement('style');
          style.id = PLACEHOLDER_STYLE_ID;
          style.textContent = `
            [data-lmt-hint-placeholder]:empty::before {
              content: attr(data-lmt-hint-placeholder);
              color: #94a3b8;
              pointer-events: none;
            }
          `;
          (document.head || document.documentElement)?.appendChild(style);
        }
      }
      placeholderPatchedEl = el;
      return true;
    } catch {
      return false;
    }
  }

  function restoreInputPlaceholder() {
    try {
      const el = placeholderPatchedEl || adapter.getInputElement?.(document);
      placeholderPatchedEl = null;
      if (!el) return;
      const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        if (el.hasAttribute?.('data-lmt-orig-placeholder')) {
          el.placeholder = el.getAttribute('data-lmt-orig-placeholder') || '';
          el.removeAttribute('data-lmt-orig-placeholder');
        }
      } else if (typeof el.removeAttribute === 'function') {
        if (el.hasAttribute?.('data-lmt-orig-data-placeholder')) {
          const orig = el.getAttribute('data-lmt-orig-data-placeholder');
          if (orig) el.setAttribute('data-placeholder', orig);
          else el.removeAttribute('data-placeholder');
          el.removeAttribute('data-lmt-orig-data-placeholder');
        }
        if (el.hasAttribute?.('data-lmt-orig-aria-placeholder')) {
          const origAria = el.getAttribute('data-lmt-orig-aria-placeholder');
          if (origAria) el.setAttribute('aria-placeholder', origAria);
          else el.removeAttribute('aria-placeholder');
          el.removeAttribute('data-lmt-orig-aria-placeholder');
        }
        el.removeAttribute('data-lmt-hint-placeholder');
      }
    } catch {
      // Never break page input on cleanup.
    }
  }

  function clearHintSessionUi() {
    pendingHintBadge = null;
    restoreInputPlaceholder();
    try {
      uiApi.hideHintSessionBanner?.();
    } catch {
      // Ignore.
    }
  }

  function activateHintSessionUi(locale, sessionKey) {
    applyHintPlaceholder(locale);
    try {
      uiApi.showHintSessionBanner?.({
        locale,
        onExit: async () => {
          await sendMessage({ type: 'LMT_CLEAR_HINT_SESSION', sessionKey: getConversationKey() || sessionKey });
          clearHintSessionUi();
        },
      });
    } catch {
      // Cosmetic only.
    }
  }

  function checkPendingHintResponseBadge() {
    if (!pendingHintBadge) return;
    if (Date.now() > pendingHintBadge.expiresAt) {
      pendingHintBadge = null;
      return;
    }
    try {
      const latest = adapter.getLatestAssistantMessage?.(document);
      if (latest && latest !== pendingHintBadge.previousEl) {
        uiApi.showResponseHintBadge?.(latest, { locale: pendingHintBadge.locale });
        pendingHintBadge = null;
      }
    } catch {
      // Ignore DOM observation errors.
    }
  }

  function getConversationKey() {
    return `${location.hostname}${location.pathname}${location.search}`;
  }

  function sendMessage(payload) {
    return new Promise((resolve) => {
      try {
        if (!chrome?.runtime?.sendMessage) {
          resolve(null);
          return;
        }
        chrome.runtime.sendMessage(payload, (response) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response ?? null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  // Conversation identity parsed from a URL key (hostname + pathname + search).
  // Returns the conversation id when the URL points at an existing conversation, else null (new chat / landing page).
  const CONVERSATION_PATH_PATTERNS = [
    /\/c\/([^/?#]+)/i, // ChatGPT /c/<id>
    /\/chat\/([^/?#]+)/i, // Claude / Kimi / Mistral / HuggingChat / OpenRouter
    /\/app\/([^/?#]+)/i, // Gemini /app/<id>
    /\/a\/chat\/s\/([^/?#]+)/i, // DeepSeek
    /\/s\/([^/?#]+)/i, // Generic /s/<id>
    /\/session\/([^/?#]+)/i, // Session-based agents
    /\/thread\/([^/?#]+)/i, // Perplexity / thread chats
    /\/conversations?\/([^/?#]+)/i, // Generic /conversation(s)/<id>
    /\/search\/([^/?#]+)/i, // Perplexity / Metaso search threads
    /\/projects?\/([^/?#]+)/i, // App builders (v0, Lovable, Bolt)
    /\/agents\/([^/?#]+)/i, // Cursor Agents
    /\/t\/([^/?#]+)/i, // Short thread URLs
  ];
  const CONVERSATION_QUERY_KEYS = ['conv', 'conversation', 'conversationid', 'chat', 'chatid', 'session', 'thread', 'cid', 'id'];

  function getConversationId(key) {
    const host = location.hostname;
    let rest = key.startsWith(host) ? key.slice(host.length) : key;
    let search = '';
    const qIndex = rest.indexOf('?');
    if (qIndex >= 0) {
      search = rest.slice(qIndex + 1);
      rest = rest.slice(0, qIndex);
    }
    for (const pattern of CONVERSATION_PATH_PATTERNS) {
      const match = rest.match(pattern);
      if (match && match[1]) {
        return `path:${match[1]}`;
      }
    }
    if (search) {
      try {
        const params = new URLSearchParams(search);
        for (const name of CONVERSATION_QUERY_KEYS) {
          const value = params.get(name);
          if (value) {
            return `query:${name}:${value}`;
          }
        }
      } catch {
        // Ignore malformed query strings.
      }
    }
    return null;
  }

  // A URL change is a "new chat -> its conversation" transition when the previous URL had no
  // conversation id and the new URL has one. Everything else (different conversation, back to a
  // fresh new chat) is treated as leaving the conversation.
  function isNewChatToConversationTransition(previousKey, currentKey) {
    const previousId = getConversationId(previousKey);
    const currentId = getConversationId(currentKey);
    return previousId === null && currentId !== null;
  }

  function notifyIfUrlChanged() {
    const current = getConversationKey();
    if (current !== lastConversationUrl) {
      const previous = lastConversationUrl;
      lastConversationUrl = current;
      if (isNewChatToConversationTransition(previous, current)) {
        return Promise.all([
          sendMessage({ type: 'LMT_MIGRATE_HINT_SESSION', fromKey: previous, toKey: current }),
          sendMessage({ type: 'LMT_MIGRATE_CONVERSATION_MUTE', fromKey: previous, toKey: current }),
        ]).then(() => current);
      }
      clearHintSessionUi();
      try { uiApi.removeResponseHintBadges?.(document); } catch {}
      return Promise.all([
        sendMessage({ type: 'LMT_CLEAR_HINT_SESSION', sessionKey: previous }),
        sendMessage({ type: 'LMT_CLEAR_CONVERSATION_MUTE', sessionKey: previous }),
      ]).then(() => current);
    }
    return Promise.resolve(current);
  }

  function recordEvent(eventType) {
    return sendMessage({
      type: 'LMT_RECORD_EVENT',
      eventType,
    });
  }

  let programmaticSendDepth = 0;

  function isProgrammaticSend() {
    return programmaticSendDepth > 0;
  }

  function triggerProgrammaticSend() {
    programmaticSendDepth += 1;
    try {
      sendGuard.allowOnce(() => {
        adapter.submitFallback(document);
      });
    } finally {
      // Release after the current task and its microtasks so synchronous click/submit
      // events dispatched by the fallback are all treated as programmatic.
      queueMicrotask(() => {
        queueMicrotask(() => {
          programmaticSendDepth = Math.max(0, programmaticSendDepth - 1);
        });
      });
    }
  }

  function shouldSkipIntercept() {
    if (isProgrammaticSend()) {
      return true;
    }
    return sendGuard.shouldBypass();
  }

  function sendWrappedPrompt({
    originalPrompt,
    userAttempt,
    isFollowUp,
    isMixed,
    locale,
    sessionKey,
  }) {
    return sendMessage({
      type: 'LMT_WRAP_PROMPT',
      originalPrompt,
      userAttempt,
      isFollowUp,
      isMixed,
      locale,
    }).then((res) => {
      const wrapped = res?.wrappedPrompt || originalPrompt;
      const wrote = adapter.setText(document, wrapped);
      if (!wrote) {
        console.warn('[Let Me Think] Adapter failed to write wrapped prompt; sending original.');
        triggerProgrammaticSend();
        return;
      }
      let previousAssistantEl = null;
      try {
        previousAssistantEl = adapter.getLatestAssistantMessage?.(document) || null;
      } catch {
        previousAssistantEl = null;
      }
      pendingHintBadge = {
        previousEl: previousAssistantEl,
        locale,
        expiresAt: Date.now() + 20_000,
      };
      sendMessage({ type: 'LMT_START_HINT_SESSION', sessionKey });
      recordEvent('hinted');
      triggerProgrammaticSend();
      activateHintSessionUi(locale, sessionKey);
      // Re-apply placeholder on next microtask in case host framework resets input after send
      if (typeof setTimeout === 'function') {
        setTimeout(() => {
          if (pendingHintBadge) {
            applyHintPlaceholder(locale);
            checkPendingHintResponseBadge();
          }
        }, 120);
      }
    });
  }

  function handleInterceptedSubmission() {
    if (activeEvaluation) {
      return;
    }
    activeEvaluation = true;

    let originalText = '';
    let hasImageAttachment = false;

    try {
      originalText = adapter.getText(document);
      hasImageAttachment = adapter.hasImageAttachment(document);
    } catch (err) {
      console.warn('[Let Me Think] Adapter read error; failing open.', err);
      activeEvaluation = false;
      triggerProgrammaticSend();
      return;
    }

    if (!originalText && !hasImageAttachment) {
      activeEvaluation = false;
      triggerProgrammaticSend();
      return;
    }

    (async () => {
      try {
        const sessionKey = await notifyIfUrlChanged();
        const stateResp = await sendMessage({ type: 'LMT_GET_LOCAL_STATE' });
        // Trigger background bridge sync without blocking submission (background applies 15s offline cooldown).
        sendMessage({ type: 'LMT_SYNC_BRIDGE', respectCooldown: true });
        if (!stateResp || !stateResp.config) {
          triggerProgrammaticSend();
          return;
        }
        const tier = stateResp.config.level || 'medium';
        const locale = stateResp.locale || 'zh';

        if (tier === 'off') {
          hideMutedIndicator();
          clearHintSessionUi();
          triggerProgrammaticSend();
          return;
        }

        const siteState = await sendMessage({ type: 'LMT_GET_SITE_STATE', hostname: location.hostname });
        if (siteState && siteState.enabled === false) {
          hideMutedIndicator();
          triggerProgrammaticSend();
          return;
        }

        // Per-conversation mute ("本次对话不再询问"): allow silently and keep the indicator visible.
        const muteResp = await sendMessage({ type: 'LMT_GET_CONVERSATION_MUTE', sessionKey });
        if (muteResp?.muted) {
          showMutedIndicator(locale);
          clearHintSessionUi();
          triggerProgrammaticSend();
          return;
        }
        hideMutedIndicator();

        const [sessionResp, bypassResp] = await Promise.all([
          sendMessage({ type: 'LMT_GET_HINT_SESSION', sessionKey }),
          sendMessage({ type: 'LMT_PEEK_TAB_BYPASS' }),
        ]);

        const activeHintSession = sessionResp?.session || null;
        const classification = await sendMessage({
          type: 'LMT_CLASSIFY',
          text: originalText,
          hasImageAttachment,
          activeHintSession: Boolean(activeHintSession),
        });

        if (!classification) {
          triggerProgrammaticSend();
          return;
        }

        const bypassActive = Boolean(bypassResp?.active);
        const rawDecision = decisionApi.decideWebSubmission({
          tier,
          classification,
          activeHintSession,
          bypassActive: false,
        });

        if (rawDecision.action === 'allow') {
          triggerProgrammaticSend();
          return;
        }

        // Consume tab-local emergency pass only when a study/mixed/bypass rule actually fires.
        if (bypassActive) {
          const bypassedDecision = decisionApi.decideWebSubmission({
            tier,
            classification,
            activeHintSession,
            bypassActive: true,
          });
          if (bypassedDecision.action === 'allow') {
            await sendMessage({ type: 'LMT_CONSUME_TAB_BYPASS' });
            triggerProgrammaticSend();
            return;
          }
        }

        const decision = rawDecision;

        if (decision.action === 'remind') {
          recordEvent('reminded');
          uiApi.showLowToast({ classification, locale });
          triggerProgrammaticSend();
          return;
        }

        if (decision.action === 'confirm' || (decision.action === 'mixed_gate' && tier === 'medium')) {
          const isMixed = decision.action === 'mixed_gate';
          recordEvent(isMixed ? 'mixedIsolated' : 'prompted');
          const sendBtn = adapter.getSendButton?.(document) || null;
          uiApi.setSendButtonCue?.(sendBtn, true);
          let choice;
          try {
            choice = await uiApi.showMediumModal({
              classification,
              isMixed,
              locale,
              allowNotStudyOverride: decision.allowNotStudyOverride,
            });
          } finally {
            uiApi.setSendButtonCue?.(sendBtn, false);
          }
          if (choice.action === 'mute_conversation') {
            await muteConversation(sessionKey, locale);
            triggerProgrammaticSend();
            return;
          }
          if (choice.action === 'not_study_override') {
            recordEvent('notStudyOverride');
            triggerProgrammaticSend();
            return;
          }
          if (choice.action === 'allow_once') {
            triggerProgrammaticSend();
            return;
          }
          if (choice.action === 'hint') {
            await sendWrappedPrompt({
              originalPrompt: originalText,
              userAttempt: choice.userAttempt,
              isFollowUp: false,
              isMixed,
              locale,
              sessionKey,
            });
          }
          return;
        }

        if (decision.action === 'followup_hint') {
          await sendWrappedPrompt({
            originalPrompt: originalText,
            userAttempt: '',
            isFollowUp: true,
            isMixed: false,
            locale,
            sessionKey,
          });
          return;
        }

        // High mode: 'gate', 'mixed_gate'
        if (decision.isMixed) {
          recordEvent('mixedIsolated');
        } else if (decision.isBypassAttempt) {
          recordEvent('blocked');
        } else {
          recordEvent('prompted');
        }

        const sendBtn = adapter.getSendButton?.(document) || null;
        uiApi.setSendButtonCue?.(sendBtn, true);
        let choice;
        try {
          choice = await uiApi.showHighModal({
            classification,
            isMixed: decision.isMixed,
            locale,
            allowNotStudyOverride: decision.allowNotStudyOverride,
          });
        } finally {
          uiApi.setSendButtonCue?.(sendBtn, false);
        }

        if (choice.action === 'not_study_override') {
          recordEvent('notStudyOverride');
          triggerProgrammaticSend();
          return;
        }

        if (choice.action === 'mute_conversation') {
          await muteConversation(sessionKey, locale);
          triggerProgrammaticSend();
          return;
        }

        if (choice.action === 'hint') {
          await sendWrappedPrompt({
            originalPrompt: originalText,
            userAttempt: choice.userAttempt,
            isFollowUp: decision.isFollowUp,
            isMixed: decision.isMixed,
            locale,
            sessionKey,
          });
          return;
        }

        if (choice.action === 'emergency') {
          const confirmed = await uiApi.showGentleNudge({ locale });
          if (confirmed) {
            recordEvent('emergencyPass');
            triggerProgrammaticSend();
          }
        }
      } catch (err) {
        console.warn('[Let Me Think] Evaluation failed; failing open.', err);
        triggerProgrammaticSend();
      } finally {
        activeEvaluation = false;
      }
    })();
  }

  function isComposerForm(form) {
    if (!form || typeof form.contains !== 'function') {
      return false;
    }
    try {
      const input = adapter.getInputElement(document);
      if (!input) {
        return false;
      }
      return form === input || form.contains(input);
    } catch {
      return false;
    }
  }

  async function muteConversation(sessionKey, locale) {
    await sendMessage({ type: 'LMT_SET_CONVERSATION_MUTE', sessionKey, muted: true });
    showMutedIndicator(locale);
  }

  function showMutedIndicator(locale) {
    try {
      uiApi.showMutedIndicator?.({
        locale,
        onRestore: async () => {
          const key = await notifyIfUrlChanged();
          await sendMessage({ type: 'LMT_SET_CONVERSATION_MUTE', sessionKey: key, muted: false });
        },
      });
    } catch {
      // Indicator is cosmetic; never block sending.
    }
  }

  function hideMutedIndicator() {
    try {
      uiApi.hideMutedIndicator?.();
    } catch {
      // Ignore.
    }
  }

  function isEventInsideSendButton(target) {
    if (!target) return false;
    try {
      const btn = adapter.getSendButton(document);
      if (!btn) return false;
      return target === btn || (typeof btn.contains === 'function' && btn.contains(target));
    } catch {
      return false;
    }
  }

  function isEventInInput(target) {
    if (!target) return false;
    try {
      const input = adapter.getInputElement(document);
      if (!input) return false;
      return target === input || (typeof input.contains === 'function' && input.contains(target));
    } catch {
      return false;
    }
  }

  document.addEventListener(
    'keydown',
    (event) => {
      if (shouldSkipIntercept()) {
        return;
      }
      if (!decisionApi.shouldInterceptKeydown(event)) {
        return;
      }
      if (!isEventInInput(event.target)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      handleInterceptedSubmission();
    },
    true,
  );

  document.addEventListener(
    'click',
    (event) => {
      if (shouldSkipIntercept()) {
        return;
      }
      if (!isEventInsideSendButton(event.target)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      handleInterceptedSubmission();
    },
    true,
  );

  document.addEventListener(
    'submit',
    (event) => {
      if (shouldSkipIntercept()) {
        return;
      }
      if (!isComposerForm(event.target)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      handleInterceptedSubmission();
    },
    true,
  );

  window.addEventListener('popstate', () => {
    notifyIfUrlChanged();
  });
  window.addEventListener('hashchange', () => {
    notifyIfUrlChanged();
  });

  const observer = new MutationObserver(() => {
    notifyIfUrlChanged();
    checkPendingHintResponseBadge();
  });
  observer.observe(document, { childList: true, subtree: true });

  try {
    for (const method of ['pushState', 'replaceState']) {
      const original = history[method];
      if (typeof original !== 'function' || original.__letMeThinkPatched) {
        continue;
      }
      const patched = function (...args) {
        const result = original.apply(this, args);
        try {
          notifyIfUrlChanged();
        } catch {
          // Never break the host page's navigation.
        }
        return result;
      };
      patched.__letMeThinkPatched = true;
      history[method] = patched;
    }
  } catch {
    // History patching is best-effort; popstate/mutation checks still run.
  }
})();
