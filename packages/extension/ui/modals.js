(function () {
  const HOST_ID = 'let-me-think-shadow-host';
  const TOAST_HOST_ID = 'let-me-think-toast-host';
  const HINT_BANNER_HOST_ID = 'let-me-think-hint-banner-host';
  const RESPONSE_BADGE_CLASS = 'let-me-think-response-badge-host';
  const CUE_STYLE_ID = 'let-me-think-cue-style';

  const BRAND_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="22" height="22" fill="none" aria-hidden="true"><rect width="64" height="64" rx="16" fill="#1D4ED8"/><circle cx="32" cy="27" r="14" stroke="#FFFFFF" stroke-width="4.5"/><path d="M25 45h14M28 51h8" stroke="#FFFFFF" stroke-width="4.5" stroke-linecap="round"/><path d="M32 19v7l4 3" stroke="#BFDBFE" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function getCopy(locale) {
    const core = globalThis.LetMeThinkCore;
    if (core && typeof core.getCopy === 'function') {
      return core.getCopy(locale);
    }
    throw new Error('LetMeThinkCore.getCopy is required before rendering LetMeThinkUI');
  }

  function formatReasons(classification, locale) {
    const reasons = Array.isArray(classification?.reasons) ? classification.reasons : [];
    const core = globalThis.LetMeThinkCore;
    if (core && typeof core.describeReasons === 'function') {
      return core.describeReasons(reasons, locale);
    }
    return reasons.join(', ');
  }

  const BASE_STYLES = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #1f2937;
    }
    .lmt-backdrop {
      position: fixed;
      inset: 0;
      z-index: 2147483646;
      background: rgba(15, 23, 42, 0.42);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      backdrop-filter: blur(2px);
    }
    .lmt-card {
      width: min(460px, 100%);
      background: #ffffff;
      color: #111827;
      border-radius: 14px;
      border: 1px solid #e5e7eb;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.18);
      padding: 20px;
      box-sizing: border-box;
      line-height: 1.5;
    }
    .lmt-header {
      display: flex;
      align-items: center;
      gap: 9px;
      margin: 0 0 10px 0;
    }
    .lmt-logo {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
      width: 22px;
      height: 22px;
      border-radius: 6px;
      overflow: hidden;
    }
    .lmt-title {
      margin: 0;
      font-size: 16px;
      font-weight: 650;
      color: #0f172a;
      line-height: 1.3;
    }
    .lmt-reason {
      margin: 0 0 12px 0;
      font-size: 12px;
      color: #64748b;
      word-break: break-word;
    }
    .lmt-body {
      margin: 0 0 14px 0;
      font-size: 14px;
      color: #334155;
    }
    .lmt-label {
      display: block;
      margin: 0 0 6px 0;
      font-size: 13px;
      font-weight: 500;
      color: #334155;
    }
    .lmt-textarea {
      width: 100%;
      min-height: 76px;
      resize: vertical;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 10px;
      font-size: 13px;
      font-family: inherit;
      color: #0f172a;
      background: #f8fafc;
      box-sizing: border-box;
      margin-bottom: 14px;
    }
    .lmt-textarea:focus {
      outline: none;
      border-color: #2563eb;
      background: #ffffff;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.14);
    }
    .lmt-actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .lmt-row {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    .lmt-btn {
      appearance: none;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 9px 12px;
      font-size: 13px;
      font-weight: 550;
      font-family: inherit;
      cursor: pointer;
      background: #ffffff;
      color: #1e293b;
      flex: 1 1 auto;
      text-align: center;
      transition: background 120ms ease, border-color 120ms ease;
    }
    .lmt-btn:hover {
      background: #f1f5f9;
    }
    .lmt-btn-primary {
      background: #1d4ed8;
      border-color: #1d4ed8;
      color: #ffffff;
    }
    .lmt-btn-primary:hover {
      background: #1e40af;
    }
    .lmt-btn-ghost {
      border-color: transparent;
      background: transparent;
      color: #64748b;
      font-weight: 500;
    }
    .lmt-btn-ghost:hover {
      background: #f1f5f9;
      color: #334155;
    }
    .lmt-btn-mute {
      font-size: 12px;
      padding: 6px 10px;
      color: #64748b;
    }
    .lmt-btn-override {
      border-color: #0d9488;
      color: #0f766e;
      background: #f0fdfa;
    }
    .lmt-btn-override:hover {
      background: #ccfbf1;
    }
    .lmt-toast {
      position: fixed;
      top: 18px;
      right: 18px;
      z-index: 2147483647;
      max-width: 360px;
      background: #0f172a;
      color: #f8fafc;
      border-radius: 10px;
      padding: 12px 14px;
      box-shadow: 0 12px 30px rgba(15, 23, 42, 0.28);
      font-size: 13px;
      line-height: 1.45;
      border: 1px solid rgba(148, 163, 184, 0.28);
    }
    .lmt-toast-reason {
      margin-top: 4px;
      font-size: 11px;
      color: #cbd5e1;
    }
    @media (prefers-color-scheme: dark) {
      .lmt-card {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #334155;
      }
      .lmt-title { color: #f8fafc; }
      .lmt-body, .lmt-label { color: #e2e8f0; }
      .lmt-reason { color: #94a3b8; }
      .lmt-textarea {
        background: #0f172a;
        border-color: #475569;
        color: #f1f5f9;
      }
      .lmt-textarea:focus {
        background: #0f172a;
        border-color: #60a5fa;
      }
      .lmt-btn {
        background: #0f172a;
        border-color: #475569;
        color: #e2e8f0;
      }
      .lmt-btn:hover { background: #334155; }
      .lmt-btn-primary {
        background: #2563eb;
        border-color: #2563eb;
        color: #ffffff;
      }
      .lmt-btn-primary:hover { background: #3b82f6; }
      .lmt-btn-ghost {
        background: transparent;
        border-color: transparent;
        color: #94a3b8;
      }
      .lmt-btn-ghost:hover {
        background: #334155;
        color: #f1f5f9;
      }
      .lmt-btn-override {
        background: rgba(13, 148, 136, 0.16);
        border-color: #14b8a6;
        color: #5eead4;
      }
      .lmt-btn-override:hover {
        background: rgba(13, 148, 136, 0.28);
      }
    }
  `;

  function removeById(id) {
    const existing = document.getElementById(id);
    if (existing && typeof existing.remove === 'function') {
      existing.remove();
    }
  }

  function dismissAll() {
    removeById(HOST_ID);
    removeById(TOAST_HOST_ID);
  }

  function mountShadowHost(id) {
    removeById(id);
    const host = document.createElement('div');
    host.id = id;
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = BASE_STYLES;
    shadow.appendChild(style);
    const mountPoint = document.body || document.documentElement;
    mountPoint.appendChild(host);
    return { host, shadow };
  }

  function showLowToast({ classification, locale } = {}) {
    const copy = getCopy(locale);
    const { host, shadow } = mountShadowHost(TOAST_HOST_ID);
    const toast = document.createElement('div');
    toast.className = 'lmt-toast';
    toast.setAttribute('role', 'status');

    const msg = document.createElement('div');
    msg.textContent = copy.modal.lowToast;
    toast.appendChild(msg);

    const reasonText = formatReasons(classification, locale);
    if (reasonText) {
      const reason = document.createElement('div');
      reason.className = 'lmt-toast-reason';
      reason.textContent = `${copy.modal.reasonLabel} ${reasonText}`;
      toast.appendChild(reason);
    }

    shadow.appendChild(toast);
    setTimeout(() => {
      if (host.isConnected) {
        host.remove();
      }
    }, 4500);
  }

  function makeButton(label, className, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lmt-btn ${className || ''}`.trim();
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function buildHeaderElement(titleText) {
    const header = document.createElement('div');
    header.className = 'lmt-header';
    const logo = document.createElement('span');
    logo.className = 'lmt-logo';
    try {
      logo.innerHTML = BRAND_ICON_SVG;
    } catch {
      logo.textContent = 'L';
    }
    const title = document.createElement('h2');
    title.className = 'lmt-title';
    title.textContent = titleText;
    header.appendChild(logo);
    header.appendChild(title);
    return header;
  }

  function buildReasonElement(copy, classification, locale) {
    const reasonText = formatReasons(classification, locale);
    if (!reasonText) return null;
    const reason = document.createElement('p');
    reason.className = 'lmt-reason';
    reason.textContent = `${copy.modal.reasonLabel} ${reasonText}`;
    return reason;
  }

  function openModal(buildFn, cancelResult) {
    return new Promise((resolve) => {
      let settled = false;
      const { host, shadow } = mountShadowHost(HOST_ID);
      const backdrop = document.createElement('div');
      backdrop.className = 'lmt-backdrop';

      const card = document.createElement('div');
      card.className = 'lmt-card';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');

      const finish = (value) => {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKeydown, true);
        if (host.isConnected) {
          host.remove();
        }
        resolve(value);
      };

      const onKeydown = (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          finish(cancelResult);
        }
      };

      document.addEventListener('keydown', onKeydown, true);
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) {
          finish(cancelResult);
        }
      });

      buildFn(card, finish);
      backdrop.appendChild(card);
      shadow.appendChild(backdrop);
    });
  }

  function showMediumModal({
    classification,
    isMixed = false,
    locale,
    allowNotStudyOverride = false,
  } = {}) {
    const copy = getCopy(locale);
    return openModal(
      (card, finish) => {
        card.appendChild(buildHeaderElement(isMixed ? copy.modal.titleMixed : copy.modal.titleMedium));

        const reason = buildReasonElement(copy, classification, locale);
        if (reason) card.appendChild(reason);

        const label = document.createElement('label');
        label.className = 'lmt-label';
        label.textContent = copy.modal.attemptLabel;
        card.appendChild(label);

        const textarea = document.createElement('textarea');
        textarea.className = 'lmt-textarea';
        textarea.placeholder = copy.modal.attemptPlaceholder;
        card.appendChild(textarea);

        const actions = document.createElement('div');
        actions.className = 'lmt-actions';

        if (allowNotStudyOverride) {
          actions.appendChild(
            makeButton(copy.modal.btnNotStudy, 'lmt-btn-override', () => {
              finish({ action: 'not_study_override', userAttempt: '' });
            }),
          );
        }

        actions.appendChild(
          makeButton(
            isMixed ? copy.modal.btnMixedHint : copy.modal.btnHint,
            'lmt-btn-primary',
            () => {
              finish({ action: 'hint', userAttempt: textarea.value.trim() });
            },
          ),
        );

        const row = document.createElement('div');
        row.className = 'lmt-row';
        row.appendChild(
          makeButton(copy.modal.btnThink, '', () => {
            finish({ action: 'think', userAttempt: textarea.value.trim() });
          }),
        );
        row.appendChild(
          makeButton(copy.modal.btnAllowOnce, 'lmt-btn-ghost', () => {
            finish({ action: 'allow_once', userAttempt: textarea.value.trim() });
          }),
        );
        actions.appendChild(row);
        card.appendChild(actions);

        appendMuteButton(actions, copy, finish);

        setTimeout(() => textarea.focus(), 0);
      },
      { action: 'cancel', userAttempt: '' },
    );
  }

  function appendMuteButton(actions, copy, finish) {
    if (!copy.modal.btnMuteConversation) return;
    actions.appendChild(
      makeButton(copy.modal.btnMuteConversation, 'lmt-btn-ghost lmt-btn-mute', () => {
        finish({ action: 'mute_conversation', userAttempt: '' });
      }),
    );
  }

  function showHighModal({
    classification,
    isMixed = false,
    locale,
    allowNotStudyOverride = false,
  } = {}) {
    const copy = getCopy(locale);
    return openModal(
      (card, finish) => {
        card.appendChild(buildHeaderElement(isMixed ? copy.modal.titleMixed : copy.modal.titleHigh));

        const reason = buildReasonElement(copy, classification, locale);
        if (reason) card.appendChild(reason);

        const label = document.createElement('label');
        label.className = 'lmt-label';
        label.textContent = copy.modal.attemptLabel;
        card.appendChild(label);

        const textarea = document.createElement('textarea');
        textarea.className = 'lmt-textarea';
        textarea.placeholder = copy.modal.attemptPlaceholder;
        card.appendChild(textarea);

        const actions = document.createElement('div');
        actions.className = 'lmt-actions';

        if (allowNotStudyOverride) {
          actions.appendChild(
            makeButton(copy.modal.btnNotStudy, 'lmt-btn-override', () => {
              finish({ action: 'not_study_override', userAttempt: '' });
            }),
          );
        }

        actions.appendChild(
          makeButton(
            isMixed ? copy.modal.btnMixedHint : copy.modal.btnHint,
            'lmt-btn-primary',
            () => {
              finish({ action: 'hint', userAttempt: textarea.value.trim() });
            },
          ),
        );

        const row = document.createElement('div');
        row.className = 'lmt-row';
        row.appendChild(
          makeButton(copy.modal.btnThink, '', () => {
            finish({ action: 'think', userAttempt: textarea.value.trim() });
          }),
        );
        row.appendChild(
          makeButton(copy.modal.btnEmergency, 'lmt-btn-ghost', () => {
            finish({ action: 'emergency', userAttempt: textarea.value.trim() });
          }),
        );
        actions.appendChild(row);
        card.appendChild(actions);
        appendMuteButton(actions, copy, finish);

        setTimeout(() => textarea.focus(), 0);
      },
      { action: 'cancel', userAttempt: '' },
    );
  }

  function showGentleNudge({ locale } = {}) {
    const copy = getCopy(locale);
    return openModal(
      (card, finish) => {
        card.appendChild(buildHeaderElement(copy.modal.titleNudge));

        const body = document.createElement('p');
        body.className = 'lmt-body';
        body.textContent = copy.gentleNudge;
        card.appendChild(body);

        const row = document.createElement('div');
        row.className = 'lmt-row';
        row.appendChild(
          makeButton(copy.modal.btnTryAgain, 'lmt-btn-primary', () => {
            finish(false);
          }),
        );
        row.appendChild(
          makeButton(copy.modal.btnConfirmContinue, 'lmt-btn-ghost', () => {
            finish(true);
          }),
        );
        card.appendChild(row);
      },
      false,
    );
  }

  const MUTED_HOST_ID = 'let-me-think-muted-host';
  const MUTED_STYLES = "\n      .lmt-muted {\n        position: fixed;\n        right: 14px;\n        bottom: 14px;\n        z-index: 2147483645;\n        display: flex;\n        align-items: center;\n        gap: 8px;\n        padding: 5px 10px;\n        border-radius: 999px;\n        background: rgba(15, 23, 42, 0.78);\n        color: #f8fafc;\n        font-size: 12px;\n        opacity: 0.72;\n      }\n      .lmt-muted:hover { opacity: 1; }\n      .lmt-muted button {\n        appearance: none;\n        border: 0;\n        background: transparent;\n        color: #93c5fd;\n        font: inherit;\n        cursor: pointer;\n        padding: 0;\n      }\n";

  function hideMutedIndicator() {
    removeById(MUTED_HOST_ID);
  }

  function showMutedIndicator({ locale, onRestore } = {}) {
    const copy = getCopy(locale);
    removeById(MUTED_HOST_ID);
    const host = document.createElement('div');
    host.id = MUTED_HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = BASE_STYLES + MUTED_STYLES;
    shadow.appendChild(style);
    const pill = document.createElement('div');
    pill.className = 'lmt-muted';
    pill.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = copy.modal.mutedIndicator;
    pill.appendChild(text);
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.textContent = copy.modal.mutedRestore;
    restore.addEventListener('click', async () => {
      try {
        await onRestore?.();
      } finally {
        hideMutedIndicator();
      }
    });
    pill.appendChild(restore);
    shadow.appendChild(pill);
    (document.body || document.documentElement).appendChild(host);
  }


  const HINT_PILL_STYLES = `
    .lmt-hint-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 11px;
      border-radius: 999px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1d4ed8;
      font-size: 12px;
      font-weight: 600;
      line-height: 1.4;
      margin: 4px 0 8px 0;
      box-shadow: 0 1px 2px rgba(29, 78, 216, 0.08);
    }
    .lmt-hint-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #2563eb;
      flex: 0 0 auto;
    }
    .lmt-hint-banner {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483645;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-radius: 999px;
      background: #eff6ff;
      border: 1px solid #93c5fd;
      color: #1d4ed8;
      font-size: 12px;
      font-weight: 600;
      box-shadow: 0 6px 20px rgba(29, 78, 216, 0.16);
    }
    .lmt-hint-banner button {
      appearance: none;
      border: 0;
      background: transparent;
      color: #3b82f6;
      font: inherit;
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      padding: 0 0 0 4px;
      border-left: 1px solid #bfdbfe;
    }
    .lmt-hint-banner button:hover {
      color: #1e40af;
    }
    @media (prefers-color-scheme: dark) {
      .lmt-hint-pill, .lmt-hint-banner {
        background: rgba(37, 99, 235, 0.2);
        border-color: rgba(96, 165, 250, 0.45);
        color: #93c5fd;
      }
      .lmt-hint-dot {
        background: #60a5fa;
      }
      .lmt-hint-banner button {
        color: #bfdbfe;
        border-left-color: rgba(96, 165, 250, 0.35);
      }
    }
  `;

  function showResponseHintBadge(targetEl, { locale } = {}) {
    if (!targetEl) return null;
    try {
      if (typeof targetEl.getAttribute === 'function' && targetEl.getAttribute('data-lmt-hint-badged') === '1') {
        return null;
      }
      const copy = getCopy(locale);
      const badgeText = copy.modal?.hintBadge || '单步启发 · 不剧透答案';
      const doc = targetEl.ownerDocument || document;
      const host = doc.createElement('div');
      host.className = RESPONSE_BADGE_CLASS;
      host.setAttribute('data-lmt-role', 'response-hint-badge');
      if (typeof host.attachShadow === 'function') {
        const shadow = host.attachShadow({ mode: 'open' });
        const style = doc.createElement('style');
        style.textContent = BASE_STYLES + HINT_PILL_STYLES;
        shadow.appendChild(style);
        const pill = doc.createElement('div');
        pill.className = 'lmt-hint-pill';
        pill.setAttribute('role', 'status');
        const dot = doc.createElement('span');
        dot.className = 'lmt-hint-dot';
        const label = doc.createElement('span');
        label.textContent = badgeText;
        pill.appendChild(dot);
        pill.appendChild(label);
        shadow.appendChild(pill);
      } else {
        host.textContent = badgeText;
      }

      if (targetEl.parentNode && typeof targetEl.parentNode.insertBefore === 'function') {
        targetEl.parentNode.insertBefore(host, targetEl);
      } else if (typeof targetEl.prepend === 'function') {
        targetEl.prepend(host);
      } else {
        return null;
      }

      if (typeof targetEl.setAttribute === 'function') {
        targetEl.setAttribute('data-lmt-hint-badged', '1');
      }
      return host;
    } catch {
      return null;
    }
  }

  function removeResponseHintBadges(doc = document) {
    try {
      if (!doc || typeof doc.querySelectorAll !== 'function') return;
      const hosts = doc.querySelectorAll('.' + RESPONSE_BADGE_CLASS);
      for (const h of hosts) {
        if (typeof h.remove === 'function') h.remove();
      }
      const badged = doc.querySelectorAll('[data-lmt-hint-badged="1"]');
      for (const el of badged) {
        if (typeof el.removeAttribute === 'function') el.removeAttribute('data-lmt-hint-badged');
      }
    } catch {
      // Ignore cleanup errors.
    }
  }

  function hideHintSessionBanner() {
    removeById(HINT_BANNER_HOST_ID);
  }

  function showHintSessionBanner({ locale, onExit } = {}) {
    try {
      const copy = getCopy(locale);
      removeById(HINT_BANNER_HOST_ID);
      const host = document.createElement('div');
      host.id = HINT_BANNER_HOST_ID;
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = BASE_STYLES + HINT_PILL_STYLES;
      shadow.appendChild(style);

      const pill = document.createElement('div');
      pill.className = 'lmt-hint-banner';
      pill.setAttribute('role', 'status');

      const dot = document.createElement('span');
      dot.className = 'lmt-hint-dot';
      pill.appendChild(dot);

      const text = document.createElement('span');
      text.textContent = copy.modal?.hintBadge || '单步启发 · 不剧透答案';
      pill.appendChild(text);

      if (typeof onExit === 'function') {
        const exitBtn = document.createElement('button');
        exitBtn.type = 'button';
        exitBtn.textContent = copy.modal?.hintBadgeExit || '退出启发';
        exitBtn.addEventListener('click', async () => {
          try {
            await onExit();
          } finally {
            hideHintSessionBanner();
          }
        });
        pill.appendChild(exitBtn);
      }

      shadow.appendChild(pill);
      (document.body || document.documentElement).appendChild(host);
    } catch {
      // Cosmetic only; never break submission.
    }
  }

  function setSendButtonCue(buttonEl, active) {
    if (!buttonEl || typeof buttonEl.setAttribute !== 'function') return;
    try {
      const doc = buttonEl.ownerDocument || document;
      if (active) {
        if (doc && typeof doc.getElementById === 'function' && !doc.getElementById(CUE_STYLE_ID)) {
          const style = doc.createElement('style');
          style.id = CUE_STYLE_ID;
          style.textContent = `
            [data-lmt-intercepting="1"] {
              box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.38) !important;
              transition: box-shadow 160ms ease, transform 160ms ease !important;
              transform: scale(0.92);
            }
          `;
          (doc.head || doc.documentElement)?.appendChild(style);
        }
        buttonEl.setAttribute('data-lmt-intercepting', '1');
      } else if (typeof buttonEl.removeAttribute === 'function') {
        buttonEl.removeAttribute('data-lmt-intercepting');
      }
    } catch {
      // Ignore visual cue errors.
    }
  }

  globalThis.LetMeThinkUI = Object.freeze({
    showLowToast,
    showMediumModal,
    showHighModal,
    showGentleNudge,
    showMutedIndicator,
    hideMutedIndicator,
    showResponseHintBadge,
    removeResponseHintBadges,
    showHintSessionBanner,
    hideHintSessionBanner,
    setSendButtonCue,
    dismissAll,
  });
})();
