import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_PORT, startBridgeServer } from '../packages/bridge/server.mjs';
import { GENTLE_NUDGE_COPY } from '../packages/core/copy.mjs';
import {
  SOURCES,
  TIERS,
  issueEmergencyPass,
  mergeConfig,
} from '../packages/core/state-core.mjs';
import { defaultStatePath, loadState, saveState } from '../packages/core/state-node.mjs';

const EMERGENCY_PASS_TTL_SEC = 300;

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

function formatMetricMap(metrics) {
  const entries = Object.entries(metrics).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    return 'none';
  }
  return entries.map(([k, v]) => `${k}=${v}`).join(', ');
}

function writeLine(stream, text = '') {
  stream.write(`${text}\n`);
}

function printHelp(stdout) {
  writeLine(stdout, 'Usage: node scripts/cli.mjs <command> [options]');
  writeLine(stdout, '');
  writeLine(stdout, 'Commands:');
  writeLine(stdout, '  status                               Show current tier, Ollama status, active pass count, and totals');
  writeLine(stdout, '  set <tier> [--confirm]               Change tier (off|low|medium|high); lowering from high needs --confirm');
  writeLine(stdout, '  pass [--confirm] [--conversation ID] Issue a 300s emergency pass (needs --confirm)');
  writeLine(stdout, '  stats                                Show web, antigravity, and merged event totals');
  writeLine(stdout, '  bridge [--port <n>]                  Start local sync bridge (default 127.0.0.1:47831)');
}

function handleStatus(statePath, stdout) {
  const state = loadState(statePath);
  const { totals } = aggregateStats(state.statsBySource);
  const activePasses = countActivePasses(state);

  writeLine(stdout, `Tier: ${state.config.level}`);
  writeLine(stdout, `Ollama: ${state.config.ollamaEnabled ? 'enabled' : 'disabled'} (${state.config.ollamaModel})`);
  writeLine(stdout, `Active emergency passes: ${activePasses}`);
  writeLine(stdout, `Totals: ${formatMetricMap(totals)}`);
  return 0;
}

function handleStats(statePath, stdout) {
  const state = loadState(statePath);
  const { bySource, totals } = aggregateStats(state.statsBySource);

  writeLine(stdout, `Totals: ${formatMetricMap(totals)}`);
  writeLine(stdout, `web: ${formatMetricMap(bySource.web)}`);
  writeLine(stdout, `antigravity: ${formatMetricMap(bySource.antigravity)}`);
  return 0;
}

function handleSet(args, statePath, stdout, stderr) {
  let targetTier = '';
  let confirmed = false;

  for (const arg of args) {
    if (arg === '--confirm' || arg === '--confirmed') {
      confirmed = true;
    } else if (arg.startsWith('-')) {
      writeLine(stderr, `Unknown option for set: ${arg}`);
      return 1;
    } else if (!targetTier) {
      targetTier = arg;
    } else {
      writeLine(stderr, `Unexpected argument for set: ${arg}`);
      return 1;
    }
  }

  if (!TIERS.includes(targetTier)) {
    writeLine(stderr, `Invalid tier "${targetTier}". Expected one of: ${TIERS.join(', ')}`);
    return 1;
  }

  const state = loadState(statePath);
  const currentTier = state.config.level;

  if (currentTier === 'high' && targetTier !== 'high' && !confirmed) {
    writeLine(stdout, `${GENTLE_NUDGE_COPY} (Re-run with --confirm to lower from high to ${targetTier}.)`);
    return 2;
  }

  const now = Date.now();
  state.config = mergeConfig(state.config, {
    ...state.config,
    level: targetTier,
    updatedAt: Math.max(now, (state.config.updatedAt ?? 0) + 1),
  });
  saveState(state, statePath);
  writeLine(stdout, `Tier updated: ${currentTier} -> ${state.config.level}`);
  return 0;
}

function handlePass(args, statePath, stdout, stderr) {
  let confirmed = false;
  let conversationId = 'global';

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--confirm' || arg === '--confirmed') {
      confirmed = true;
    } else if (arg === '--conversation') {
      if (i + 1 >= args.length || !args[i + 1]) {
        writeLine(stderr, 'Missing value for --conversation');
        return 1;
      }
      conversationId = args[i + 1].trim() || 'global';
      i += 1;
    } else if (arg.startsWith('--conversation=')) {
      const value = arg.slice('--conversation='.length).trim();
      if (!value) {
        writeLine(stderr, 'Missing value for --conversation');
        return 1;
      }
      conversationId = value;
    } else {
      writeLine(stderr, `Unknown option for pass: ${arg}`);
      return 1;
    }
  }

  if (!confirmed) {
    writeLine(
      stdout,
      `${GENTLE_NUDGE_COPY} (Re-run with --confirm to issue a 300s pass for scope "${conversationId}".)`,
    );
    return 2;
  }

  const state = loadState(statePath);
  const pass = issueEmergencyPass(state, {
    scope: conversationId,
    ttlSec: EMERGENCY_PASS_TTL_SEC,
  });
  saveState(state, statePath);
  writeLine(stdout, `Issued single-use emergency pass (scope=${pass.scope}, ttl=${EMERGENCY_PASS_TTL_SEC}s).`);
  return 0;
}

async function handleBridge(args, statePath, stdout, stderr, startBridge) {
  let port = DEFAULT_PORT;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--port') {
      if (i + 1 >= args.length) {
        writeLine(stderr, 'Missing value for --port');
        return 1;
      }
      const raw = args[i + 1];
      if (raw.trim() === '') {
        writeLine(stderr, `Invalid --port value: ${raw}`);
        return 1;
      }
      port = Number(raw);
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const raw = arg.slice('--port='.length);
      if (raw.trim() === '') {
        writeLine(stderr, `Invalid --port value: ${arg}`);
        return 1;
      }
      port = Number(raw);
    } else {
      writeLine(stderr, `Unknown option for bridge: ${arg}`);
      return 1;
    }
  }

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    writeLine(stderr, `Invalid --port value: ${String(port)}`);
    return 1;
  }

  const { server, url } = await startBridge({ port, statePath });
  writeLine(stdout, `Let Me Think bridge listening on ${url}`);

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return 0;
}

export async function runCli(
  argv = [],
  {
    statePath = defaultStatePath(),
    stdout = process.stdout,
    stderr = process.stderr,
    startBridge = startBridgeServer,
  } = {},
) {
  const args = Array.isArray(argv) ? argv : [];
  const command = args[0] ?? '';

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    printHelp(stdout);
    return 0;
  }

  const rest = args.slice(1);
  switch (command) {
    case 'status':
      return handleStatus(statePath, stdout);
    case 'stats':
      return handleStats(statePath, stdout);
    case 'set':
      return handleSet(rest, statePath, stdout, stderr);
    case 'pass':
      return handlePass(rest, statePath, stdout, stderr);
    case 'bridge':
      return handleBridge(rest, statePath, stdout, stderr, startBridge);
    default:
      writeLine(stderr, `Unknown command: ${command}`);
      printHelp(stderr);
      return 1;
  }
}

const isMain =
  Boolean(process.argv[1])
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exitCode = exitCode;
}
