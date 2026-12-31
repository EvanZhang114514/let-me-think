(function () {
  const { createAdapter } = globalThis.LetMeThinkDomHelpers;
  const list = (globalThis.LetMeThinkAdapterList = globalThis.LetMeThinkAdapterList || []);

  list.push(
    createAdapter({
      name: 'kimi',
      inputKind: 'contenteditable',
      matches(hostname) {
        const h = String(hostname || '').toLowerCase();
        return (
          h === 'kimi.moonshot.cn'
          || h.endsWith('.kimi.moonshot.cn')
          || h === 'kimi.com'
          || h.endsWith('.kimi.com')
        );
      },
      inputSelectors: [
        '.chat-input-editor[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"][data-lexical-editor="true"]',
        'textarea[placeholder]',
      ],
      composerSelectors: [
        '.chat-editor',
        '[class*="chat-input"]',
        '[class*="editor-container"]',
        'form',
      ],
      sendButtonSelectors: [
        '.send-button',
        'button[class*="send" i]',
        'div[role="button"][class*="send" i]',
        'button[aria-label*="发送"]',
        'button[aria-label*="Send" i]',
      ],
      imageSelectors: [],
      scopedImageSelectors: [
        '[class*="attachment" i] img',
        '[class*="upload" i] img',
        '[class*="preview" i] img',
        'img[src^="blob:"]',
        'img[src^="data:image/"]',
      ],
      responseSelectors: [
        '.segment-assistant .markdown-container',
        '.segment-assistant',
        '[class*="chat-content-item-assistant" i]',
        '[data-role="assistant"]',
      ],
    }),
  );
})();
