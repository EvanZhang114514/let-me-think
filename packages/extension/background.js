import { classifyPrompt } from './core/classifier.mjs';
import { DEFAULT_LOCALE } from './core/copy.mjs';
import { wrapWebPromptForSingleStepHint } from './core/prompts.mjs';
import {
  clearHintSession,
  createDefaultState,
  getActiveHintSession,
  localDateKey,
  mergeConfig,
  recordStatEvent,
  sanitizeConfigPatch,
  startHintSession,
} from './core/state-core.mjs';

const BRIDGE_URL = 'http://127.0.0.1:47831';
const STORAGE_CONFIG_KEY = 'lmt_config';
const STORAGE_STATS_WEB_KEY = 'lmt_stats_web';
const STORAGE_STATS_AGY_KEY = 'lmt_stats_antigravity_cache';
const STORAGE_QUEUE_KEY = 'lmt_event_queue';
const STORAGE_LOCALE_KEY = 'lmt_locale';
const STORAGE_DEVICE_ID_KEY = 'lmt_device_id';
const SESSION_HINTS_KEY = 'lmt_hint_sessions';
const SESSION_MUTES_KEY = 'lmt_conversation_mutes';
const STORAGE_DISABLED_SITES_KEY = 'lmt_disabled_sites';
const STORAGE_CUSTOM_SITES_KEY = 'lmt_custom_sites';
const CUSTOM_SCRIPT_FILES = [
  'dist/core-global.js',
  'adapters/dom-helpers.js',
  'adapters/gemini.js',
  'adapters/chatgpt.js',
  'adapters/claude.js',
  'adapters/deepseek.js',
  'adapters/qianwen.js',
  'adapters/kimi.js',
  'adapters/generic.js',
  'adapters/index.js',
  'decision-global.js',
  'ui/modals.js',
  'content.js',
];
const MAX_QUEUE_SIZE = 500;
const BRIDGE_TIMEOUT_MS = 1800;
const BRIDGE_OFFLINE_COOLDOWN_MS = 15_000;

// Web emergency pass is strictly tab-local in-memory and never synced to the bridge.
const tabEmergencyPasses = new Map();
const fallbackSessionStore = new Map();

function getSessionStorageArea() {
  const area = chrome?.storage?.session;
  if (area && typeof area.get === 'function') {
    return area;
  }
  return {
    async get(keys) {
      const out = {};
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        if (fallbackSessionStore.has(k)) out[k] = fallbackSessionStore.get(k);
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj || {})) fallbackSessionStore.set(k, v);
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) fallbackSessionStore.delete(k);
    },
  };
}
let lastBridgeConnected = false;
let lastBridgeFailureAt = 0;

