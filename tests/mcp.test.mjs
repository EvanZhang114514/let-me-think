import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { GENTLE_NUDGE_COPY } from '../packages/core/copy.mjs';
import {
  createDefaultState,
  recordStatEvent,
} from '../packages/core/state-core.mjs';
import { loadState, saveState } from '../packages/core/state-node.mjs';
import { handleJsonRpcRequest } from '../packages/antigravity-plugin/scripts/mcp_server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const mcpScriptPath = path.join(repoRoot, 'packages', 'antigravity-plugin', 'scripts', 'mcp_server.mjs');

function makeTempState(level = 'medium') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-mcp-test-'));
  const statePath = path.join(dir, 'state.json');
  const state = createDefaultState('mcp-test-device');
  state.config.level = level;
  saveState(state, statePath);
  return { dir, statePath };
}

function parseToolPayload(response) {
  assert.equal(response.jsonrpc, '2.0');
  assert.equal(response.error, undefined);
  assert.equal(Array.isArray(response.result?.content), true);
  assert.equal(response.result.content[0].type, 'text');
  return JSON.parse(response.result.content[0].text);
}

test('initialize handshake returns protocolVersion, capabilities, and serverInfo', () => {
  const res = handleJsonRpcRequest({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' },
    },
  });

  assert.equal(res.jsonrpc, '2.0');
  assert.equal(res.id, 1);
  assert.equal(res.result.protocolVersion, '2024-11-05');
  assert.deepEqual(res.result.capabilities, { tools: {} });
  assert.deepEqual(res.result.serverInfo, { name: 'let-me-think', version: '0.1.0' });
});

test('notifications/initialized returns null silently', () => {
  const res = handleJsonRpcRequest({
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  });
  assert.equal(res, null);
});

test('tools/list exposes all 4 let_me_think_* tools', () => {
  const res = handleJsonRpcRequest({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
  });

  assert.equal(res.jsonrpc, '2.0');
  assert.equal(res.id, 2);
  const names = res.result.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, [
    'let_me_think_emergency_pass',
    'let_me_think_set_level',
    'let_me_think_stats',
    'let_me_think_status',
  ]);
  for (const tool of res.result.tools) {
    assert.equal(typeof tool.description, 'string');
    assert.equal(tool.description.length > 0, true);
    assert.equal(tool.inputSchema?.type, 'object');
  }
});

