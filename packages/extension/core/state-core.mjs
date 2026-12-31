// GENERATED FROM packages/core — DO NOT EDIT DIRECTLY

export const TIERS = Object.freeze(['off', 'low', 'medium', 'high']);

export const EVENT_TYPES = Object.freeze([
  'reminded',
  'prompted',
  'blocked',
  'hinted',
  'emergencyPass',
  'mixedIsolated',
  'notStudyOverride',
]);

export const SOURCES = Object.freeze(['web', 'antigravity']);

const DEFAULT_OLLAMA_MODEL = 'qwen3.5:9b';
const MAX_SEEN_EVENT_IDS = 500;
const HINT_SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_CONFIG_KEYS = new Set([
  'level',
  'ollamaEnabled',
  'ollamaModel',
  'updatedAt',
  'deviceId',
]);

function generateId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

export function localDateKey(now = Date.now()) {
  const date = new Date(now);
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createDefaultState(deviceId = generateId()) {
  const safeDeviceId = typeof deviceId === 'string' && deviceId.trim().length > 0
    ? deviceId.trim()
    : generateId();
  return {
    schemaVersion: 1,
    config: {
      level: 'medium',
      ollamaEnabled: false,
      ollamaModel: DEFAULT_OLLAMA_MODEL,
      updatedAt: 0,
      deviceId: safeDeviceId,
    },
    statsBySource: {
      web: {},
      antigravity: {},
    },
    seenEventIds: [],
    emergencyPasses: [],
    hintSessions: {},
  };
}

export function sanitizeConfigPatch(patch) {
  const clean = {};
  if (!isPlainObject(patch)) {
    return clean;
  }

  for (const key of ALLOWED_CONFIG_KEYS) {
    if (!Object.hasOwn(patch, key)) {
      continue;
    }
    const value = patch[key];
    if (key === 'level') {
      if (typeof value === 'string' && TIERS.includes(value)) {
        clean.level = value;
      }
    } else if (key === 'ollamaEnabled') {
      if (typeof value === 'boolean') {
        clean.ollamaEnabled = value;
      }
    } else if (key === 'ollamaModel') {
      if (typeof value === 'string' && value.trim().length > 0) {
        clean.ollamaModel = value.trim();
      }
    } else if (key === 'updatedAt') {
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        clean.updatedAt = value;
      }
    } else if (key === 'deviceId') {
      if (typeof value === 'string' && value.trim().length > 0) {
        clean.deviceId = value.trim();
      }
    }
  }

  return clean;
}

function normalizeConfig(config) {
  const base = createDefaultState().config;
  const sanitized = sanitizeConfigPatch(config);
  return {
    level: sanitized.level ?? base.level,
    ollamaEnabled: sanitized.ollamaEnabled ?? base.ollamaEnabled,
    ollamaModel: sanitized.ollamaModel ?? base.ollamaModel,
    updatedAt: sanitized.updatedAt ?? base.updatedAt,
    deviceId: sanitized.deviceId ?? '',
  };
}

/**
 * Deterministic Last-Write-Wins merge for config objects.
 * Note: clients may experience ±1000ms clock skew, but exact monotonic
 * `updatedAt` with lexicographic `deviceId` tie-breaking guarantees convergence.
 */
export function mergeConfig(localConfig, remoteConfig) {
  const local = normalizeConfig(localConfig);
  const remote = normalizeConfig(remoteConfig);

  if (remote.updatedAt > local.updatedAt) {
    return remote;
  }
  if (remote.updatedAt < local.updatedAt) {
    return local;
  }
  // Equal timestamps break ties deterministically by lexicographic deviceId.
  if (remote.deviceId > local.deviceId) {
    return remote;
  }
  return local;
}

export function recordStatEvent(state, { source, eventType, dateKey = localDateKey(), eventId } = {}) {
  if (!isPlainObject(state)) {
    return false;
  }
  if (!isSafeKey(source) || !SOURCES.includes(source)) {
    return false;
  }
  if (!isSafeKey(eventType) || !EVENT_TYPES.includes(eventType)) {
    return false;
  }
  if (!isSafeKey(dateKey) || !DATE_KEY_RE.test(dateKey)) {
    return false;
  }

  if (!isPlainObject(state.statsBySource)) {
    state.statsBySource = { web: {}, antigravity: {} };
  }
  if (!Object.hasOwn(state.statsBySource, source) || !isPlainObject(state.statsBySource[source])) {
    state.statsBySource[source] = {};
  }
  if (!Array.isArray(state.seenEventIds)) {
    state.seenEventIds = [];
  }

  const hasEventId = eventId !== undefined && eventId !== null;
  if (hasEventId) {
    if (typeof eventId !== 'string' || eventId.length === 0) {
      return false;
    }
    if (state.seenEventIds.includes(eventId)) {
      return false;
    }
    state.seenEventIds.push(eventId);
    if (state.seenEventIds.length > MAX_SEEN_EVENT_IDS) {
      state.seenEventIds.splice(0, state.seenEventIds.length - MAX_SEEN_EVENT_IDS);
    }
  }

  const sourceStats = state.statsBySource[source];
  if (!Object.hasOwn(sourceStats, dateKey) || !isPlainObject(sourceStats[dateKey])) {
    sourceStats[dateKey] = {};
  }
  const dayBucket = sourceStats[dateKey];
  const prev = Object.hasOwn(dayBucket, eventType) && typeof dayBucket[eventType] === 'number'
    ? dayBucket[eventType]
    : 0;
  dayBucket[eventType] = prev + 1;

  return true;
}

