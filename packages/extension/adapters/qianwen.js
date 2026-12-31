(function () {
  const { createAdapter } = globalThis.LetMeThinkDomHelpers;
  const list = (globalThis.LetMeThinkAdapterList = globalThis.LetMeThinkAdapterList || []);

  list.push(
    createAdapter({
      name: 'qianwen',
      inputKind: 'textarea',
      matches(hostname) {
        const h = String(hostname || '').toLowerCase();
        return (
          h === 'tongyi.aliyun.com'
          || h.endsWith('.tongyi.aliyun.com')
          || h === 'tongyi.com'
          || h.endsWith('.tongyi.com')
          || h === 'qianwen.com'
          || h.endsWith('.qianwen.com')
        );
      },
      inputSelectors: [
        'textarea[class*="textarea"]',
        'textarea[placeholder]',
        'div[contenteditable="true"][role="textbox"]',
        'textarea',
      ],
      composerSelectors: [
        'form',
        '[class*="input-box"]',
        '[class*="chatInput"]',
        '[class*="composer"]',
      ],
      sendButtonSelectors: [
        'button[class*="send"]',
        'button[aria-label*="发送"]',
        'button[aria-label*="Send" i]',
        'button[type="submit"]',
      ],
      imageSelectors: [],
      scopedImageSelectors: [
        '[class*="upload"] img',
        '[class*="preview"] img',
        '[class*="attachment"] img',
        'img[src^="blob:"]',
        'img[src^="data:image/"]',
      ],
      responseSelectors: [
        '[class*="answerItem" i]',
        '[class*="assistant" i]',
        '[data-role="assistant"]',
      ],
    }),
  );
})();