function generateId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = BRIDGE_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, status: response.status, data: null };
    }
    const data = await response.json();
    return { ok: true, status: response.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function loadLocalStore() {
  const stored = await chrome.storage.local.get([
    STORAGE_CONFIG_KEY,
    STORAGE_STATS_WEB_KEY,
    STORAGE_STATS_AGY_KEY,
    STORAGE_QUEUE_KEY,
    STORAGE_LOCALE_KEY,
    STORAGE_DEVICE_ID_KEY,
  ]);

  let deviceId = stored[STORAGE_DEVICE_ID_KEY];
  if (typeof deviceId !== 'string' || !deviceId.trim()) {
    deviceId = generateId();
    await chrome.storage.local.set({ [STORAGE_DEVICE_ID_KEY]: deviceId });
  }

  const defaults = createDefaultState(deviceId);
  const config = mergeConfig(defaults.config, stored[STORAGE_CONFIG_KEY]);
  if (!config.deviceId) {
    config.deviceId = deviceId;
  }

  return {
    deviceId,
    config,
    statsWeb: stored[STORAGE_STATS_WEB_KEY] || {},
    statsAgyCache: stored[STORAGE_STATS_AGY_KEY] || {},
    queue: Array.isArray(stored[STORAGE_QUEUE_KEY]) ? stored[STORAGE_QUEUE_KEY] : [],
    locale: stored[STORAGE_LOCALE_KEY] === 'en' ? 'en' : DEFAULT_LOCALE,
  };
}

async function saveConfigLocal(config) {
  await chrome.storage.local.set({ [STORAGE_CONFIG_KEY]: config });
}

async function flushEventQueue() {
  const store = await loadLocalStore();
  if (store.queue.length === 0) {
    return { ok: true, flushed: 0 };
  }

  const batch = store.queue.slice(0, MAX_QUEUE_SIZE);
  const res = await fetchJsonWithTimeout(`${BRIDGE_URL}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ events: batch }),
  });

  if (!res.ok) {
    return { ok: false, flushed: 0 };
  }

  const sentIds = new Set(batch.map((ev) => ev.eventId).filter(Boolean));
  const latest = await chrome.storage.local.get([STORAGE_QUEUE_KEY]);
  const currentQueue = Array.isArray(latest[STORAGE_QUEUE_KEY]) ? latest[STORAGE_QUEUE_KEY] : [];
  const remaining = currentQueue.filter((ev) => !sentIds.has(ev.eventId));

  const updates = { [STORAGE_QUEUE_KEY]: remaining };
  if (res.data?.statsBySource?.antigravity) {
    updates[STORAGE_STATS_AGY_KEY] = res.data.statsBySource.antigravity;
  }
  await chrome.storage.local.set(updates);
  return { ok: true, flushed: batch.length };
}

async function getLocalState() {
  const store = await loadLocalStore();
  return {
    bridgeConnected: lastBridgeConnected,
    config: store.config,
    statsBySource: {
      web: store.statsWeb,
      antigravity: store.statsAgyCache,
    },
    locale: store.locale,
  };
}

async function syncWithBridge({ respectCooldown = false } = {}) {
  const store = await loadLocalStore();
  if (
    respectCooldown
    && lastBridgeFailureAt > 0
    && Date.now() - lastBridgeFailureAt < BRIDGE_OFFLINE_COOLDOWN_MS
  ) {
    return {
      bridgeConnected: false,
      config: store.config,
      statsBySource: {
        web: store.statsWeb,
        antigravity: store.statsAgyCache,
      },
      locale: store.locale,
    };
  }

  if (store.queue.length > 0) {
    const flushRes = await flushEventQueue();
    if (!flushRes.ok) {
      lastBridgeConnected = false;
      lastBridgeFailureAt = Date.now();
      return {
        bridgeConnected: false,
        config: store.config,
        statsBySource: {
          web: store.statsWeb,
          antigravity: store.statsAgyCache,
        },
        locale: store.locale,
      };
    }
  }

  const res = await fetchJsonWithTimeout(`${BRIDGE_URL}/state`, { method: 'GET' });
  if (!res.ok || !res.data?.config) {
    lastBridgeConnected = false;
    lastBridgeFailureAt = Date.now();
    return {
      bridgeConnected: false,
      config: store.config,
      statsBySource: {
        web: store.statsWeb,
        antigravity: store.statsAgyCache,
      },
      locale: store.locale,
    };
  }

  lastBridgeConnected = true;
  lastBridgeFailureAt = 0;

  const merged = mergeConfig(store.config, res.data.config);
  const updates = { [STORAGE_CONFIG_KEY]: merged };
  if (res.data.statsBySource?.antigravity) {
    updates[STORAGE_STATS_AGY_KEY] = res.data.statsBySource.antigravity;
  }
  await chrome.storage.local.set(updates);

  const remoteUpdatedAt = res.data.config.updatedAt ?? 0;
  const remoteDeviceId = res.data.config.deviceId ?? '';
  if (
    merged.updatedAt > remoteUpdatedAt
    || (merged.updatedAt === remoteUpdatedAt && merged.deviceId !== remoteDeviceId)
  ) {
    await fetchJsonWithTimeout(`${BRIDGE_URL}/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: merged }),
    });
  }

  return {
    bridgeConnected: true,
    config: merged,
    statsBySource: {
      web: store.statsWeb,
      antigravity: res.data.statsBySource?.antigravity || store.statsAgyCache,
    },
    locale: store.locale,
  };
}

