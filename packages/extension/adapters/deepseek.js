(function () {
  const { createAdapter } = globalThis.LetMeThinkDomHelpers;
  const list = (globalThis.LetMeThinkAdapterList = globalThis.LetMeThinkAdapterList || []);

  list.push(
    createAdapter({
      name: 'deepseek',
      inputKind: 'textarea',
      matches(hostname) {
        const h = String(hostname || '').toLowerCase();
        return h === 'chat.deepseek.com' || h.endsWith('.deepseek.com');
      },
      inputSelectors: [
        'textarea#chat-input',
        'textarea[placeholder]',
        'textarea',
      ],
      composerSelectors: [
        'form',
        '.ds-chat-input-wrapper',
        '[class*="chat-input"]',
        '[class*="composer"]',
      ],
      sendButtonSelectors: [
        'button[aria-label*="Send" i]',
        'button[aria-label*="发送"]',
        'div[role="button"][aria-label*="Send" i]',
        'div[role="button"][aria-label*="发送"]',
        'div[role="button"][class*="send" i]',
        'div[class*="send" i][role="button"]',
        '[data-testid*="send" i]',
        'button[type="submit"]',
      ],
      imageSelectors: [
        '.ds-file-item img',
      ],
      scopedImageSelectors: [
        '[class*="upload"] img',
        '[class*="preview"] img',
        'img[src^="blob:"]',
        'img[src^="data:image/"]',
      ],
      responseSelectors: [
        '.ds-markdown--block',
        '.ds-markdown',
        '[class*="assistant" i] [class*="markdown" i]',
        '[data-role="assistant"]',
      ],
    }),
  );
})();
