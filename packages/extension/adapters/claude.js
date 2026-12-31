(function () {
  const { createAdapter } = globalThis.LetMeThinkDomHelpers;
  const list = (globalThis.LetMeThinkAdapterList = globalThis.LetMeThinkAdapterList || []);

  list.push(
    createAdapter({
      name: 'claude',
      inputKind: 'contenteditable',
      matches(hostname) {
        const h = String(hostname || '').toLowerCase();
        return h === 'claude.ai' || h.endsWith('.claude.ai');
      },
      inputSelectors: [
        'div.ProseMirror[contenteditable="true"]',
        'fieldset div[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
      ],
      sendButtonSelectors: [
        'button[aria-label="Send Message"]',
        'button[aria-label="Send message"]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="发送"]',
        'fieldset button[type="submit"]',
      ],
      imageSelectors: [
        '[data-testid="file-thumbnail"] img',
        'div[data-testid*="attachment"] img',
        'fieldset img[src^="blob:"]',
        'fieldset img[src^="data:image/"]',
      ],
      responseSelectors: [
        '[data-testid="assistant-message"]',
        '.font-claude-message',
        '.font-claude-response',
      ],
    }),
  );
})();
