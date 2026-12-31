import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INSTALLED_CORE_DIR = path.resolve(__dirname, '..', 'core');
const REPO_CORE_DIR = path.resolve(__dirname, '..', '..', 'core');
const CORE_DIR = fs.existsSync(path.join(INSTALLED_CORE_DIR, 'state-core.mjs'))
  ? INSTALLED_CORE_DIR
  : REPO_CORE_DIR;

function coreModuleUrl(fileName) {
  return pathToFileURL(path.join(CORE_DIR, fileName)).href;
}

const [
  {
    TIERS,
    SOURCES,
    mergeConfig,
    issueEmergencyPass,
  },
  {
    loadState,
    saveState,
    defaultStatePath,
  },
  {
    GENTLE_NUDGE_COPY,
  },
] = await Promise.all([
  import(coreModuleUrl('state-core.mjs')),
  import(coreModuleUrl('state-node.mjs')),
  import(coreModuleUrl('copy.mjs')),
]);

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = Object.freeze({
  name: 'let-me-think',
  version: '0.1.0',
});
const EMERGENCY_PASS_TTL_SEC = 300;
const HINT_SESSION_IDLE_TTL_MS = 30 * 60 * 1000;

const TOOLS = Object.freeze([
  {
    name: 'let_me_think_status',
    description: 'Return current Let Me Think tier, Ollama fallback settings, active emergency pass count, and merged stats totals.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'let_me_think_set_level',
    description: 'Set the guardrail tier (off, low, medium, high). Lowering from high requires two-step confirmation with confirmed: true.',
    inputSchema: {
      type: 'object',
      properties: {
        level: {
          type: 'string',
          enum: [...TIERS],
          description: 'Target guardrail tier.',
        },
        confirmed: {
          type: 'boolean',
          description: 'Required true when lowering from high.',
        },
      },
      required: ['level'],
      additionalProperties: false,
    },
  },
  {
    name: 'let_me_think_emergency_pass',
    description: 'Issue a single-use 300s emergency pass scoped to a conversationId (or global). Requires two-step confirmation with confirmed: true.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: {
          type: 'string',
          description: 'Optional Antigravity conversation ID scope; defaults to global.',
        },
        confirmed: {
          type: 'boolean',
          description: 'Must be true after presenting the gentle nudge confirmation to the user.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'let_me_think_stats',
    description: 'Return merged guardrail statistics across web and antigravity sources.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
]);

function aggregateStats(statsBySource = {}) {
  const bySource = { web: {}, antigravity: {} };
  const totals = {};

  for (const source of SOURCES) {
    const sourceBuckets = statsBySource?.[source];
    if (!sourceBuckets || typeof sourceBuckets !== 'object' || Array.isArray(sourceBuckets)) {
      continue;
    }
    for (const dayBucket of Object.values(sourceBuckets)) {
      if (!dayBucket || typeof dayBucket !== 'object' || Array.isArray(dayBucket)) {
        continue;
      }
      for (const [eventType, count] of Object.entries(dayBucket)) {
        if (typeof count !== 'number' || !Number.isFinite(count)) {
          continue;
        }
        bySource[source][eventType] = (bySource[source][eventType] ?? 0) + count;
        totals[eventType] = (totals[eventType] ?? 0) + count;
      }
    }
  }

  return { bySource, totals };
}

function countActivePasses(state, now = Date.now()) {
  if (!Array.isArray(state?.emergencyPasses)) {
    return 0;
  }
  return state.emergencyPasses.filter(
    (pass) => pass && typeof pass === 'object' && typeof pass.expiresAt === 'number' && pass.expiresAt > now,
  ).length;
}

function countActiveHintSessions(state, now = Date.now()) {
  if (!state?.hintSessions || typeof state.hintSessions !== 'object' || Array.isArray(state.hintSessions)) {
    return 0;
  }
  return Object.values(state.hintSessions).filter(
    (session) =>
      session
      && typeof session === 'object'
      && typeof session.lastActiveAt === 'number'
      && now - session.lastActiveAt < HINT_SESSION_IDLE_TTL_MS,
  ).length;
}

function toolResult(id, payload, { isError = false } = {}) {
  const result = {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload),
      },
    ],
  };
  if (isError) {
    result.isError = true;
  }
  return {
    jsonrpc: '2.0',
    id,
    result,
  };
}

