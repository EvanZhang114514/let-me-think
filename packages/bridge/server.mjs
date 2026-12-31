import http from 'node:http';
import { pathToFileURL } from 'node:url';

import { classifyWithOllamaFallback } from '../core/classifier.mjs';
import {
  EVENT_TYPES,
  SOURCES,
  mergeConfig,
  recordStatEvent,
  sanitizeConfigPatch,
} from '../core/state-core.mjs';
import { defaultStatePath, loadState, saveState } from '../core/state-node.mjs';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 47831;
export const MAX_BODY_BYTES = 256 * 1024;
export const SERVICE_NAME = 'let-me-think-bridge';
export const SERVICE_VERSION = '0.1.0';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/[a-zA-Z0-9._-]+$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasForbiddenOwnKeys(obj) {
  for (const key of FORBIDDEN_KEYS) {
    if (Object.hasOwn(obj, key)) {
      return true;
    }
  }
  return false;
}

export function isAllowedOrigin(origin) {
  if (origin === undefined || origin === '') {
    return true;
  }
  if (typeof origin !== 'string') {
    return false;
  }
  if (origin === 'null') {
    return false;
  }
  return EXTENSION_ORIGIN_RE.test(origin);
}

export function isAllowedHost(host, port = DEFAULT_PORT) {
  if (typeof host !== 'string' || host.length === 0) {
    return false;
  }
  const expectedPort = Number(port);
  if (!Number.isInteger(expectedPort) || expectedPort <= 0 || expectedPort > 65535) {
    return false;
  }
  const normalized = host.toLowerCase();
  return normalized === `127.0.0.1:${expectedPort}` || normalized === `localhost:${expectedPort}`;
}

function corsHeadersFor(origin) {
  if (typeof origin === 'string' && EXTENSION_ORIGIN_RE.test(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
  }
  return {};
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Vary': 'Origin',
    ...extraHeaders,
  });
  res.end(body);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader !== undefined) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        req.resume();
        reject(new HttpError(413, 'Payload too large'));
        return;
      }
    }

    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    let tooLarge = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        if (totalBytes > maxBytes * 4) {
          req.destroy();
          fail(new HttpError(413, 'Payload too large'));
        }
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      if (tooLarge) {
        fail(new HttpError(413, 'Payload too large'));
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        fail(new HttpError(400, 'Invalid JSON'));
        return;
      }
      if (!isPlainObject(parsed)) {
        fail(new HttpError(400, 'Request body must be a JSON object'));
        return;
      }
      settled = true;
      resolve(parsed);
    });

    req.on('error', (err) => {
      fail(new HttpError(400, err?.message || 'Request stream error'));
    });
  });
}

function isValidEventPayload(event) {
  if (!isPlainObject(event) || hasForbiddenOwnKeys(event)) {
    return false;
  }
  if (typeof event.source !== 'string' || FORBIDDEN_KEYS.has(event.source) || !SOURCES.includes(event.source)) {
    return false;
  }
  if (
    typeof event.eventType !== 'string'
    || FORBIDDEN_KEYS.has(event.eventType)
    || !EVENT_TYPES.includes(event.eventType)
  ) {
    return false;
  }
  if (
    event.dateKey !== undefined
    && (typeof event.dateKey !== 'string' || FORBIDDEN_KEYS.has(event.dateKey) || !DATE_KEY_RE.test(event.dateKey))
  ) {
    return false;
  }
  if (
    event.eventId !== undefined
    && event.eventId !== null
    && (typeof event.eventId !== 'string' || event.eventId.length === 0)
  ) {
    return false;
  }
  return true;
}

function handleEventsBatch(state, events) {
  let accepted = 0;
  let deduped = 0;
  let rejected = 0;

  for (const ev of events) {
    if (!isValidEventPayload(ev)) {
      rejected += 1;
      continue;
    }
    if (typeof ev.eventId === 'string' && Array.isArray(state.seenEventIds) && state.seenEventIds.includes(ev.eventId)) {
      deduped += 1;
      continue;
    }
    const recorded = recordStatEvent(state, {
      source: ev.source,
      eventType: ev.eventType,
      dateKey: ev.dateKey,
      eventId: ev.eventId,
    });
    if (recorded) {
      accepted += 1;
    } else {
      rejected += 1;
    }
  }

  return { accepted, deduped, rejected };
}