async function getState() {
  const store = await loadLocalStore();
  const res = await fetchJsonWithTimeout(`${BRIDGE_URL}/state`, { method: 'GET' }, 600);
  if (res.ok && res.data?.config) {
    lastBridgeConnected = true;
    lastBridgeFailureAt = 0;
    const merged = mergeConfig(store.config, res.data.config);
    const updates = { [STORAGE_CONFIG_KEY]: merged };
    if (res.data.statsBySource?.antigravity) {
      updates[STORAGE_STATS_AGY_KEY] = res.data.statsBySource.antigravity;
    }
    await chrome.storage.local.set(updates);
    return {
      bridgeConnected: true,
      config: merged,
      statsBySource: {
        web: store.statsWeb,
        antigravity: res.data.statsBySource?.antigravity || store.statsAgyCache,
      },
      locale: store.locale,
    };
  }
  lastBridgeConnected = false;
  lastBridgeFailureAt = Date.now();
  return {
    bridgeConnected: false,
    config: store.config,
    statsBySource: {
      web: store.statsWeb,
      antigravity: store.statsAgyCache,
    },
    locale: store.locale,
  };
}

async function updateConfig(patch) {
  const store = await loadLocalStore();
  const cleanPatch = sanitizeConfigPatch(patch);
  const nextConfig = {
    ...store.config,
    ...cleanPatch,
    updatedAt: Math.max(Date.now(), (store.config.updatedAt ?? 0) + 1),
    deviceId: store.deviceId,
  };
  const tierChanged = typeof cleanPatch.level === 'string' && cleanPatch.level !== store.config.level;
  if (tierChanged) {
    // Switching tier re-enables prompts for conversations muted with "本次对话不再询问".
    await getSessionStorageArea().remove([SESSION_MUTES_KEY]);
  }
  await saveConfigLocal(nextConfig);

  const pushRes = await fetchJsonWithTimeout(`${BRIDGE_URL}/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: nextConfig }),
  });

  if (pushRes.ok && pushRes.data?.config) {
    const merged = mergeConfig(nextConfig, pushRes.data.config);
    await saveConfigLocal(merged);
    return {
      bridgeConnected: true,
      config: merged,
      locale: store.locale,
    };
  }

  return {
    bridgeConnected: false,
    config: nextConfig,
    locale: store.locale,
  };
}

async function recordWebEvent(eventType) {
  const store = await loadLocalStore();
  const eventId = generateId();
  const dateKey = localDateKey();

  const tempState = {
    statsBySource: {
      web: store.statsWeb,
      antigravity: {},
    },
    seenEventIds: [],
  };

  const recorded = recordStatEvent(tempState, {
    source: 'web',
    eventType,
    dateKey,
    eventId,
  });

  if (!recorded) {
    return { ok: false };
  }

  const nextQueue = [
    ...store.queue,
    { source: 'web', eventType, dateKey, eventId },
  ].slice(-MAX_QUEUE_SIZE);

  await chrome.storage.local.set({
    [STORAGE_STATS_WEB_KEY]: tempState.statsBySource.web,
    [STORAGE_QUEUE_KEY]: nextQueue,
  });

  // Best-effort flush; stays queued when bridge is offline.
  flushEventQueue().catch(() => {});
  return { ok: true, eventId };
}

async function classifyMessage({ text, hasImageAttachment, activeHintSession }) {
  const store = await loadLocalStore();
  const stage1 = classifyPrompt({
    text: String(text ?? ''),
    hasImageAttachment: Boolean(hasImageAttachment),
    activeHintSession: Boolean(activeHintSession),
  });

  if (
    store.config.ollamaEnabled
    && stage1.confidence >= 0.35
    && stage1.confidence <= 0.65
  ) {
    const res = await fetchJsonWithTimeout(`${BRIDGE_URL}/classify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: String(text ?? ''),
        hasImageAttachment: Boolean(hasImageAttachment),
        activeHintSession: Boolean(activeHintSession),
      }),
    });
    if (res.ok && res.data && typeof res.data.intent === 'string') {
      return res.data;
    }
  }

  return stage1;
}