test('let_me_think_set_level from high to medium without confirmed returns GENTLE_NUDGE_COPY and keeps high', () => {
  const { dir, statePath } = makeTempState('high');
  try {
    const res = handleJsonRpcRequest(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'let_me_think_set_level',
          arguments: { level: 'medium' },
        },
      },
      { statePath },
    );

    const payload = parseToolPayload(res);
    assert.equal(payload.needsConfirmation, true);
    assert.equal(payload.message.includes(GENTLE_NUDGE_COPY), true);
    assert.equal(payload.currentLevel, 'high');
    assert.equal(payload.requestedLevel, 'medium');
    assert.equal(loadState(statePath).config.level, 'high');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('let_me_think_set_level from high to medium with confirmed true updates tier', () => {
  const { dir, statePath } = makeTempState('high');
  try {
    const res = handleJsonRpcRequest(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'let_me_think_set_level',
          arguments: { level: 'medium', confirmed: true },
        },
      },
      { statePath },
    );

    const payload = parseToolPayload(res);
    assert.equal(payload.updated, true);
    assert.equal(payload.level, 'medium');
    assert.equal(loadState(statePath).config.level, 'medium');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('let_me_think_set_level from medium to high applies immediately without confirmation', () => {
  const { dir, statePath } = makeTempState('medium');
  try {
    const res = handleJsonRpcRequest(
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'let_me_think_set_level',
          arguments: { level: 'high' },
        },
      },
      { statePath },
    );

    const payload = parseToolPayload(res);
    assert.equal(payload.updated, true);
    assert.equal(payload.level, 'high');
    assert.equal(loadState(statePath).config.level, 'high');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('let_me_think_emergency_pass requires confirmed true, then issues 300s scoped token', () => {
  const { dir, statePath } = makeTempState('high');
  try {
    const unconfirmed = handleJsonRpcRequest(
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: {
          name: 'let_me_think_emergency_pass',
          arguments: { conversationId: 'conv-42' },
        },
      },
      { statePath },
    );
    const unconfirmedPayload = parseToolPayload(unconfirmed);
    assert.equal(unconfirmedPayload.needsConfirmation, true);
    assert.equal(unconfirmedPayload.message.includes(GENTLE_NUDGE_COPY), true);
    assert.equal(loadState(statePath).emergencyPasses.length, 0);

    const confirmed = handleJsonRpcRequest(
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'let_me_think_emergency_pass',
          arguments: { conversationId: 'conv-42', confirmed: true },
        },
      },
      { statePath },
    );
    const confirmedPayload = parseToolPayload(confirmed);
    assert.equal(confirmedPayload.issued, true);
    assert.equal(confirmedPayload.scope, 'conv-42');
    assert.equal(confirmedPayload.ttlSec, 300);

    const saved = loadState(statePath);
    assert.equal(saved.emergencyPasses.length, 1);
    assert.equal(saved.emergencyPasses[0].scope, 'conv-42');
    assert.equal(saved.emergencyPasses[0].expiresAt - saved.emergencyPasses[0].issuedAt, 300_000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('let_me_think_status and let_me_think_stats return merged totals', () => {
  const { dir, statePath } = makeTempState('medium');
  try {
    const state = loadState(statePath);
    recordStatEvent(state, { source: 'web', eventType: 'blocked', dateKey: '2026-12-31', eventId: 'e1' });
    recordStatEvent(state, { source: 'web', eventType: 'hinted', dateKey: '2026-12-31', eventId: 'e2' });
    recordStatEvent(state, { source: 'antigravity', eventType: 'blocked', dateKey: '2026-12-31', eventId: 'e3' });
    recordStatEvent(state, { source: 'antigravity', eventType: 'mixedIsolated', dateKey: '2026-12-31', eventId: 'e4' });
    saveState(state, statePath);

    const statusRes = handleJsonRpcRequest(
      {
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: { name: 'let_me_think_status', arguments: {} },
      },
      { statePath },
    );
    const status = parseToolPayload(statusRes);
    assert.equal(status.level, 'medium');
    assert.equal(status.ollamaEnabled, false);
    assert.equal(status.activeEmergencyPasses, 0);
    assert.equal(status.totals.blocked, 2);
    assert.equal(status.totals.hinted, 1);
    assert.equal(status.totals.mixedIsolated, 1);

    const statsRes = handleJsonRpcRequest(
      {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: { name: 'let_me_think_stats', arguments: {} },
      },
      { statePath },
    );
    const stats = parseToolPayload(statsRes);
    assert.equal(stats.totals.blocked, 2);
    assert.equal(stats.totals.hinted, 1);
    assert.equal(stats.totals.mixedIsolated, 1);
    assert.equal(stats.bySource.web.blocked, 1);
    assert.equal(stats.bySource.antigravity.blocked, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stdio server responds to initialize, stays silent on notifications/initialized, and lists tools', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lmt-mcp-home-'));
  try {
    const input = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    ].join('\n') + '\n';

    const res = spawnSync(process.execPath, [mcpScriptPath], {
      input,
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome },
    });

    assert.equal(res.status, 0);
    const lines = res.stdout.trim().split('\n').filter(Boolean);
    assert.equal(lines.length, 2, 'notifications/initialized must emit no stdout line');

    const initMsg = JSON.parse(lines[0]);
    const listMsg = JSON.parse(lines[1]);
    assert.equal(initMsg.id, 1);
    assert.equal(initMsg.result.protocolVersion, '2024-11-05');
    assert.equal(listMsg.id, 2);
    assert.equal(listMsg.result.tools.length, 4);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});
