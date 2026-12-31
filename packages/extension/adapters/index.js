(function () {
  const adapters = Array.isArray(globalThis.LetMeThinkAdapterList)
    ? globalThis.LetMeThinkAdapterList.slice()
    : [];

  function getAdapterForHostname(hostname, doc, loc) {
    if (typeof hostname !== 'string') {
      return null;
    }
    const normalized = hostname.trim().toLowerCase();
    if (!normalized) {
      return null;
    }
    for (const adapter of adapters) {
      try {
        if (adapter && typeof adapter.matches === 'function' && adapter.matches(normalized, doc, loc)) {
          return adapter;
        }
      } catch {
        // Skip faulty adapter matcher cleanly.
      }
    }
    return null;
  }

  function getGenericAdapter() {
    return globalThis.LetMeThinkGenericAdapter || null;
  }

  globalThis.LetMeThinkAdapters = Object.freeze({
    adapters: Object.freeze(adapters),
    getAdapterForHostname,
    getGenericAdapter,
  });
})();