function pruneExpiredPasses(state, now) {
  if (!Array.isArray(state.emergencyPasses)) {
    state.emergencyPasses = [];
    return;
  }
  state.emergencyPasses = state.emergencyPasses.filter(
    (pass) => isPlainObject(pass) && typeof pass.expiresAt === 'number' && pass.expiresAt > now,
  );
}

export function issueEmergencyPass(state, { scope = 'global', ttlSec = 300, now = Date.now() } = {}) {
  if (!isPlainObject(state)) {
    throw new TypeError('state must be an object');
  }
  pruneExpiredPasses(state, now);

  const normalizedScope = typeof scope === 'string' && scope.trim().length > 0 ? scope.trim() : 'global';
  const safeTtlSec = typeof ttlSec === 'number' && Number.isFinite(ttlSec) && ttlSec > 0 ? ttlSec : 300;
  const pass = {
    id: generateId(),
    scope: normalizedScope,
    issuedAt: now,
    expiresAt: now + safeTtlSec * 1000,
  };
  state.emergencyPasses.push(pass);
  return { ...pass };
}

export function consumeEmergencyPass(state, { conversationId = 'global', now = Date.now() } = {}) {
  if (!isPlainObject(state)) {
    return false;
  }
  pruneExpiredPasses(state, now);

  const targetScope = typeof conversationId === 'string' && conversationId.trim().length > 0
    ? conversationId.trim()
    : 'global';

  // Prefer exact conversation-scoped pass over global pass.
  let matchIndex = state.emergencyPasses.findIndex((pass) => pass.scope === targetScope);
  if (matchIndex === -1 && targetScope !== 'global') {
    matchIndex = state.emergencyPasses.findIndex((pass) => pass.scope === 'global');
  }
  if (matchIndex === -1) {
    return false;
  }

  state.emergencyPasses.splice(matchIndex, 1);
  return true;
}

export function startHintSession(state, sessionKey, now = Date.now()) {
  if (!isPlainObject(state) || !isSafeKey(sessionKey)) {
    return null;
  }
  if (!isPlainObject(state.hintSessions)) {
    state.hintSessions = {};
  }

  const existing = getActiveHintSession(state, sessionKey, now);
  const next = existing
    ? { startedAt: existing.startedAt, lastActiveAt: now, turns: existing.turns + 1 }
    : { startedAt: now, lastActiveAt: now, turns: 1 };

  state.hintSessions[sessionKey] = next;
  return { ...next };
}

export function getActiveHintSession(state, sessionKey, now = Date.now()) {
  if (!isPlainObject(state) || !isSafeKey(sessionKey) || !isPlainObject(state.hintSessions)) {
    return null;
  }
  if (!Object.hasOwn(state.hintSessions, sessionKey)) {
    return null;
  }

  const session = state.hintSessions[sessionKey];
  if (
    !isPlainObject(session)
    || typeof session.lastActiveAt !== 'number'
    || !Number.isFinite(session.lastActiveAt)
  ) {
    delete state.hintSessions[sessionKey];
    return null;
  }
  if (now - session.lastActiveAt >= HINT_SESSION_IDLE_TTL_MS) {
    delete state.hintSessions[sessionKey];
    return null;
  }

  return {
    startedAt: typeof session.startedAt === 'number' ? session.startedAt : session.lastActiveAt,
    lastActiveAt: session.lastActiveAt,
    turns: typeof session.turns === 'number' && session.turns > 0 ? session.turns : 1,
  };
}

export function clearHintSession(state, sessionKey) {
  if (!isPlainObject(state) || !isSafeKey(sessionKey) || !isPlainObject(state.hintSessions)) {
    return;
  }
  if (Object.hasOwn(state.hintSessions, sessionKey)) {
    delete state.hintSessions[sessionKey];
  }
}
