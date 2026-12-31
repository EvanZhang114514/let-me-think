import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {
  isAllowedOrigin,
  isAllowedHost,
  createBridgeServer,
  startBridgeServer,
} from '../packages/bridge/server.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createDefaultState,
  issueEmergencyPass,
  startHintSession,
} from '../packages/core/state-core.mjs';
import { saveState, loadState } from '../packages/core/state-node.mjs';

function makeTempStatePath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-bridge-test-'));
  return {
    dir,
    statePath: path.join(dir, 'state.json'),
  };
}

function rawHttpRequest({ port, method = 'GET', reqPath = '/', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (body) {
      req.write(body);
    }
    req.end();
  });
}

test('isAllowedOrigin permits no-origin and chrome-extension://, blocks http/https and Origin "null"', async () => {
  assert.equal(isAllowedOrigin(undefined), true);
  assert.equal(isAllowedOrigin(''), true);
  assert.equal(isAllowedOrigin('chrome-extension://abcdefghijklmnopabcdefghijklmnop'), true);
  assert.equal(isAllowedOrigin('chrome-extension://test-ext-id'), true);

  assert.equal(isAllowedOrigin('null'), false);
  assert.equal(isAllowedOrigin('http://127.0.0.1:47831'), false);
  assert.equal(isAllowedOrigin('http://localhost:3000'), false);
  assert.equal(isAllowedOrigin('https://evil.example'), false);
  assert.equal(isAllowedOrigin('chrome-extension://'), false);
  assert.equal(isAllowedOrigin('chrome-extension://abc/path'), false);
  assert.equal(isAllowedOrigin('file://'), false);

  const { dir, statePath } = makeTempStatePath();
  const { server, port, url } = await startBridgeServer({ port: 0, statePath });
  try {
    const nullOriginRes = await fetch(`${url}/health`, {
      headers: { Origin: 'null' },
    });
    assert.equal(nullOriginRes.status, 403);
    assert.equal(nullOriginRes.headers.get('vary'), 'Origin');
    assert.equal(nullOriginRes.headers.get('access-control-allow-origin'), null);

    const webOriginRes = await fetch(`${url}/health`, {
      headers: { Origin: 'https://chatgpt.com' },
    });
    assert.equal(webOriginRes.status, 403);
    assert.equal(webOriginRes.headers.get('vary'), 'Origin');

    const extOrigin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
    const preflightRes = await fetch(`${url}/state`, {
      method: 'OPTIONS',
      headers: { Origin: extOrigin },
    });
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('vary'), 'Origin');
    assert.equal(preflightRes.headers.get('access-control-allow-origin'), extOrigin);

    const nonExtPreflight = await fetch(`${url}/state`, {
      method: 'OPTIONS',
    });
    assert.ok(nonExtPreflight.status === 403 || nonExtPreflight.status === 405);
    assert.equal(nonExtPreflight.headers.get('vary'), 'Origin');

    const extGetRes = await fetch(`${url}/health`, {
      headers: { Origin: extOrigin },
    });
    assert.equal(extGetRes.status, 200);
    assert.equal(extGetRes.headers.get('access-control-allow-origin'), extOrigin);
    assert.equal(extGetRes.headers.get('vary'), 'Origin');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isAllowedHost rejects mismatched Host header (DNS rebinding guard)', async () => {
  assert.equal(isAllowedHost('127.0.0.1:47831', 47831), true);
  assert.equal(isAllowedHost('localhost:47831', 47831), true);
  assert.equal(isAllowedHost('LOCALHOST:47831', 47831), true);

  assert.equal(isAllowedHost('evil.example:47831', 47831), false);
  assert.equal(isAllowedHost('127.0.0.1:9999', 47831), false);
  assert.equal(isAllowedHost('127.0.0.1', 47831), false);
  assert.equal(isAllowedHost('', 47831), false);
  assert.equal(isAllowedHost(undefined, 47831), false);

  const { dir, statePath } = makeTempStatePath();
  const { server, port } = await startBridgeServer({ port: 0, statePath });
  try {
    const spoofed = await rawHttpRequest({
      port,
      reqPath: '/health',
      headers: { Host: `attacker.test:${port}` },
    });
    assert.equal(spoofed.status, 403);
    assert.equal(spoofed.headers.vary, 'Origin');

    const localhostReq = await rawHttpRequest({
      port,
      reqPath: '/health',
      headers: { Host: `localhost:${port}` },
    });
    assert.equal(localhostReq.status, 200);
    assert.equal(localhostReq.headers.vary, 'Origin');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GET /health and GET /state set Vary: Origin and omit emergencyPasses and hintSessions', async () => {
  const { dir, statePath } = makeTempStatePath();
  const seeded = createDefaultState('bridge-dev-1');
  issueEmergencyPass(seeded, { scope: 'conv-secret', now: 1_700_000_000_000 });
  startHintSession(seeded, 'conv-secret', 1_700_000_000_000);
  saveState(seeded, statePath);

  const { server, url } = await startBridgeServer({ port: 0, statePath });
  try {
    const healthRes = await fetch(`${url}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('vary'), 'Origin');
    assert.deepEqual(await healthRes.json(), {
      ok: true,
      service: 'let-me-think-bridge',
      version: '0.1.0',
    });

    const stateRes = await fetch(`${url}/state`);
    assert.equal(stateRes.status, 200);
    assert.equal(stateRes.headers.get('vary'), 'Origin');
    const body = await stateRes.json();
    assert.deepEqual(Object.keys(body).sort(), ['config', 'statsBySource']);
    assert.equal(Object.hasOwn(body, 'emergencyPasses'), false);
    assert.equal(Object.hasOwn(body, 'hintSessions'), false);
    assert.equal(Object.hasOwn(body, 'seenEventIds'), false);
    assert.equal(body.config.deviceId, 'bridge-dev-1');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /state whitelists fields, ignores __proto__/unknown keys, and applies LWW + deviceId tiebreak', async () => {
  const { dir, statePath } = makeTempStatePath();
  const { server, url } = await startBridgeServer({ port: 0, statePath });
  try {
    const maliciousRaw =
      '{"config":{"level":"high","ollamaEnabled":true,"ollamaModel":"qwen3.5:9b","updatedAt":1000,"deviceId":"dev-b","extra":"bad","__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2}}}';

    const res1 = await fetch(`${url}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: maliciousRaw,
    });
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('vary'), 'Origin');
    const body1 = await res1.json();
    assert.equal(body1.config.level, 'high');
    assert.equal(body1.config.ollamaEnabled, true);
    assert.equal(body1.config.updatedAt, 1000);
    assert.equal(body1.config.deviceId, 'dev-b');
    assert.equal(Object.hasOwn(body1.config, 'extra'), false);
    assert.equal(({}).polluted, undefined);

    // Older timestamp loses
    const resOlder = await fetch(`${url}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        config: { level: 'low', ollamaEnabled: false, ollamaModel: 'qwen3.5:9b', updatedAt: 500, deviceId: 'dev-z' },
      }),
    });
    assert.equal(resOlder.status, 200);
    const bodyOlder = await resOlder.json();
    assert.equal(bodyOlder.config.level, 'high');
    assert.equal(bodyOlder.config.deviceId, 'dev-b');

    // Equal timestamp with smaller deviceId loses
    const resTieLose = await fetch(`${url}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        config: { level: 'low', ollamaEnabled: false, ollamaModel: 'qwen3.5:9b', updatedAt: 1000, deviceId: 'dev-a' },
      }),
    });
    assert.equal(resTieLose.status, 200);
    const bodyTieLose = await resTieLose.json();
    assert.equal(bodyTieLose.config.level, 'high');
    assert.equal(bodyTieLose.config.deviceId, 'dev-b');

    // Equal timestamp with larger deviceId wins
    const resTieWin = await fetch(`${url}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        config: { level: 'low', ollamaEnabled: false, ollamaModel: 'qwen3.5:9b', updatedAt: 1000, deviceId: 'dev-c' },
      }),
    });
    assert.equal(resTieWin.status, 200);
    const bodyTieWin = await resTieWin.json();
    assert.equal(bodyTieWin.config.level, 'low');
    assert.equal(bodyTieWin.config.deviceId, 'dev-c');

    // Invalid JSON -> 400
    const badJson = await fetch(`${url}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-valid',
    });
    assert.equal(badJson.status, 400);

    // Oversized body (>256KB) -> 413
    const oversized = await fetch(`${url}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { level: 'low', pad: 'x'.repeat(270 * 1024) } }),
    });
    assert.equal(oversized.status, 413);

    // Chunked oversized body (without Content-Length) -> 413
    const port = Number(new URL(url).port);
    const chunkedOversized = await rawHttpRequest({
      port,
      method: 'POST',
      reqPath: '/state',
      headers: {
        Host: `127.0.0.1:${port}`,
        'Content-Type': 'application/json',
        'Transfer-Encoding': 'chunked',
      },
      body: JSON.stringify({ config: { level: 'low', pad: 'z'.repeat(270 * 1024) } }),
    });
    assert.equal(chunkedOversized.status, 413);

    // Partial patch without updatedAt updates config cleanly
    const partialRes = await fetch(`${url}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { level: 'high' } }),
    });
    assert.equal(partialRes.status, 200);
    const partialBody = await partialRes.json();
    assert.equal(partialBody.config.level, 'high');
    assert.equal(partialBody.config.deviceId, 'dev-c');

    // Unknown route -> 404 and unsupported method -> 405, both with Vary: Origin
    const notFound = await fetch(`${url}/does-not-exist`);
    assert.equal(notFound.status, 404);
    assert.equal(notFound.headers.get('vary'), 'Origin');

    const methodNotAllowed = await fetch(`${url}/health`, { method: 'POST' });
    assert.equal(methodNotAllowed.status, 405);
    assert.equal(methodNotAllowed.headers.get('vary'), 'Origin');

    // Non-loopback host rejected by startBridgeServer
    await assert.rejects(
      () => startBridgeServer({ host: '0.0.0.0', port: 0, statePath }),
      /loopback/i,
    );

    // IPv6 loopback '::1' is rejected to stay aligned with isAllowedHost
    await assert.rejects(
      async () => {
        const unexpected = await startBridgeServer({ host: '::1', port: 0, statePath });
        await new Promise((resolve) => unexpected.server.close(resolve));
      },
      /loopback/i,
    );

    // Empty/whitespace --port values must be rejected instead of coercing to 0
    const serverScript = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../packages/bridge/server.mjs');
    for (const args of [['--port', ''], ['--port', '   '], ['--port='], ['--port=   ']]) {
      const proc = spawnSync(process.execPath, [serverScript, ...args], {
        encoding: 'utf8',
        timeout: 2000,
      });
      assert.notEqual(proc.status, 0, `Expected non-zero exit for ${JSON.stringify(args)}`);
      assert.match(proc.stderr, /Invalid --port/i);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /events batches events with eventId dedup and rejects prototype-pollution dateKey/eventType', async () => {
  const { dir, statePath } = makeTempStatePath();
  const { server, url } = await startBridgeServer({ port: 0, statePath });
  try {
    const rawBatch = JSON.stringify({
      events: [
        { source: 'web', eventType: 'hinted', dateKey: '2026-12-31', eventId: 'evt-1' },
        { source: 'web', eventType: 'hinted', dateKey: '2026-12-31', eventId: 'evt-1' },
        { source: 'antigravity', eventType: 'blocked', dateKey: '2026-12-31', eventId: 'evt-2' },
        { source: 'web', eventType: 'hinted', dateKey: '__proto__', eventId: 'evt-bad-1' },
        { source: 'web', eventType: 'constructor', dateKey: '2026-12-31', eventId: 'evt-bad-2' },
        { source: 'prototype', eventType: 'hinted', dateKey: '2026-12-31', eventId: 'evt-bad-3' },
      ],
    });
    // Also include an event with an own __proto__ property parsed via JSON
    const injectedRaw = rawBatch.slice(0, -2) + ',{"source":"web","eventType":"hinted","dateKey":"2026-12-31","__proto__":{"polluted":true}}]}';

    const res = await fetch(`${url}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: injectedRaw,
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('vary'), 'Origin');
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.accepted, 2);
    assert.equal(body.deduped, 1);
    assert.equal(body.rejected, 4);
    assert.equal(body.statsBySource.web['2026-12-31'].hinted, 1);
    assert.equal(body.statsBySource.antigravity['2026-12-31'].blocked, 1);
    assert.equal(({}).polluted, undefined);

    // Persisted dedup across requests
    const resRepeat = await fetch(`${url}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        events: [{ source: 'antigravity', eventType: 'blocked', dateKey: '2026-12-31', eventId: 'evt-2' }],
      }),
    });
    assert.equal(resRepeat.status, 200);
    const bodyRepeat = await resRepeat.json();
    assert.equal(bodyRepeat.accepted, 0);
    assert.equal(bodyRepeat.deduped, 1);
    assert.equal(bodyRepeat.rejected, 0);

    // POST /event single-object alias
    const singleRes = await fetch(`${url}/event`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'web', eventType: 'prompted', dateKey: '2026-12-31', eventId: 'evt-single-1' }),
    });
    assert.equal(singleRes.status, 200);
    const singleBody = await singleRes.json();
    assert.equal(singleBody.accepted, 1);
    assert.equal(singleBody.statsBySource.web['2026-12-31'].prompted, 1);

    const saved = loadState(statePath);
    assert.equal(saved.statsBySource.web['2026-12-31'].prompted, 1);

    // Invalid JSON -> 400
    const badJson = await fetch(`${url}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    });
    assert.equal(badJson.status, 400);

    // Oversized body (>256KB) -> 413
    const oversized = await fetch(`${url}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ events: [{ source: 'web', eventType: 'hinted', extra: 'y'.repeat(270 * 1024) }] }),
    });
    assert.equal(oversized.status, 413);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /classify runs Stage 1 and proxies optional Ollama via mock fetchImpl', async () => {
  const { dir, statePath } = makeTempStatePath();
  let ollamaCalls = 0;
  const mockFetch = async () => {
    ollamaCalls += 1;
    return {
      ok: true,
      async json() {
        return {
          response: JSON.stringify({ intent: 'STUDY_SOLVE', confidence: 0.87 }),
        };
      },
    };
  };

  const server = createBridgeServer({ statePath, port: 0, fetchImpl: mockFetch });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}`;

  try {
    // Stage 1 only when ollamaEnabled is false
    const res1 = await fetch(`${url}/classify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '帮我看看', hasImageAttachment: false, activeHintSession: false }),
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.intent, 'ALLOW_NON_STUDY');
    assert.equal(body1.stage, 'rules');
    assert.equal(ollamaCalls, 0);

    // Enable Ollama in bridge config
    const enableRes = await fetch(`${url}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        config: {
          level: 'medium',
          ollamaEnabled: true,
          ollamaModel: 'qwen3.5:9b',
          updatedAt: 2000,
          deviceId: 'test-dev',
        },
      }),
    });
    assert.equal(enableRes.status, 200);

    // Ambiguous input (0.5 confidence) triggers mock Ollama
    const res2 = await fetch(`${url}/classify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '帮我看看', hasImageAttachment: false, activeHintSession: false }),
    });
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.intent, 'STUDY_SOLVE');
    assert.equal(body2.stage, 'ollama');
    assert.equal(body2.confidence, 0.87);
    assert.equal(ollamaCalls, 1);

    // Clear high-confidence study prompt stays in rules without calling Ollama
    const res3 = await fetch(`${url}/classify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '求这个矩阵的特征值和特征向量', hasImageAttachment: false, activeHintSession: false }),
    });
    assert.equal(res3.status, 200);
    const body3 = await res3.json();
    assert.equal(body3.intent, 'STUDY_SOLVE');
    assert.equal(body3.stage, 'rules');
    assert.equal(ollamaCalls, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
