import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createDefaultState, sanitizeConfigPatch } from './state-core.mjs';

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const MAX_RENAME_RETRIES = 8;
const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
}

export function defaultStatePath() {
  return path.join(os.homedir(), '.let-me-think', 'state.json');
}

export function loadState(statePath = defaultStatePath()) {
  const fallback = createDefaultState();
  if (!fs.existsSync(statePath)) {
    return fallback;
  }

  try {
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fallback;
    }

    const cleanConfig = sanitizeConfigPatch(parsed.config);
    return {
      schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 1,
      config: {
        ...fallback.config,
        ...cleanConfig,
      },
      statsBySource: {
        web: parsed.statsBySource?.web && typeof parsed.statsBySource.web === 'object' && !Array.isArray(parsed.statsBySource.web)
          ? parsed.statsBySource.web
          : {},
        antigravity: parsed.statsBySource?.antigravity && typeof parsed.statsBySource.antigravity === 'object' && !Array.isArray(parsed.statsBySource.antigravity)
          ? parsed.statsBySource.antigravity
          : {},
      },
      seenEventIds: Array.isArray(parsed.seenEventIds) ? parsed.seenEventIds : [],
      emergencyPasses: Array.isArray(parsed.emergencyPasses) ? parsed.emergencyPasses : [],
      hintSessions: parsed.hintSessions && typeof parsed.hintSessions === 'object' && !Array.isArray(parsed.hintSessions)
        ? parsed.hintSessions
        : {},
    };
  } catch {
    return fallback;
  }
}

export function saveState(state, statePath = defaultStatePath()) {
  const dir = path.dirname(statePath);
  fs.mkdirSync(dir, { recursive: true });

  const rand = crypto.randomBytes(6).toString('hex');
  const tmpPath = `${statePath}.${process.pid}.${rand}.tmp`;
  const payload = JSON.stringify(state, null, 2);

  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');

    let lastErr = null;
    for (let attempt = 0; attempt < MAX_RENAME_RETRIES; attempt += 1) {
      try {
        fs.renameSync(tmpPath, statePath);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (!RETRYABLE_RENAME_CODES.has(err?.code) || attempt === MAX_RENAME_RETRIES - 1) {
          throw err;
        }
        sleepSync(10 * (attempt + 1));
      }
    }
    if (lastErr) {
      throw lastErr;
    }
  } finally {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Best-effort cleanup of temp file.
      }
    }
  }
}
