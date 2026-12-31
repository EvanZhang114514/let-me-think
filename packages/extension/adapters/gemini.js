(function () {
  const { createAdapter } = globalThis.LetMeThinkDomHelpers;
  const list = (globalThis.LetMeThinkAdapterList = globalThis.LetMeThinkAdapterList || []);

  list.push(
    createAdapter({
      name: 'gemini',
      inputKind: 'contenteditable',
      matches(hostname, doc, loc) {
        const h = String(hostname || '').toLowerCase();
        if (h === 'gemini.google.com' || h.endsWith('.gemini.google.com')) {
          return true;
        }
        if (h === 'localhost' || h === '127.0.0.1') {
          const targetLoc = loc !== undefined ? loc : globalThis.location;
          const pathname = typeof targetLoc?.pathname === 'string' ? targetLoc.pathname : '';
          if (pathname.endsWith('/playground.html')) {
            return true;
          }
          const targetDoc = doc !== undefined ? doc : globalThis.document;
          if (targetDoc && typeof targetDoc.querySelector === 'function') {
            try {
              return Boolean(targetDoc.querySelector('#composer-form rich-textarea div.ql-editor'));
            } catch {
              return false;
            }
          }
        }
        return false;
      },
      inputSelectors: [
        'rich-textarea div.ql-editor[contenteditable="true"]',
        'div.ql-editor[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'textarea[aria-label*="prompt" i]',
      ],
      composerSelectors: [
        '.input-area-container',
        'input-container',
        'form',
        'rich-textarea',
      ],
      sendButtonSelectors: [
        'button.send-button',
        'button[data-test-id="send-button"]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="发送"]',
      ],
      imageSelectors: [
        'uploader-file-preview img',
        'div.file-preview-container img',
        '.attachment-preview img',
        'file-preview img',
      ],
      scopedImageSelectors: [
        'img[src^="blob:"]',
        'img[src^="data:image/"]',
      ],
      responseSelectors: [
        'model-response .response-container',
        'model-response',
        'message-content.model-response-text',
        '[data-role="assistant"]',
        '.assistant-message',
      ],
    }),
  );
})();
