(function () {
  const { createAdapter } = globalThis.LetMeThinkDomHelpers;
  const list = (globalThis.LetMeThinkAdapterList = globalThis.LetMeThinkAdapterList || []);

  list.push(
    createAdapter({
      name: 'chatgpt',
      inputKind: 'contenteditable',
      matches(hostname) {
        const h = String(hostname || '').toLowerCase();
        return h === 'chatgpt.com' || h.endsWith('.chatgpt.com') || h === 'chat.openai.com';
      },
      inputSelectors: [
        '#prompt-textarea',
        'textarea#mobile-composer-prompt',
        'textarea[aria-label="Chat with ChatGPT"]',
        'div[contenteditable="true"][id="prompt-textarea"]',
        'div[contenteditable="true"][role="textbox"]',
        'textarea[data-id="root"]',
      ],
      sendButtonSelectors: [
        'button[data-testid="send-button"]',
        'button[data-testid="fruitjuice-send-button"]',
        'button[aria-label*="Send prompt" i]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="发送"]',
      ],
      imageSelectors: [
        '[data-testid="file-thumbnail"] img',
        'form img[src^="blob:"]',
        'form img[src^="data:image/"]',
        'button[aria-label*="Remove file" i]',
      ],
      responseSelectors: [
        'article[data-testid^="conversation-turn-"] [data-message-author-role="assistant"]',
        '[data-message-author-role="assistant"]',
        '.agent-turn',
      ],
    }),
  );
})();