async function loadConversationMutes() {
  const stored = await getSessionStorageArea().get([SESSION_MUTES_KEY]);
  const raw = stored[SESSION_MUTES_KEY];
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

async function loadHintSessionsMap() {
  const stored = await getSessionStorageArea().get([SESSION_HINTS_KEY]);
  const raw = stored[SESSION_HINTS_KEY];
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

async function saveHintSessionsMap(hintSessions) {
  await getSessionStorageArea().set({ [SESSION_HINTS_KEY]: hintSessions });
}

chrome.tabs?.onRemoved?.addListener((tabId) => {
  tabEmergencyPasses.delete(tabId);
});


function normalizeHost(hostname) {
  return typeof hostname === 'string' ? hostname.trim().toLowerCase() : '';
}

function normalizeOrigin(origin) {
  if (typeof origin !== 'string') return '';
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin;
  } catch {
    return '';
  }
}

function customScriptIdForOrigin(origin) {
  return 'lmt-custom-' + origin.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
}

async function loadDisabledSites() {
  const stored = await chrome.storage.local.get([STORAGE_DISABLED_SITES_KEY]);
  return Array.isArray(stored[STORAGE_DISABLED_SITES_KEY])
    ? stored[STORAGE_DISABLED_SITES_KEY].map(normalizeHost).filter(Boolean)
    : [];
}

async function loadCustomSites() {
  const stored = await chrome.storage.local.get([STORAGE_CUSTOM_SITES_KEY]);
  return Array.isArray(stored[STORAGE_CUSTOM_SITES_KEY])
    ? stored[STORAGE_CUSTOM_SITES_KEY].map(normalizeOrigin).filter(Boolean)
    : [];
}

async function registerCustomOriginScript(origin) {
  if (typeof chrome?.scripting?.registerContentScripts !== 'function') {
    return { registered: false };
  }
  const id = customScriptIdForOrigin(origin);
  const spec = {
    id,
    matches: [`${origin}/*`],
    js: CUSTOM_SCRIPT_FILES,
    runAt: 'document_start',
    persistAcrossSessions: true,
  };
  try {
    const existing = typeof chrome.scripting.getRegisteredContentScripts === 'function'
      ? await chrome.scripting.getRegisteredContentScripts({ ids: [id] })
      : [];
    if (existing && existing.length > 0 && typeof chrome.scripting.updateContentScripts === 'function') {
      await chrome.scripting.updateContentScripts([spec]);
    } else {
      await chrome.scripting.registerContentScripts([spec]);
    }
    return { registered: true, id };
  } catch {
    return { registered: false, id };
  }
}

async function syncCustomSiteScripts() {
  const customOrigins = await loadCustomSites();
  for (const origin of customOrigins) {
    await registerCustomOriginScript(origin);
  }
}

if (typeof chrome?.runtime?.onInstalled?.addListener === 'function') {
  chrome.runtime.onInstalled.addListener(() => {
    syncCustomSiteScripts().catch(() => {});
  });
}
if (typeof chrome?.runtime?.onStartup?.addListener === 'function') {
  chrome.runtime.onStartup.addListener(() => {
    syncCustomSiteScripts().catch(() => {});
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  const tabId = sender?.tab?.id;

  (async () => {
    switch (message.type) {
      case 'LMT_GET_LOCAL_STATE':
        return getLocalState();

      case 'LMT_GET_STATE':
        return getState();

      case 'LMT_SYNC_BRIDGE':
        return syncWithBridge({ respectCooldown: Boolean(message.respectCooldown) });

      case 'LMT_SET_CONFIG':
        return updateConfig(message.patch || {});

      case 'LMT_SET_LOCALE': {
        const nextLocale = message.locale === 'en' ? 'en' : 'zh';
        await chrome.storage.local.set({ [STORAGE_LOCALE_KEY]: nextLocale });
        return { ok: true, locale: nextLocale };
      }

      case 'LMT_CLASSIFY':
        return classifyMessage({
          text: message.text,
          hasImageAttachment: message.hasImageAttachment,
          activeHintSession: message.activeHintSession,
        });

      case 'LMT_RECORD_EVENT':
        return recordWebEvent(message.eventType);

      case 'LMT_GET_HINT_SESSION': {
        const hintSessions = await loadHintSessionsMap();
        const session = getActiveHintSession({ hintSessions }, message.sessionKey);
        await saveHintSessionsMap(hintSessions);
        return { session };
      }

      case 'LMT_START_HINT_SESSION': {
        const hintSessions = await loadHintSessionsMap();
        const session = startHintSession({ hintSessions }, message.sessionKey);
        await saveHintSessionsMap(hintSessions);
        return { session };
      }

      case 'LMT_CLEAR_HINT_SESSION': {
        const hintSessions = await loadHintSessionsMap();
        clearHintSession({ hintSessions }, message.sessionKey);
        await saveHintSessionsMap(hintSessions);
        return { ok: true };
      }

      case 'LMT_MIGRATE_HINT_SESSION': {
        // Move an active hint session from a new-chat URL key to the conversation URL key.
        const fromKey = typeof message.fromKey === 'string' ? message.fromKey : '';
        const toKey = typeof message.toKey === 'string' ? message.toKey : '';
        if (!fromKey || !toKey || fromKey === toKey) {
          return { ok: false, migrated: false };
        }
        const hintSessions = await loadHintSessionsMap();
        const source = getActiveHintSession({ hintSessions }, fromKey);
        if (!source) {
          await saveHintSessionsMap(hintSessions);
          return { ok: true, migrated: false };
        }
        const destination = getActiveHintSession({ hintSessions }, toKey);
        if (!destination) {
          hintSessions[toKey] = { ...source };
        }
        clearHintSession({ hintSessions }, fromKey);
        await saveHintSessionsMap(hintSessions);
        return { ok: true, migrated: !destination };
      }

      case 'LMT_GET_CONVERSATION_MUTE': {
        const mutes = await loadConversationMutes();
        return { muted: typeof message.sessionKey === 'string' && mutes[message.sessionKey] === true };
      }

      case 'LMT_SET_CONVERSATION_MUTE': {
        if (typeof message.sessionKey !== 'string' || !message.sessionKey) {
          return { ok: false };
        }
        const mutes = await loadConversationMutes();
        if (message.muted === false) {
          delete mutes[message.sessionKey];
        } else {
          mutes[message.sessionKey] = true;
        }
        await getSessionStorageArea().set({ [SESSION_MUTES_KEY]: mutes });
        return { ok: true, muted: message.muted !== false };
      }

      case 'LMT_MIGRATE_CONVERSATION_MUTE': {
        const fromKey = typeof message.fromKey === 'string' ? message.fromKey : '';
        const toKey = typeof message.toKey === 'string' ? message.toKey : '';
        if (!fromKey || !toKey || fromKey === toKey) {
          return { ok: false };
        }
        const mutes = await loadConversationMutes();
        if (mutes[fromKey] === true) {
          mutes[toKey] = true;
          delete mutes[fromKey];
          await getSessionStorageArea().set({ [SESSION_MUTES_KEY]: mutes });
          return { ok: true, migrated: true };
        }
        return { ok: true, migrated: false };
      }

      case 'LMT_CLEAR_CONVERSATION_MUTE': {
        const mutes = await loadConversationMutes();
        if (typeof message.sessionKey === 'string') {
          delete mutes[message.sessionKey];
          await getSessionStorageArea().set({ [SESSION_MUTES_KEY]: mutes });
        }
        return { ok: true };
      }

      case 'LMT_SET_TAB_BYPASS': {
        if (typeof tabId === 'number') {
          tabEmergencyPasses.set(tabId, true);
          return { ok: true };
        }
        return { ok: false };
      }

      case 'LMT_PEEK_TAB_BYPASS': {
        return { active: typeof tabId === 'number' && tabEmergencyPasses.get(tabId) === true };
      }

      case 'LMT_CONSUME_TAB_BYPASS': {
        if (typeof tabId === 'number' && tabEmergencyPasses.get(tabId) === true) {
          tabEmergencyPasses.delete(tabId);
          return { consumed: true };
        }
        return { consumed: false };
      }

      case 'LMT_GET_SITE_STATE': {
        const host = normalizeHost(message.hostname);
        const origin = normalizeOrigin(message.origin);
        const [disabledSites, customSites] = await Promise.all([
          loadDisabledSites(),
          loadCustomSites(),
        ]);
        const disabled = Boolean(host && disabledSites.includes(host));
        const isCustom = Boolean(origin && customSites.includes(origin));
        return { enabled: !disabled, disabled, isCustom, hostname: host };
      }

      case 'LMT_SET_SITE_ENABLED': {
        const host = normalizeHost(message.hostname);
        if (!host) {
          return { ok: false };
        }
        const enabled = message.enabled !== false;
        const disabledSites = new Set(await loadDisabledSites());
        if (enabled) {
          disabledSites.delete(host);
        } else {
          disabledSites.add(host);
        }
        await chrome.storage.local.set({ [STORAGE_DISABLED_SITES_KEY]: Array.from(disabledSites) });
        return { ok: true, enabled, hostname: host };
      }

      case 'LMT_REGISTER_CUSTOM_SITE': {
        const origin = normalizeOrigin(message.origin);
        if (!origin) {
          return { ok: false };
        }
        const host = normalizeHost(message.hostname || new URL(origin).hostname);
        const customSites = new Set(await loadCustomSites());
        customSites.add(origin);
        const disabledSites = new Set(await loadDisabledSites());
        if (host) disabledSites.delete(host);
        await chrome.storage.local.set({
          [STORAGE_CUSTOM_SITES_KEY]: Array.from(customSites),
          [STORAGE_DISABLED_SITES_KEY]: Array.from(disabledSites),
        });
        const reg = await registerCustomOriginScript(origin);
        const targetTabId = typeof message.tabId === 'number' ? message.tabId : tabId;
        if (typeof targetTabId === 'number' && typeof chrome?.scripting?.executeScript === 'function') {
          try {
            await chrome.scripting.executeScript({
              target: { tabId: targetTabId },
              files: CUSTOM_SCRIPT_FILES,
            });
          } catch {
            // Tab may already have script or be navigating.
          }
        }
        return { ok: true, origin, hostname: host, registered: reg.registered };
      }

      case 'LMT_UNREGISTER_CUSTOM_SITE': {
        const origin = normalizeOrigin(message.origin);
        if (!origin) {
          return { ok: false };
        }
        const customSites = new Set(await loadCustomSites());
        customSites.delete(origin);
        await chrome.storage.local.set({ [STORAGE_CUSTOM_SITES_KEY]: Array.from(customSites) });
        if (typeof chrome?.scripting?.unregisterContentScripts === 'function') {
          try {
            await chrome.scripting.unregisterContentScripts({ ids: [customScriptIdForOrigin(origin)] });
          } catch {
            // Ignore if not registered.
          }
        }
        return { ok: true, origin };
      }

      case 'LMT_WRAP_PROMPT': {
        const wrappedPrompt = wrapWebPromptForSingleStepHint({
          originalPrompt: message.originalPrompt,
          userAttempt: message.userAttempt,
          isFollowUp: Boolean(message.isFollowUp),
          isMixed: Boolean(message.isMixed),
          locale: message.locale || DEFAULT_LOCALE,
        });
        return { wrappedPrompt };
      }

      default:
        return null;
    }
  })()
    .then((result) => sendResponse(result))
    .catch(() => sendResponse(null));

  return true;
});
