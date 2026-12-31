(function () {
  function getView(el) {
    return el?.ownerDocument?.defaultView || globalThis;
  }

  function createEvent(view, type, init) {
    const EventCtor = view?.Event || globalThis.Event;
    if (typeof EventCtor !== 'function') {
      return null;
    }
    return new EventCtor(type, init);
  }

  function dispatchInputAndChange(el, view) {
    if (!el || typeof el.dispatchEvent !== 'function') {
      return;
    }
    const inputEv = createEvent(view, 'input', { bubbles: true, cancelable: false });
    if (inputEv) {
      el.dispatchEvent(inputEv);
    }
    const changeEv = createEvent(view, 'change', { bubbles: true, cancelable: false });
    if (changeEv) {
      el.dispatchEvent(changeEv);
    }
  }

  function setReactTextareaValue(el, text) {
    if (!el) {
      return false;
    }
    const value = String(text ?? '');
    const view = getView(el);
    const proto = view?.HTMLTextAreaElement?.prototype || globalThis.HTMLTextAreaElement?.prototype;
    const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : undefined;

    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }

    dispatchInputAndChange(el, view);
    return true;
  }

  function setContentEditableText(el, text) {
    if (!el) {
      return false;
    }
    const value = String(text ?? '');
    const doc = el.ownerDocument || globalThis.document;
    const view = getView(el);

    try {
      if (typeof el.focus === 'function') {
        el.focus();
      }
    } catch {
      // Ignore focus errors in restricted contexts.
    }

    let updated = false;
    if (
      doc
      && typeof doc.execCommand === 'function'
      && typeof doc.createRange === 'function'
      && typeof view?.getSelection === 'function'
    ) {
      try {
        const selection = view.getSelection();
        if (selection) {
          const range = doc.createRange();
          range.selectNodeContents(el);
          selection.removeAllRanges();
          selection.addRange(range);
          updated = Boolean(doc.execCommand('insertText', false, value));
        }
      } catch {
        updated = false;
      }
    }

    if (!updated) {
      el.textContent = value;
    }

    dispatchInputAndChange(el, view);
    return true;
  }

  function dispatchEnterSubmit(el) {
    if (!el || typeof el.dispatchEvent !== 'function') {
      return false;
    }
    const view = getView(el);
    const KeyboardEventCtor = view?.KeyboardEvent || globalThis.KeyboardEvent;
    if (typeof KeyboardEventCtor !== 'function') {
      return false;
    }

    const init = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    };

    for (const type of ['keydown', 'keypress', 'keyup']) {
      el.dispatchEvent(new KeyboardEventCtor(type, init));
    }
    return true;
  }

  function queryFirst(doc, selectors) {
    if (!doc || typeof doc.querySelector !== 'function' || !Array.isArray(selectors)) {
      return null;
    }
    for (const selector of selectors) {
      try {
        const el = doc.querySelector(selector);
        if (el) {
          return el;
        }
      } catch {
        // Ignore invalid or transiently failing selectors.
      }
    }
    return null;
  }

  function queryLast(doc, selectors) {
    if (!doc || typeof doc.querySelectorAll !== 'function' || !Array.isArray(selectors)) {
      return null;
    }
    for (const selector of selectors) {
      try {
        const nodes = doc.querySelectorAll(selector);
        if (nodes && nodes.length > 0) {
          return nodes[nodes.length - 1];
        }
      } catch {
        // Ignore invalid or transiently failing selectors.
      }
    }
    return null;
  }

  function hasAnyMatch(doc, selectors) {
    if (!doc || typeof doc.querySelectorAll !== 'function' || !Array.isArray(selectors)) {
      return false;
    }
    for (const selector of selectors) {
      try {
        const nodes = doc.querySelectorAll(selector);
        if (nodes && nodes.length > 0) {
          return true;
        }
      } catch {
        // Ignore selector errors.
      }
    }
    return false;
  }

  function isTextareaElement(el, inputKind) {
    if (el && typeof el.tagName === 'string') {
      const tag = el.tagName.toUpperCase();
      if (tag === 'TEXTAREA') return true;
      if (tag === 'DIV' || tag === 'P') return false;
    }
    return inputKind === 'textarea';
  }

  function findComposerContainer(inputEl, composerSelectors) {
    if (!inputEl) {
      return null;
    }
    if (Array.isArray(composerSelectors) && typeof inputEl.closest === 'function') {
      for (const selector of composerSelectors) {
        try {
          const container = inputEl.closest(selector);
          if (container) {
            return container;
          }
        } catch {
          // Ignore invalid selector errors.
        }
      }
    }
    if (inputEl.form) {
      return inputEl.form;
    }
    return null;
  }

  function createAdapter(spec) {
    const {
      name,
      inputKind,
      matches,
      inputSelectors = [],
      composerSelectors = [],
      sendButtonSelectors = [],
      scopedSendButtonSelectors = [],
      imageSelectors = [],
      scopedImageSelectors = [],
      responseSelectors = [],
    } = spec;

    function getInputElement(doc) {
      const direct = queryFirst(doc, inputSelectors);
      if (direct) return direct;
      return globalThis.LetMeThinkGenericDom?.findInputElement?.(doc) || null;
    }

    function getSendButton(doc) {
      const direct = queryFirst(doc, sendButtonSelectors);
      if (direct) {
        return direct;
      }
      if (scopedSendButtonSelectors.length > 0) {
        const composer = findComposerContainer(getInputElement(doc), composerSelectors);
        if (composer) {
          return queryFirst(composer, scopedSendButtonSelectors);
        }
      }
      return globalThis.LetMeThinkGenericDom?.findSendButton?.(doc, getInputElement(doc)) || null;
    }

    function getText(doc) {
      try {
        const el = getInputElement(doc);
        if (!el) {
          return '';
        }
        if (isTextareaElement(el, inputKind) && typeof el.value === 'string') {
          return el.value.trim();
        }
        const raw = typeof el.innerText === 'string' ? el.innerText : el.textContent;
        return typeof raw === 'string' ? raw.trim() : '';
      } catch {
        return '';
      }
    }

    function setText(doc, text) {
      try {
        const el = getInputElement(doc);
        if (!el) {
          return false;
        }
        if (isTextareaElement(el, inputKind)) {
          return setReactTextareaValue(el, text);
        }
        return setContentEditableText(el, text);
      } catch {
        return false;
      }
    }

    function submitFallback(doc) {
      try {
        const btn = getSendButton(doc);
        if (btn && !btn.disabled && typeof btn.click === 'function') {
          btn.click();
          return true;
        }
        const el = getInputElement(doc);
        if (!el) {
          return false;
        }
        if (el.form && typeof el.form.requestSubmit === 'function') {
          el.form.requestSubmit();
          return true;
        }
        return dispatchEnterSubmit(el);
      } catch {
        return false;
      }
    }

    function hasImageAttachment(doc) {
      try {
        if (hasAnyMatch(doc, imageSelectors)) {
          return true;
        }
        if (scopedImageSelectors.length > 0) {
          const composer = findComposerContainer(getInputElement(doc), composerSelectors);
          if (composer) {
            return hasAnyMatch(composer, scopedImageSelectors);
          }
        }
        return false;
      } catch {
        return false;
      }
    }

    function getLatestAssistantMessage(doc) {
      try {
        const direct = queryLast(doc, responseSelectors);
        if (direct) return direct;
        return globalThis.LetMeThinkGenericDom?.findLatestAssistantMessage?.(doc) || null;
      } catch {
        return null;
      }
    }

    return {
      name,
      inputKind,
      matches,
      getInputElement,
      getText,
      setText,
      getSendButton,
      submitFallback,
      hasImageAttachment,
      getLatestAssistantMessage,
    };
  }

  globalThis.LetMeThinkDomHelpers = Object.freeze({
    setReactTextareaValue,
    setContentEditableText,
    dispatchEnterSubmit,
    queryFirst,
    queryLast,
    hasAnyMatch,
    findComposerContainer,
    createAdapter,
  });
})();