function rpcError(id, code, message) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message },
  };
}

function handleToolCall(id, params, statePath) {
  const name = params?.name;
  const args = params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
    ? params.arguments
    : {};

  const now = Date.now();

  if (name === 'let_me_think_status') {
    const state = loadState(statePath);
    const { bySource, totals } = aggregateStats(state.statsBySource);
    return toolResult(id, {
      level: state.config.level,
      ollamaEnabled: state.config.ollamaEnabled,
      ollamaModel: state.config.ollamaModel,
      activeEmergencyPasses: countActivePasses(state, now),
      activeHintSessions: countActiveHintSessions(state, now),
      bySource,
      totals,
    });
  }

  if (name === 'let_me_think_stats') {
    const state = loadState(statePath);
    const { bySource, totals } = aggregateStats(state.statsBySource);
    return toolResult(id, {
      bySource,
      totals,
      statsBySource: state.statsBySource,
    });
  }

  if (name === 'let_me_think_set_level') {
    const requestedLevel = args.level;
    if (typeof requestedLevel !== 'string' || !TIERS.includes(requestedLevel)) {
      return toolResult(
        id,
        { error: `Invalid level. Must be one of: ${TIERS.join(', ')}` },
        { isError: true },
      );
    }

    const state = loadState(statePath);
    const currentLevel = state.config.level;

    if (currentLevel === 'high' && requestedLevel !== 'high' && args.confirmed !== true) {
      return toolResult(id, {
        needsConfirmation: true,
        currentLevel,
        requestedLevel,
        message: GENTLE_NUDGE_COPY,
      });
    }

    state.config = mergeConfig(state.config, {
      ...state.config,
      level: requestedLevel,
      updatedAt: Math.max(now, (state.config.updatedAt ?? 0) + 1),
    });
    saveState(state, statePath);

    return toolResult(id, {
      updated: true,
      previousLevel: currentLevel,
      level: state.config.level,
    });
  }

  if (name === 'let_me_think_emergency_pass') {
    const scope = typeof args.conversationId === 'string' && args.conversationId.trim().length > 0
      ? args.conversationId.trim()
      : 'global';

    if (args.confirmed !== true) {
      return toolResult(id, {
        needsConfirmation: true,
        scope,
        message: GENTLE_NUDGE_COPY,
      });
    }

    const state = loadState(statePath);
    const pass = issueEmergencyPass(state, {
      scope,
      ttlSec: EMERGENCY_PASS_TTL_SEC,
      now,
    });
    saveState(state, statePath);

    return toolResult(id, {
      issued: true,
      scope: pass.scope,
      ttlSec: EMERGENCY_PASS_TTL_SEC,
      expiresAt: pass.expiresAt,
    });
  }

  return toolResult(id, { error: `Unknown tool: ${String(name)}` }, { isError: true });
}

export function handleJsonRpcRequest(req, { statePath = defaultStatePath() } = {}) {
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    return rpcError(null, -32600, 'Invalid Request');
  }

  const { id, method, params } = req;

  if (typeof method !== 'string') {
    return rpcError(id, -32600, 'Invalid Request');
  }

  // Notifications must produce no response output.
  if (method === 'notifications/initialized' || id === undefined || method.startsWith('notifications/')) {
    return null;
  }

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { ...SERVER_INFO },
      },
    };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: TOOLS,
      },
    };
  }

  if (method === 'tools/call') {
    try {
      return handleToolCall(id, params, statePath);
    } catch (err) {
      return toolResult(
        id,
        { error: err instanceof Error ? err.message : 'Internal tool error' },
        { isError: true },
      );
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}

function runStdioServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }

    let response;
    try {
      const req = JSON.parse(trimmed);
      response = handleJsonRpcRequest(req);
    } catch {
      response = rpcError(null, -32700, 'Parse error');
    }

    if (response !== null && response !== undefined) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
}

const isMain =
  Boolean(process.argv[1])
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runStdioServer();
}