export function createBridgeServer({
  statePath = defaultStatePath(),
  port = DEFAULT_PORT,
  fetchImpl = globalThis.fetch,
} = {}) {
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const addr = server.address();
    const effectivePort = typeof addr === 'object' && addr !== null && addr.port ? addr.port : port;

    if (!isAllowedHost(req.headers.host, effectivePort)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden host' });
      return;
    }

    if (!isAllowedOrigin(origin)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
      return;
    }

    const corsHeaders = corsHeadersFor(origin);

    if (req.method === 'OPTIONS') {
      if (typeof origin === 'string' && EXTENSION_ORIGIN_RE.test(origin)) {
        res.writeHead(204, {
          'Vary': 'Origin',
          'Access-Control-Max-Age': '600',
          ...corsHeaders,
        });
        res.end();
        return;
      }
      sendJson(res, 403, { ok: false, error: 'Preflight requires an allowed extension origin' });
      return;
    }

    let pathname = '/';
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${effectivePort}`);
      pathname = url.pathname;
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid URL' }, corsHeaders);
      return;
    }

    try {
      if (req.method === 'GET' && pathname === '/health') {
        sendJson(
          res,
          200,
          { ok: true, service: SERVICE_NAME, version: SERVICE_VERSION },
          corsHeaders,
        );
        return;
      }

      if (req.method === 'GET' && pathname === '/state') {
        const state = loadState(statePath);
        sendJson(
          res,
          200,
          { config: state.config, statsBySource: state.statsBySource },
          corsHeaders,
        );
        return;
      }

      if (req.method === 'POST' && pathname === '/state') {
        const body = await readJsonBody(req);
        if (!isPlainObject(body.config)) {
          sendJson(res, 400, { ok: false, error: 'Missing config object' }, corsHeaders);
          return;
        }
        const patch = sanitizeConfigPatch(body.config);
        const state = loadState(statePath);
        if (Object.keys(patch).length > 0) {
          const candidate = {
            ...state.config,
            ...patch,
          };
          if (!Object.hasOwn(patch, 'updatedAt')) {
            candidate.updatedAt = Math.max(Date.now(), (state.config.updatedAt ?? 0) + 1);
          }
          state.config = mergeConfig(state.config, candidate);
          saveState(state, statePath);
        }
        sendJson(
          res,
          200,
          { config: state.config, statsBySource: state.statsBySource },
          corsHeaders,
        );
        return;
      }

      if (req.method === 'POST' && (pathname === '/events' || pathname === '/event')) {
        const body = await readJsonBody(req);
        let events;
        if (pathname === '/events') {
          if (!Array.isArray(body.events)) {
            sendJson(res, 400, { ok: false, error: 'Expected events array' }, corsHeaders);
            return;
          }
          events = body.events;
        } else {
          const singleEvent = !Object.hasOwn(body, 'source') && isPlainObject(body.event)
            ? body.event
            : body;
          events = [singleEvent];
        }

        const state = loadState(statePath);
        const { accepted, deduped, rejected } = handleEventsBatch(state, events);
        if (accepted > 0) {
          saveState(state, statePath);
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            accepted,
            deduped,
            rejected,
            statsBySource: state.statsBySource,
          },
          corsHeaders,
        );
        return;
      }

      if (req.method === 'POST' && pathname === '/classify') {
        const body = await readJsonBody(req);
        if (body.text !== undefined && typeof body.text !== 'string') {
          sendJson(res, 400, { ok: false, error: 'text must be a string' }, corsHeaders);
          return;
        }
        const state = loadState(statePath);
        const result = await classifyWithOllamaFallback(
          {
            text: body.text ?? '',
            hasImageAttachment: Boolean(body.hasImageAttachment),
            activeHintSession: Boolean(body.activeHintSession),
          },
          {
            ollamaEnabled: state.config.ollamaEnabled,
            ollamaModel: state.config.ollamaModel,
            fetchImpl,
          },
        );
        sendJson(res, 200, result, corsHeaders);
        return;
      }

      if (pathname === '/health' || pathname === '/state' || pathname === '/events' || pathname === '/event' || pathname === '/classify') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' }, corsHeaders);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' }, corsHeaders);
    } catch (err) {
      if (err instanceof HttpError) {
        const extra = err.status === 413
          ? { ...corsHeaders, 'Connection': 'close' }
          : corsHeaders;
        sendJson(res, err.status, { ok: false, error: err.message }, extra);
        return;
      }
      sendJson(res, 500, { ok: false, error: 'Internal server error' }, corsHeaders);
    }
  });

  return server;
}

export function startBridgeServer({
  port = DEFAULT_PORT,
  host = DEFAULT_HOST,
  statePath = defaultStatePath(),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!LOOPBACK_HOSTS.has(host)) {
    return Promise.reject(new Error(`Bridge host must be loopback, received: ${host}`));
  }
  const server = createBridgeServer({ statePath, port, fetchImpl });

  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr !== null ? addr.port : port;
      resolve({
        server,
        port: boundPort,
        url: `http://${host}:${boundPort}`,
      });
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

function parsePortValue(raw, label = raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error(`Invalid --port value: ${label}`);
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid --port value: ${label}`);
  }
  return parsed;
}

function parseCliPort(argv) {
  let port = DEFAULT_PORT;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --port');
      }
      port = parsePortValue(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--port=')) {
      port = parsePortValue(arg.slice('--port='.length), arg);
    }
  }
  return port;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = parseCliPort(process.argv.slice(2));
  const { server, url } = await startBridgeServer({ port });
  console.log(`Let Me Think bridge listening on ${url}`);

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
